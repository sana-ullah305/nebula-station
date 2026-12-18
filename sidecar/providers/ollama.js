/**
 * @fileoverview Ollama Adapter — Local models via Ollama native API
 * @license MIT
 */

import { LLMProvider } from './base-provider.js';

export class OllamaProvider extends LLMProvider {
  constructor(options = {}) {
    super();
    this.key = options.key || '';
    this.baseUrl = options.baseUrl || 'http://localhost:11434';
    this.modelId = options.modelId || 'llama3.1';
    this.reasoningEffort = options.reasoningEffort;
    this.fetch = options.fetch || globalThis.fetch;
    this.bus = options.bus;
    this.rateLimiter = options.rateLimiter || null;
    this.usageTracker = options.usageTracker || null;
  }

  async * stream(messages, tools = [], options = {}) {
    const { signal, modelId = this.modelId, temperature = 0.7, maxTokens = options.maxTokens || 32768 } = options;

    const body = {
      model: modelId,
      messages: messages.map(m => ({ role: m.role, content: m.content })),
      tools: tools.map(t => ({
        type: 'function',
        function: {
          name: t.function?.name || t.name,
          description: t.function?.description || t.description,
          parameters: t.function?.parameters || t.parameters || { type: 'object', properties: {} }
        }
      })),
      stream: true,
      options: {
        num_ctx: maxTokens,
        temperature
      }
    };

    if (this.reasoningEffort) {
      body.options.reasoning = this.reasoningEffort;
    }

    if (this.rateLimiter) await this.rateLimiter.acquire(4096, signal);

    let retries = 0;
    const maxRetries = 3;

    while (retries <= maxRetries) {
      try {
        const response = await this.fetch(`${this.baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal
        });

        if (response.status === 429) {
          const retryAfter = response.headers.get('retry-after');
          const delay = retryAfter ? parseInt(retryAfter, 10) * 1000 : Math.pow(2, retries) * 1000;
          if (this.bus) this.bus.emitValidated('provider.retry', { provider: 'ollama', attempt: retries + 1, delay, reason: 'rate_limit' });
          await new Promise(r => setTimeout(r, delay));
          retries++;
          continue;
        }

        if (!response.ok) {
          const errorText = await response.text();
          const err = new Error(`Ollama error: ${response.status} ${errorText}`);
          err.status = response.status;
          if (this.bus) this.bus.emitValidated('system.error', { source: 'ollama', message: err.message, status: response.status });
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
            if (!line.trim()) continue;
            try {
              const parsed = JSON.parse(line);

              if (parsed.message?.content) {
                yield { type: 'text', text: parsed.message.content };
                if (this.bus) this.bus.emitValidated('agent.token.delta', { text: parsed.message.content });
              }

              if (parsed.message?.tool_calls) {
                for (const tc of parsed.message.tool_calls) {
                  currentToolCall = {
                    id: tc.id || `call_${Date.now()}`,
                    name: tc.function.name,
                    arguments: typeof tc.function.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function.arguments || {})
                  };
                  yield { type: 'tool_call', id: currentToolCall.id, name: currentToolCall.name, arguments: currentToolCall.arguments };
                  currentToolCall = null;
                }
              }

              if (parsed.done && parsed.eval_count !== undefined) {
                finalUsage = {
                  prompt_tokens: parsed.prompt_eval_count || 0,
                  completion_tokens: parsed.eval_count || 0,
                  total_tokens: (parsed.prompt_eval_count || 0) + (parsed.eval_count || 0)
                };
                usageReceived = true;
              }
            } catch (e) {}
          }
        }

        if (finalUsage) {
          const cost = estimateCost(this.modelId, finalUsage);
          yield { type: 'usage', inputTokens: finalUsage.prompt_tokens || 0, outputTokens: finalUsage.completion_tokens || 0, totalTokens: finalUsage.total_tokens || 0, model: this.modelId, costUsd: cost, pricing: 'ollama' };
          if (this.bus) this.bus.emitValidated('agent.token.usage', { model: this.modelId, inputTokens: finalUsage.prompt_tokens || 0, outputTokens: finalUsage.completion_tokens || 0, costUsd: cost });
        } else if (!usageReceived) {
          yield { type: 'usage', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: this.modelId, costUsd: 0, pricing: 'ollama' };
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
    const response = await this.fetch(`${this.baseUrl}/api/tags`);
    if (!response.ok) throw new Error(`Ollama models error: ${response.status}`);
    const data = await response.json();
    return data.models?.map(m => ({ id: m.name, display_name: m.name })) || [];
  }

  async healthCheck() {
    try {
      const response = await this.fetch(`${this.baseUrl}/api/tags`);
      return response.ok;
    } catch { return false; }
  }
}

function estimateCost(model, usage) {
  // Ollama models are typically free/local, but track tokens for budget
  return 0;
}

export default OllamaProvider;
