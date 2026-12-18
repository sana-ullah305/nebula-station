/**
 * @fileoverview Agent Loop tests
 * @license MIT
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { runAgentLoop } from '../../loop.js';

describe('Agent Loop', () => {
  // Mock provider that returns text then finishes
  const createMockProvider = (responses) => {
    let index = 0;
    return {
      async *stream(messages, tools, options) {
        for (const resp of responses) {
          if (resp.type === 'text') {
            yield { type: 'text', text: resp.text };
          } else if (resp.type === 'tool_call') {
            yield { type: 'tool_call', toolCall: resp.toolCall };
          } else if (resp.type === 'usage') {
            yield { type: 'usage', usage: resp.usage };
          }
        }
      }
    };
  };
  
  // Mock tool registry
  const createMockRegistry = (toolImpls = {}) => ({
    wireFormat: () => Object.keys(toolImpls).map(name => ({
      name,
      description: toolImpls[name].description || '',
      parameters: toolImpls[name].inputSchema || {}
    })),
    dispatch: async (toolCall, ctx) => {
      const impl = toolImpls[toolCall.name];
      if (!impl) return { toolCallId: toolCall.id, result: { error: 'Unknown tool' }, isError: true };
      
      try {
        const result = await impl.execute(toolCall.arguments, ctx);
        return { toolCallId: toolCall.id, result, isError: false };
      } catch (e) {
        return { toolCallId: toolCall.id, result: { error: e.message }, isError: true };
      }
    }
  });
  
  it('should complete single turn without tool calls', async () => {
    const provider = createMockProvider([
      { type: 'text', text: 'Hello!' },
      { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }
    ]);
    
    const registry = createMockRegistry({});
    const messages = [{ role: 'user', content: 'Hi' }];
    
    const result = await runAgentLoop({
      messages,
      provider,
      emit: () => {},
      tools: registry,
      limits: { maxTurns: 5 },
      signal: AbortSignal.none,
      clock: () => Date.now(),
      cost: { calculate: () => 0 },
      dispatch: registry.dispatch.bind(registry),
      capCtx: { canUse: () => true, consent: async () => true },
      agentId: 'test-agent',
      runId: 'test-run',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 1);
    assert.strictEqual(result.messages.length, 2);
    assert.strictEqual(result.messages[1].role, 'assistant');
    assert.strictEqual(result.messages[1].content, 'Hello!');
  });
  
  it('should execute tool calls and continue', async () => {
    // Provider returns tool call on first turn, then final text on second turn
    const responses = [
      // Turn 1
      { type: 'tool_call', toolCall: { id: 'call-1', name: 'echo', arguments: { msg: 'hello' } } },
      { type: 'usage', usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } },
      // Turn 2
      { type: 'text', text: 'Tool said: hello' },
      { type: 'usage', usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 } }
    ];
    
    let turn = 0;
    const provider = {
      async *stream(messages, tools, options) {
        turn++;
        if (turn === 1) {
          yield responses[0];
          yield responses[1];
        } else if (turn === 2) {
          yield responses[2];
          yield responses[3];
        }
      }
    };
    
    const registry = createMockRegistry({
      echo: {
        description: 'Echo',
        inputSchema: { type: 'object', properties: { msg: { type: 'string' } }, required: ['msg'] },
        execute: async (args) => `Echo: ${args.msg}`
      }
    });
    
    const messages = [{ role: 'user', content: 'Use echo tool' }];
    
    const result = await runAgentLoop({
      messages,
      provider,
      emit: () => {},
      tools: registry,
      limits: { maxTurns: 5 },
      signal: AbortSignal.none,
      clock: () => Date.now(),
      cost: { calculate: () => 0 },
      dispatch: registry.dispatch.bind(registry),
      capCtx: { canUse: () => true, consent: async () => true },
      agentId: 'test-agent',
      runId: 'test-run-2',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 2);
    assert.strictEqual(result.messages.length, 4);
    
    const toolMsg = result.messages.find(m => m.role === 'tool');
    assert.ok(toolMsg);
    assert.ok(toolMsg.content.includes('Echo: hello'));
  });
  
  it('should stop at maxTurns', async () => {
    let turn = 0;
    const provider = {
      async *stream() {
        turn++;
        yield { type: 'tool_call', toolCall: { id: `call-${turn}`, name: 'noop', arguments: {} } };
        yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
      }
    };
    
    const registry = createMockRegistry({
      noop: { description: 'Noop', inputSchema: {}, execute: async () => 'done' }
    });
    
    const messages = [{ role: 'user', content: 'Loop forever' }];
    
    const result = await runAgentLoop({
      messages,
      provider,
      emit: () => {},
      tools: registry,
      limits: { maxTurns: 3 },
      signal: AbortSignal.none,
      clock: () => Date.now(),
      cost: { calculate: () => 0 },
      dispatch: registry.dispatch.bind(registry),
      capCtx: { canUse: () => true, consent: async () => true },
      agentId: 'test-agent',
      runId: 'test-run-3',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 3);
  });
  
  it('should handle tool errors gracefully', async () => {
    let turn = 0;
    const provider = {
      async *stream(messages, tools, options) {
        turn++;
        if (turn === 1) {
          yield { type: 'tool_call', toolCall: { id: 'call-1', name: 'fail', arguments: {} } };
          yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
        } else if (turn === 2) {
          yield { type: 'text', text: 'Tool failed but continuing' };
          yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
        }
      }
    };
    
    const registry = createMockRegistry({
      fail: { description: 'Fails', inputSchema: {}, execute: async () => { throw new Error('Tool error'); } }
    });
    
    const messages = [{ role: 'user', content: 'Call failing tool' }];
    
    const result = await runAgentLoop({
      messages,
      provider,
      emit: () => {},
      tools: registry,
      limits: { maxTurns: 5 },
      signal: AbortSignal.none,
      clock: () => Date.now(),
      cost: { calculate: () => 0 },
      dispatch: registry.dispatch.bind(registry),
      capCtx: { canUse: () => true, consent: async () => true },
      agentId: 'test-agent',
      runId: 'test-run-4',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 2);
    const toolMsg = result.messages.find(m => m.role === 'tool');
    assert.ok(toolMsg.is_error);
  });

  it('passes the configured model to provider stream options', async () => {
    let seenModelId;
    const provider = {
      async *stream(messages, tools, options) {
        seenModelId = options.modelId;
        yield { type: 'text', text: 'Hello!' };
        yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
      }
    };

    const registry = createMockRegistry({});
    const messages = [{ role: 'user', content: 'Hi' }];

    await runAgentLoop({
      messages,
      provider,
      emit: () => {},
      tools: registry,
      limits: { maxTurns: 5 },
      signal: AbortSignal.none,
      clock: () => Date.now(),
      cost: { calculate: () => 0 },
      dispatch: registry.dispatch.bind(registry),
      capCtx: { canUse: () => true, consent: async () => true },
      agentId: 'test-agent',
      runId: 'test-run-model',
      model: 'anthropic/claude-3-opus',
      trigger: 'test'
    });

    assert.strictEqual(seenModelId, 'anthropic/claude-3-opus');
  });
});
