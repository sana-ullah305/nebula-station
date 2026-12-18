/**
 * @fileoverview Gemini Adapter — Google Generative AI API
 * @license MIT
 */

import { LLMProvider } from './base-provider.js';

export class GeminiProvider extends LLMProvider {
  constructor(options = {}) {
    super();
    this.key = options.key || '';
    this.baseUrl = options.baseUrl || 'https://generativelanguage.googleapis.com/v1beta';
    this.modelId = options.modelId || 'gemini-1.5-pro';
    this.reasoningEffort = options.reasoningEffort;
    this.fetch = options.fetch || globalThis.fetch;
    this.bus = options.bus;
    this.rateLimiter = options.rateLimiter || null;
    this.usageTracker = options.usageTracker || null;
  }

  async * stream(messages, tools = [], options = {}) {
    const { signal, modelId = this.modelId, temperature = 0.7, maxTokens = options.maxTokens || 8192 } = options;

    const contents = messages
      .filter(m => m.role !== 'system')
      .map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));

    const systemInstruction = messages.find(m => m.role === 'system')?.content;

    const body = {
      contents,
      systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
      tools: tools.length > 0 ? [{ functionDeclarations: tools.map(t => ({
        name: t.function?.name || t.name,
        description: t.function?.description || t.description,
        parameters: t.function?.parameters || t.parameters || { type: 'object', properties: {} }
      })) }] : undefined,
      generationConfig: {
        maxOutputTokens: maxTokens,
        temperature
      },
      stream: true
    };

    if (this.reasoningEffort && ['low', 'medium', 'high'].includes(this.reasoningEffort)) {
      body.generationConfig.thinkingConfig = { thinkingBudget: this.reasoningEffort === 'high' ? 16000 : this.reasoningEffort === 'medium' ? 8000 : 4000 };
    }

    if (this.rateLimiter) await this.rateLimiter.acquire(4096, signal);

    let retries = 0;
    const maxRetries = 3;

    while (retries <= maxRetries) {
      try {
        const url = `${this.baseUrl}/models/${modelId}:streamGenerateContent?key=${this.key}`;
        const response = await this.fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal
        });

        if (response.status === 429) {
          const retryAfter = response.headers.get('retry-after');
          const delay = retryAfter ? parseInt(retryAfter, 10) * 1000 : Math.pow(2, retries) * 1000;
          if (this.bus) this.bus.emitValidated('provider.retry', { provider: 'gemini', attempt: retries + 1, delay, reason: 'rate_limit' });
          await new Promise(r => setTimeout(r, delay));
          retries++;
          continue;
        }

        if (!response.ok) {
          const errorText = await response.text();
          const err = new Error(`Gemini error: ${response.status} ${errorText}`);
          err.status = response.status;
          if (this.bus) this.bus.emitValidated('system.error', { source: 'gemini', message: err.message, status: response.status });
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
              const candidate = parsed.candidates?.[0];
              if (!candidate) continue;

              for (const part of candidate.content?.parts || []) {
                if (part.text) {
                  yield { type: 'text', text: part.text };
                  if (this.bus) this.bus.emitValidated('agent.token.delta', { text: part.text });
                }
                if (part.functionCall) {
                  currentToolCall = {
                    id: part.functionCall.id || `call_${Date.now()}`,
                    name: part.functionCall.name,
                    arguments: JSON.stringify(part.functionCall.args || {})
                  };
                  yield { type: 'tool_call', id: currentToolCall.id, name: currentToolCall.name, arguments: currentToolCall.arguments };
                  currentToolCall = null;
                  if (this.bus) this.bus.emitValidated('agent.tool_call', { id: currentToolCall?.id, name: currentToolCall?.name });
                }
              }

              if (parsed.usageMetadata) finalUsage = parsed.usageMetadata;
              if (parsed.candidates?.[0]?.finishReason) usageReceived = true;
            } catch (e) {}
          }
        }

        if (finalUsage) {
          const cost = estimateCost(this.modelId, finalUsage);
          yield { type: 'usage', inputTokens: finalUsage.promptTokenCount || 0, outputTokens: finalUsage.candidatesTokenCount || 0, totalTokens: finalUsage.totalTokenCount || 0, model: this.modelId, costUsd: cost, pricing: 'gemini' };
          if (this.bus) this.bus.emitValidated('agent.token.usage', { model: this.modelId, inputTokens: finalUsage.promptTokenCount || 0, outputTokens: finalUsage.candidatesTokenCount || 0, costUsd: cost });
        } else if (!usageReceived) {
          yield { type: 'usage', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: this.modelId, costUsd: 0, pricing: 'gemini' };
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
    const response = await this.fetch(`${this.baseUrl}/models?key=${this.key}`);
    if (!response.ok) throw new Error(`Gemini models error: ${response.status}`);
    const data = await response.json();
    return data.models || [];
  }

  async healthCheck() {
    try {
      const response = await this.fetch(`${this.baseUrl}/models?key=${this.key}`);
      return response.ok;
    } catch { return false; }
  }
}

function estimateCost(model, usage) {
  const pricing = {
    'gemini-1.5-pro': { input: 3.50, output: 10.50 },
    'gemini-1.5-flash': { input: 0.075, output: 0.30 },
    'gemini-2.0-flash': { input: 0.10, output: 0.40 },
    'gemini-2.0-flash-lite': { input: 0.05, output: 0.20 }
  };
  const mp = pricing[model] || { input: 0.10, output: 0.40 };
  return ((usage.promptTokenCount || 0) / 1_000_000) * mp.input + ((usage.candidatesTokenCount || 0) / 1_000_000) * mp.output;
}

export default GeminiProvider;
