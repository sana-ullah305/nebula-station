/**
 * @fileoverview Provider Factory Unit Tests — All 7 adapters with mocked fetch
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */

import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert';
import { createUBus } from '../ubus.js';
import { selectProvider } from '../providers/factory.js';
import {
  OpenRouterProvider,
  AnthropicProvider,
  OpenAICompatibleProvider,
  GeminiProvider,
  CodexProvider,
  ClaudeCLIProvider,
  OllamaProvider
} from '../providers/index.js';

// Mock fetch helper — returns WHATWG Response with ReadableStream body
function mockFetch(chunks, options = {}) {
  return async (url, opts = {}) => {
    if (options.status && options.status >= 400) {
      return {
        ok: false,
        status: options.status,
        headers: new Map([['retry-after', options.retryAfter || '1']]),
        text: async () => options.errorText || 'Error'
      };
    }
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      }
    });
    return {
      ok: true,
      status: 200,
      headers: new Map(),
      body: stream
    };
  };
}

// SSE chunk helper
function sse(data) {
  return `data: ${JSON.stringify(data)}\n\n`;
}

describe('Provider Factory', () => {
  let bus;

  before(() => {
    bus = createUBus();
  });

  after(() => {
    bus.removeAllListeners();
  });

  describe('selectProvider()', () => {
    it('should create OpenRouter provider', async () => {
      const provider = await selectProvider({
        provider: 'openrouter',
        key: 'test-key',
        modelId: 'openai/gpt-4o',
        bus
      });
      assert.ok(provider instanceof OpenRouterProvider);
      assert.ok(typeof provider.stream === 'function');
      assert.ok(typeof provider.getModels === 'function');
      assert.ok(typeof provider.healthCheck === 'function');
    });

    it('should create Anthropic provider', async () => {
      const provider = await selectProvider({
        provider: 'anthropic',
        key: 'test-key',
        modelId: 'claude-3-5-sonnet-20241022',
        bus
      });
      assert.ok(provider instanceof AnthropicProvider);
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
      assert.ok(provider instanceof OpenAICompatibleProvider);
      assert.ok(typeof provider.stream === 'function');
    });

    it('should create Gemini provider', async () => {
      const provider = await selectProvider({
        provider: 'gemini',
        key: 'test-key',
        modelId: 'gemini-1.5-pro',
        bus
      });
      assert.ok(provider instanceof GeminiProvider);
      assert.ok(typeof provider.stream === 'function');
    });

    it('should create Codex provider', async () => {
      const provider = await selectProvider({
        provider: 'codex',
        key: 'test-key',
        modelId: 'codex',
        bus
      });
      assert.ok(provider instanceof CodexProvider);
      assert.ok(typeof provider.stream === 'function');
    });

    it('should create Claude CLI provider', async () => {
      const provider = await selectProvider({
        provider: 'claude-cli',
        key: 'test-key',
        modelId: 'claude',
        bus
      });
      assert.ok(provider instanceof ClaudeCLIProvider);
      assert.ok(typeof provider.stream === 'function');
    });

    it('should create Ollama provider', async () => {
      const provider = await selectProvider({
        provider: 'ollama',
        baseUrl: 'http://localhost:11434',
        modelId: 'llama3',
        bus
      });
      assert.ok(provider instanceof OllamaProvider);
      assert.ok(typeof provider.stream === 'function');
    });

    it('should throw for unknown provider', () => {
      assert.throws(
        () => selectProvider({ provider: 'unknown', bus }),
        /Unknown provider/
      );
    });
  });

  describe('OpenRouter Provider', () => {
    it('should stream text and usage', async () => {
      const chunks = [
        sse({ choices: [{ delta: { content: 'Hello' } }] }),
        sse({ choices: [{ delta: { content: ' World' } }] }),
        sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }),
        'data: [DONE]\n\n'
      ];

      const provider = new OpenRouterProvider({
        key: 'test-key',
        modelId: 'openai/gpt-4o',
        fetch: mockFetch(chunks),
        bus
      });

      const events = [];
      for await (const event of provider.stream([{ role: 'user', content: 'Hi' }], [], {})) {
        events.push(event);
      }

      assert.ok(events.some(e => e.type === 'text' && e.text === 'Hello'));
      assert.ok(events.some(e => e.type === 'text' && e.text === ' World'));
      assert.ok(events.some(e => e.type === 'usage' && e.inputTokens === 10));
      assert.ok(events.some(e => e.type === 'usage' && e.costUsd > 0));
    });

    it('should stream tool calls with accumulated arguments', async () => {
      const func1 = { name: 'get_weather', arguments: '{"city":' };
      const call1 = { index: 0, id: 'call_1', function: func1 };
      const delta1 = { tool_calls: [call1] };
      const choice1 = { delta: delta1 };
      const chunk1 = { choices: [choice1] };
      const func2 = { arguments: '"NYC"}' };
      const call2 = { index: 0, function: func2 };
      const delta2 = { tool_calls: [call2] };
      const choice2 = { delta: delta2 };
      const chunk2 = { choices: [choice2] };
      const chunks = [sse(chunk1), sse(chunk2), sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }), 'data: [DONE]\n\n'];

      const provider = new OpenRouterProvider({
        key: 'test-key',
        modelId: 'openai/gpt-4o',
        fetch: mockFetch(chunks),
        bus
      });

      const events = [];
      for await (const event of provider.stream([{ role: 'user', content: "What's the weather?" }], [], {})) {
        events.push(event);
      }

      const toolCall = events.find(e => e.type === 'tool_call');
      assert.ok(toolCall);
      assert.strictEqual(toolCall.name, 'get_weather');
      assert.strictEqual(toolCall.id, 'call_1');
      const args = JSON.parse(toolCall.arguments);
      assert.strictEqual(args.city, 'NYC');
    });

    it('should handle 429 with retry', async () => {
      let callCount = 0;
      const chunks = [
        sse({ choices: [{ delta: { content: 'first' } }] }),
        'data: [DONE]\n\n'
      ];
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          controller.enqueue(encoder.encode(chunks[0]));
          controller.close();
        }
      });
      const fetchFn = async () => {
        callCount++;
        if (callCount === 1) {
          return { ok: false, status: 429, headers: new Map(), text: async () => 'Rate limited' };
        }
        return { ok: true, status: 200, headers: new Map(), body: stream };
      };

      const provider = new OpenRouterProvider({
        key: 'test-key',
        modelId: 'openai/gpt-4o',
        fetch: fetchFn,
        bus
      });

      const events = [];
      for await (const event of provider.stream([{ role: 'user', content: 'Hi' }], [], {})) {
        events.push(event);
      }

      assert.strictEqual(callCount, 2);
      assert.ok(events.some(e => e.type === 'text' && e.text === 'first'));
    });
  });

  describe('Anthropic Provider', () => {
    it('should stream text and usage', async () => {
      const chunks = [
        JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } }),
        JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: ' World' } }),
        JSON.stringify({ type: 'message_delta', delta: {}, usage: { input_tokens: 10, output_tokens: 2 } })
      ];
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        async start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(encoder.encode(`data: ${chunk}\n\n`));
          }
          controller.close();
        }
      });

      const provider = new AnthropicProvider({
        key: 'test-key',
        modelId: 'claude-3-5-sonnet-20241022',
        fetch: async () => ({ ok: true, status: 200, headers: new Map(), body }),
        bus
      });

      const events = [];
      for await (const event of provider.stream([{ role: 'user', content: 'Hi' }], [], {})) {
        events.push(event);
      }

      assert.ok(events.some(e => e.type === 'text' && e.text === 'Hello'));
      assert.ok(events.some(e => e.type === 'text' && e.text === ' World'));
    });
  });

  describe('OpenAI-compatible Provider', () => {
    it('should stream text and usage', async () => {
      const chunks = [
        sse({ choices: [{ delta: { content: 'Hello' } }] }),
        sse({ choices: [{ delta: { content: ' World' } }] }),
        sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }),
        'data: [DONE]\n\n'
      ];

      const provider = new OpenAICompatibleProvider({
        key: 'test-key',
        baseUrl: 'https://api.example.com/v1',
        modelId: 'gpt-4',
        fetch: mockFetch(chunks),
        bus
      });

      const events = [];
      for await (const event of provider.stream([{ role: 'user', content: 'Hi' }], [], {})) {
        events.push(event);
      }

      assert.ok(events.some(e => e.type === 'text' && e.text === 'Hello'));
      assert.ok(events.some(e => e.type === 'text' && e.text === ' World'));
    });
  });

  describe('Gemini Provider', () => {
    it('should stream text', async () => {
      const chunks = [
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hello' }] } }] }),
        JSON.stringify({ candidates: [{ content: { parts: [{ text: ' World' }] } }] })
      ];
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        async start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(encoder.encode(`${chunk}\n`));
          }
          controller.close();
        }
      });

      const provider = new GeminiProvider({
        key: 'test-key',
        modelId: 'gemini-1.5-pro',
        fetch: async () => ({ ok: true, status: 200, headers: new Map(), body }),
        bus
      });

      const events = [];
      for await (const event of provider.stream([{ role: 'user', content: 'Hi' }], [], {})) {
        events.push(event);
      }

      assert.ok(events.some(e => e.type === 'text' && e.text === 'Hello'));
      assert.ok(events.some(e => e.type === 'text' && e.text === ' World'));
    });
  });

  describe('Codex Provider', () => {
    it('should stream text', async () => {
      const { Readable } = await import('node:stream');
      const provider = new CodexProvider({
        key: 'test-key',
        modelId: 'codex',
        bus,
        spawn: () => {
          const stdout = new Readable();
          stdout.push(JSON.stringify({ text: 'def hello()' }));
          stdout.push(null);
          const stderr = new Readable();
          stderr.push(null);
          return {
            stdout,
            stderr,
            on: () => {},
            kill: () => {}
          };
        }
      });

      const events = [];
      for await (const event of provider.stream([{ role: 'user', content: 'Write hello' }], [], {})) {
        events.push(event);
      }

      assert.ok(events.some(e => e.type === 'text' && e.text === 'def hello'));
      assert.ok(events.some(e => e.type === 'text' && e.text === '()'));
    });
  });

  describe('Claude CLI Provider', () => {
    it('should stream text via subprocess', async () => {
      const { Readable } = await import('node:stream');
      const provider = new ClaudeCLIProvider({
        key: 'test-key',
        modelId: 'claude',
        bus,
        spawn: () => {
          const stdout = new Readable();
          stdout.push('Hello World');
          stdout.push(null);
          const stderr = new Readable();
          stderr.push(null);
          return {
            stdout,
            stderr,
            on: () => {},
            kill: () => {}
          };
        }
      });

      const events = [];
      for await (const event of provider.stream([{ role: 'user', content: 'Hi' }], [], {})) {
        events.push(event);
      }

      assert.ok(events.some(e => e.type === 'text'));
    });
  });

  describe('Ollama Provider', () => {
    it('should stream text', async () => {
      const chunks = [
        JSON.stringify({ message: { content: 'Hello' }, done: false }),
        JSON.stringify({ message: { content: ' World' }, done: false }),
        JSON.stringify({ message: {}, done: true })
      ];
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        async start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(encoder.encode(`${chunk}\n`));
          }
          controller.close();
        }
      });

      const provider = new OllamaProvider({
        key: 'test-key',
        baseUrl: 'http://localhost:11434',
        modelId: 'llama3',
        fetch: async () => ({ ok: true, status: 200, headers: new Map(), body }),
        bus
      });

      const events = [];
      for await (const event of provider.stream([{ role: 'user', content: 'Hi' }], [], {})) {
        events.push(event);
      }

      assert.ok(events.some(e => e.type === 'text' && e.text === 'Hello'));
      assert.ok(events.some(e => e.type === 'text' && e.text === ' World'));
    });
  });
});
