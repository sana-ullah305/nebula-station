/**
 * @fileoverview Provider Factory Integration Tests
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { selectProvider } from '../../providers/factory.js';
import { createUBus } from '../../ubus.js';

describe('Provider Factory Integration', () => {
  let bus;

  before(() => {
    bus = createUBus();
  });

  it('should create OpenRouter provider with the configured modelId', async () => {
    const provider = await selectProvider({
      provider: 'openrouter',
      key: 'test-key',
      modelId: 'openrouter/auto',
      bus
    });
    
    assert.ok(provider);
    assert.strictEqual(provider.modelId, 'openrouter/auto');
    assert.ok(typeof provider.stream === 'function');
    assert.ok(typeof provider.healthCheck === 'function');
    assert.ok(typeof provider.getModels === 'function');
  });

  it('should create Anthropic provider', async () => {
    const provider = await selectProvider({
      provider: 'anthropic',
      key: 'test-key',
      modelId: 'claude-3-opus-20240229',
      bus
    });
    
    assert.ok(provider);
    assert.ok(typeof provider.stream === 'function');
  });

  it('should create OpenAI-compatible provider', async () => {
    const provider = await selectProvider({
      provider: 'openai-compatible',
      key: 'test-key',
      baseUrl: 'https://api.example.com/v1',
      modelId: 'gpt-4',
      bus
    });
    
    assert.ok(provider);
    assert.ok(typeof provider.stream === 'function');
  });

  it('should create Gemini provider', async () => {
    const provider = await selectProvider({
      provider: 'gemini',
      key: 'test-key',
      modelId: 'gemini-1.5-pro',
      bus
    });
    
    assert.ok(provider);
    assert.ok(typeof provider.stream === 'function');
  });

  it('should create Ollama provider', async () => {
    const provider = await selectProvider({
      provider: 'ollama',
      baseUrl: 'http://localhost:11434',
      modelId: 'llama3',
      bus
    });
    
    assert.ok(provider);
    assert.ok(typeof provider.stream === 'function');
  });

  it('should throw for unknown provider', async () => {
    await assert.rejects(
      selectProvider({ provider: 'unknown', bus }),
      /Unknown provider/
    );
  });

  it('should create provider with mocked fetch for streaming', async () => {
    const originalFetch = globalThis.fetch;
    
    // Mock fetch to return a successful SSE response
    globalThis.fetch = async () => ({
      ok: true,
      body: (async function* () {
        yield new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n');
        yield new TextEncoder().encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n');
        yield new TextEncoder().encode('data: [DONE]\n\n');
      })()
    });
    
    try {
      const provider = await selectProvider({
        provider: 'openrouter',
        key: 'test-key',
        modelId: 'test-model',
        bus
      });
      
      let eventCount = 0;
      bus.on('agent.token.delta', () => eventCount++);
      bus.on('agent.token.usage', () => eventCount++);
      
      const messages = [{ role: 'user', content: 'Hi' }];
      const tools = [];
      
      const chunks = [];
      for await (const chunk of provider.stream(messages, tools, {})) {
        chunks.push(chunk);
      }
      
      assert.ok(chunks.length >= 1);
      assert.ok(eventCount >= 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('should handle provider errors gracefully', async () => {
    const originalFetch = globalThis.fetch;
    
    globalThis.fetch = async () => ({
      ok: false,
      status: 401,
      text: async () => '{"error":{"message":"Missing Authentication header","code":401}}'
    });
    
    try {
      const provider = await selectProvider({
        provider: 'openrouter',
        key: 'test-key',
        modelId: 'test-model',
        bus
      });
      
      const messages = [{ role: 'user', content: 'Hi' }];
      
      await assert.rejects(
        (async () => {
          for await (const _ of provider.stream(messages, [], {})) {}
        })(),
        /OpenRouter error/
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
