/**
 * @fileoverview OpenAI-compatible Adapter — Generic adapter for OpenAI, vLLM, Ollama, etc.
 * @license MIT
 */

import { LLMProvider } from './base-provider.js';

export class OpenAICompatibleProvider extends LLMProvider {
  constructor(options = {}) {
    super();
    this.key = options.key || '';
    this.baseUrl = options.baseUrl || 'https://api.openai.com/v1';
    this.modelId = options.modelId || 'gpt-4o';
    this.reasoningEffort = options.reasoningEffort;
    this.fetch = options.fetch || globalThis.fetch;
    this.bus = options.bus;
    this.rateLimiter = options.rateLimiter || null;
    this.usageTracker = options.usageTracker || null;
  }

  async * stream(messages, tools = [], options = {}) {
    const { signal, modelId = this.modelId, temperature = 0.7, maxTokens = 4096 } = options;

    const body = {
      model: modelId,
      messages: messages.map(m => ({ role: m.role, content: m.content, tool_calls: m.tool_calls, tool_call_id: m.tool_call_id })),
      tools: tools.map(t => ({
        type: 'function',
        function: {
          name: t.function?.name || t.name,
          description: t.function?.description || t.description,
          parameters: t.function?.parameters || t.parameters || { type: 'object', properties: {} }
        }
      })),
      stream: true,
      temperature,
      max_tokens: maxTokens
    };

    if (this.reasoningEffort && ['low', 'medium', 'high'].includes(this.reasoningEffort)) {
      body.reasoning_effort = this.reasoningEffort;
    }

    if (this.rateLimiter) await this.rateLimiter.acquire(4096, signal);

    const headers = { 'Content-Type': 'application/json' };
    if (this.key) headers['Authorization'] = `Bearer ${this.key}`;

    let retries = 0;
    const maxRetries = 3;

    while (retries <= maxRetries) {
      try {
        const response = await this.fetch(`${this.baseUrl}/chat/completions`, {
          method: 'POST', headers, body: JSON.stringify(body), signal
        });

        if (response.status === 429) {
          const retryAfter = response.headers.get('retry-after');
          const delay = retryAfter ? parseInt(retryAfter, 10) * 1000 : Math.pow(2, retries) * 1000;
          if (this.bus) this.bus.emitValidated('provider.retry', { provider: 'openai-compatible', attempt: retries + 1, delay, reason: 'rate_limit' });
          await new Promise(r => setTimeout(r, delay));
          retries++;
          continue;
        }

        if (!response.ok) {
          const errorText = await response.text();
          const err = new Error(`OpenAI-compatible error: ${response.status} ${errorText}`);
          err.status = response.status;
          if (this.bus) this.bus.emitValidated('system.error', { source: 'openai-compatible', message: err.message, status: response.status });
          if (response.status >= 500 && retries < maxRetries) {
            await new Promise(r => setTimeout(r, Math.pow(2, retries) * 1000));
            retries++;
            continue;
          }
          yield { type: 'error', error: err };
          return;
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error('No response body');

        const decoder = new TextDecoder();
        let buffer = '', currentToolCall = null, finalUsage = null, usageReceived = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.trim() || !line.startsWith('data: ')) continue;
            const data = line.slice(6).trim();
            if (data === '[DONE]') continue;
            try {
              const parsed = JSON.parse(data);
              const choice = parsed.choices?.[0];
              if (!choice) continue;
              const delta = choice.delta || {};

              if (delta.content) {
                yield { type: 'text', text: delta.content };
                if (this.bus) this.bus.emitValidated('agent.token.delta', { text: delta.content });
              }

              if (delta.tool_calls) {
                for (const tc of delta.tool_calls) {
                  const idx = tc.index ?? 0;
                  if (!currentToolCall || currentToolCall.index !== idx) {
                    if (currentToolCall?.name) {
                      yield { type: 'tool_call', id: currentToolCall.id, name: currentToolCall.name, arguments: currentToolCall.arguments };
                    }
                    currentToolCall = { index: idx, id: tc.id || '', name: tc.function?.name || '', arguments: '' };
                  }
                  if (tc.id) currentToolCall.id = tc.id;
                  if (tc.function?.name) currentToolCall.name = tc.function.name;
                  if (tc.function?.arguments) currentToolCall.arguments += tc.function.arguments;
                }
              }

              if (choice.finish_reason === 'tool_calls' || choice.finish_reason === 'stop') {
                if (currentToolCall?.name) {
                  yield { type: 'tool_call', id: currentToolCall.id, name: currentToolCall.name, arguments: currentToolCall.arguments };
                  currentToolCall = null;
                }
              }

              if (parsed.usage) { finalUsage = parsed.usage; usageReceived = true; }
            } catch (e) {}
          }
        }

        if (currentToolCall?.name) {
          yield { type: 'tool_call', id: currentToolCall.id, name: currentToolCall.name, arguments: currentToolCall.arguments };
        }

        if (finalUsage) {
          const cost = estimateCost(this.modelId, finalUsage);
          yield { type: 'usage', inputTokens: finalUsage.prompt_tokens || 0, outputTokens: finalUsage.completion_tokens || 0, totalTokens: finalUsage.total_tokens || 0, model: this.modelId, costUsd: cost, pricing: 'openai-compatible' };
          if (this.bus) this.bus.emitValidated('agent.token.usage', { model: this.modelId, inputTokens: finalUsage.prompt_tokens || 0, outputTokens: finalUsage.completion_tokens || 0, costUsd: cost });
        } else if (!usageReceived) {
          yield { type: 'usage', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: this.modelId, costUsd: 0, pricing: 'openai-compatible' };
        }
        return;
      } catch (error) {
        if (error.name === 'AbortError') { yield { type: 'error', error: new Error('Request aborted') }; return; }
        if (retries < maxRetries && error.status >= 500) {
          await new Promise(r => setTimeout(r, Math.pow(2, retries) * 1000));
          retries++;
          continue;
        }
        yield { type: 'error', error };
        return;
      }
    }
  }

  async getModels() {
    const response = await this.fetch(`${this.baseUrl}/models`, { headers: this.key ? { 'Authorization': `Bearer ${this.key}` } : {} });
    if (!response.ok) throw new Error(`OpenAI-compatible models error: ${response.status}`);
    const data = await response.json();
    return data.data || [];
  }

  async healthCheck() {
    try {
      const response = await this.fetch(`${this.baseUrl}/models`, { headers: this.key ? { 'Authorization': `Bearer ${this.key}` } : {} });
      return response.ok;
    } catch { return false; }
  }
}

function estimateCost(model, usage) {
  const pricing = {
    'gpt-4o': { input: 5, output: 15 },
    'gpt-4o-mini': { input: 0.15, output: 0.60 },
    'gpt-4': { input: 5, output: 15 },
    'gpt-4-turbo': { input: 10, output: 30 },
    'gpt-3.5-turbo': { input: 0.50, output: 1.50 },
    'o1': { input: 15, output: 60 },
    'o1-mini': { input: 3, output: 12 },
    'o3-mini': { input: 1.10, output: 4.40 }
  };
  const mp = pricing[model] || { input: 1, output: 2 };
  return ((usage.prompt_tokens || 0) / 1_000_000) * mp.input + ((usage.completion_tokens || 0) / 1_000_000) * mp.output;
}

export default OpenAICompatibleProvider;
