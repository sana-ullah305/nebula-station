/**
 * @fileoverview OpenRouter Adapter — Unified access to 100+ AI models
 * @license MIT
 */

import { LLMProvider } from './base-provider.js';

/**
 * Iterate a fetch response body, supporting both WHATWG ReadableStreams
 * (response.body.getReader()) and plain async iterables (e.g. mocked or
 * alternate fetch implementations that expose an async generator as body).
 */
async function* iterateResponseBody(response) {
  const body = response.body;
  if (!body) throw new Error('No response body');

  if (typeof body.getReader === 'function') {
    const reader = body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        yield value;
      }
    } finally {
      reader.releaseLock?.();
    }
    return;
  }

  if (typeof body[Symbol.asyncIterator] === 'function') {
    for await (const chunk of body) yield chunk;
    return;
  }

  if (typeof body === 'string') {
    yield new TextEncoder().encode(body);
    return;
  }

  throw new Error('No response body');
}

export class OpenRouterProvider extends LLMProvider {
  constructor(options = {}) {
    super();
    this.key = options.key || '';
    this.baseUrl = options.baseUrl || 'https://openrouter.ai/api/v1';
    this.modelId = options.modelId || 'openrouter/auto';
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

    const headers = {
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://nebula-station.local',
      'X-Title': 'NEBULA STATION'
    };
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
          if (this.bus) this.bus.emitValidated('provider.retry', { provider: 'openrouter', attempt: retries + 1, delay, reason: 'rate_limit' });
          await new Promise(r => setTimeout(r, delay));
          retries++;
          continue;
        }

        if (!response.ok) {
          const errorText = await response.text();
          const err = new Error(`OpenRouter error: ${response.status} ${errorText}`);
          err.status = response.status;
          if (this.bus) this.bus.emitValidated('system.error', { source: 'openrouter', message: err.message, status: response.status });
          if (response.status >= 500 && retries < maxRetries) {
            await new Promise(r => setTimeout(r, Math.pow(2, retries) * 1000));
            retries++;
            continue;
          }
          throw err;
        }

        const decoder = new TextDecoder();
        let buffer = '', currentToolCall = null, finalUsage = null, usageReceived = false;

        for await (const value of iterateResponseBody(response)) {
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
          yield { type: 'usage', inputTokens: finalUsage.prompt_tokens || 0, outputTokens: finalUsage.completion_tokens || 0, totalTokens: finalUsage.total_tokens || 0, model: this.modelId, costUsd: cost, pricing: 'openrouter' };
          if (this.bus) this.bus.emitValidated('agent.token.usage', { model: this.modelId, inputTokens: finalUsage.prompt_tokens || 0, outputTokens: finalUsage.completion_tokens || 0, costUsd: cost });
        } else if (!usageReceived) {
          yield { type: 'usage', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: this.modelId, costUsd: 0, pricing: 'openrouter' };
        }
        return;
      } catch (error) {
        if (error.name === 'AbortError') { yield { type: 'error', error: new Error('Request aborted') }; return; }
        if (retries < maxRetries && error.status >= 500) {
          await new Promise(r => setTimeout(r, Math.pow(2, retries) * 1000));
          retries++;
          continue;
        }
        // HTTP errors (including 4xx) propagate so callers can handle them;
        // transient 5xx are retried above. Non-HTTP stream failures still
        // surface as an error chunk.
        if (error.status) throw error;
        yield { type: 'error', error };
        return;
      }
    }
  }

  async getModels() {
    const response = await this.fetch(`${this.baseUrl}/models`, { headers: this.key ? { 'Authorization': `Bearer ${this.key}` } : {} });
    if (!response.ok) throw new Error(`OpenRouter models error: ${response.status}`);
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
    'openai/gpt-4': { input: 5, output: 15 },
    'openai/gpt-4o': { input: 5, output: 15 },
    'openai/gpt-4o-mini': { input: 0.15, output: 0.60 },
    'anthropic/claude-3.5-sonnet': { input: 3, output: 15 },
    'anthropic/claude-3.5-haiku': { input: 0.80, output: 4 },
    'anthropic/claude-3-opus': { input: 15, output: 75 },
    'google/gemini-1.5-pro': { input: 3.50, output: 10.50 },
    'google/gemini-1.5-flash': { input: 0.075, output: 0.30 },
    'meta-llama/llama-3.1-405b': { input: 1.50, output: 1.50 },
    'meta-llama/llama-3.1-70b': { input: 0.35, output: 0.35 },
    'meta-llama/llama-3.1-8b': { input: 0.10, output: 0.10 },
    'mistralai/mistral-7b': { input: 0.05, output: 0.05 },
    'qwen/qwen-2-72b': { input: 0.45, output: 0.45 },
    'deepseek/deepseek-chat': { input: 0.27, output: 1.10 },
    'deepseek/deepseek-coder': { input: 0.14, output: 0.28 },
    'openai/o1': { input: 15, output: 60 },
    'openai/o1-mini': { input: 3, output: 12 },
    'openai/o3-mini': { input: 1.10, output: 4.40 }
  };
  const mp = pricing[model] || { input: 1, output: 2 };
  return ((usage.prompt_tokens || 0) / 1_000_000) * mp.input + ((usage.completion_tokens || 0) / 1_000_000) * mp.output;
}

export default OpenRouterProvider;
