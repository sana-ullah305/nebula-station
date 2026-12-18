/**
 * @fileoverview Anthropic Adapter — Native Messages API for Claude models
 * @license MIT
 */

import { LLMProvider } from './base-provider.js';

export class AnthropicProvider extends LLMProvider {
  constructor(options = {}) {
    super();
    this.key = options.key || '';
    this.baseUrl = options.baseUrl || 'https://api.anthropic.com';
    this.modelId = options.modelId || 'claude-3-5-sonnet-20241022';
    this.reasoningEffort = options.reasoningEffort;
    this.fetch = options.fetch || globalThis.fetch;
    this.bus = options.bus;
    this.rateLimiter = options.rateLimiter || null;
    this.usageTracker = options.usageTracker || null;
  }

  async * stream(messages, tools = [], options = {}) {
    const { signal, modelId = this.modelId, maxTokens = options.maxTokens || 8192 } = options;

    const systemMessage = messages.find(m => m.role === 'system');
    const nonSystemMessages = messages.filter(m => m.role !== 'system');

    const body = {
      model: modelId,
      messages: nonSystemMessages.map(m => ({ role: m.role, content: m.content })),
      system: systemMessage?.content || 'You are NEBULA STATION.',
      tools: tools.map(t => ({
        name: t.function?.name || t.name,
        description: t.function?.description || t.description,
        input_schema: t.function?.parameters || t.parameters || { type: 'object', properties: {} }
      })),
      max_tokens: maxTokens,
      stream: true
    };

    if (this.reasoningEffort && ['low', 'medium', 'high'].includes(this.reasoningEffort)) {
      const budgetTokens = this.reasoningEffort === 'high' ? 16000 : this.reasoningEffort === 'medium' ? 8000 : 4000;
      body.thinking = { type: 'enabled', budget_tokens: budgetTokens };
    }

    if (this.rateLimiter) await this.rateLimiter.acquire(maxTokens, signal);

    const headers = {
      'Content-Type': 'application/json',
      'x-api-key': this.key,
      'anthropic-version': '2023-06-01'
    };

    let retries = 0;
    const maxRetries = 3;

    while (retries <= maxRetries) {
      try {
        const response = await this.fetch(`${this.baseUrl}/v1/messages`, {
          method: 'POST', headers, body: JSON.stringify(body), signal
        });

        if (response.status === 429) {
          const retryAfter = response.headers.get('retry-after');
          const delay = retryAfter ? parseInt(retryAfter, 10) * 1000 : Math.pow(2, retries) * 1000;
          if (this.bus) this.bus.emitValidated('provider.retry', { provider: 'anthropic', attempt: retries + 1, delay, reason: 'rate_limit' });
          await new Promise(r => setTimeout(r, delay));
          retries++;
          continue;
        }

        if (!response.ok) {
          const errorText = await response.text();
          const err = new Error(`Anthropic error: ${response.status} ${errorText}`);
          err.status = response.status;
          if (this.bus) this.bus.emitValidated('system.error', { source: 'anthropic', message: err.message, status: response.status });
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

              if (parsed.type === 'content_block_delta') {
                if (parsed.delta.type === 'text_delta') {
                  yield { type: 'text', text: parsed.delta.text };
                  if (this.bus) this.bus.emitValidated('agent.token.delta', { text: parsed.delta.text });
                } else if (parsed.delta.type === 'input_json_delta') {
                  if (!currentToolCall) currentToolCall = { id: '', name: '', arguments: '' };
                  currentToolCall.arguments += parsed.delta.partial_json;
                }
              } else if (parsed.type === 'content_block_start') {
                if (parsed.content_block?.type === 'tool_use') {
                  currentToolCall = { id: parsed.content_block.id, name: parsed.content_block.name, arguments: '' };
                }
              } else if (parsed.type === 'content_block_stop') {
                if (currentToolCall?.name) {
                  yield { type: 'tool_call', id: currentToolCall.id, name: currentToolCall.name, arguments: currentToolCall.arguments };
                  currentToolCall = null;
                }
              } else if (parsed.type === 'message_delta') {
                if (parsed.usage) finalUsage = { ...finalUsage, ...parsed.usage };
              } else if (parsed.type === 'message_stop') {
                if (finalUsage) usageReceived = true;
              }
            } catch (e) {}
          }
        }

        if (currentToolCall?.name) {
          yield { type: 'tool_call', id: currentToolCall.id, name: currentToolCall.name, arguments: currentToolCall.arguments };
        }

        if (finalUsage) {
          const cost = estimateCost(this.modelId, finalUsage);
          yield { type: 'usage', inputTokens: finalUsage.input_tokens || 0, outputTokens: finalUsage.output_tokens || 0, totalTokens: (finalUsage.input_tokens || 0) + (finalUsage.output_tokens || 0), model: this.modelId, costUsd: cost, pricing: 'anthropic' };
          if (this.bus) this.bus.emitValidated('agent.token.usage', { model: this.modelId, inputTokens: finalUsage.input_tokens || 0, outputTokens: finalUsage.output_tokens || 0, costUsd: cost });
        } else if (!usageReceived) {
          yield { type: 'usage', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: this.modelId, costUsd: 0, pricing: 'anthropic' };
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
    return {
      data: [
        { id: 'claude-3-5-sonnet-20241022', display_name: 'Claude 3.5 Sonnet' },
        { id: 'claude-3-5-haiku-20241022', display_name: 'Claude 3.5 Haiku' },
        { id: 'claude-3-opus-20240229', display_name: 'Claude 3 Opus' },
        { id: 'claude-3-sonnet-20240229', display_name: 'Claude 3 Sonnet' }
      ]
    };
  }

  async healthCheck() {
    return !!this.key;
  }
}

function estimateCost(model, usage) {
  const pricing = {
    'claude-3-5-sonnet-20241022': { input: 3, output: 15, cacheRead: 0.30, cacheWrite: 3.75 },
    'claude-3-5-haiku-20241022': { input: 0.80, output: 4, cacheRead: 0.08, cacheWrite: 1.00 },
    'claude-3-opus-20240229': { input: 15, output: 75, cacheRead: 1.50, cacheWrite: 18.75 },
    'claude-3-sonnet-20240229': { input: 3, output: 15, cacheRead: 0.30, cacheWrite: 3.75 }
  };
  const mp = pricing[model] || { input: 1, output: 2, cacheRead: 0.25, cacheWrite: 3.75 };
  return ((usage.input_tokens || 0) / 1_000_000) * mp.input + ((usage.output_tokens || 0) / 1_000_000) * mp.output + ((usage.cache_read_input_tokens || 0) / 1_000_000) * mp.cacheRead + ((usage.cache_creation_input_tokens || 0) / 1_000_000) * mp.cacheWrite;
}

export default AnthropicProvider;
