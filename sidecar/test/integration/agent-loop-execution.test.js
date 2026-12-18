/**
 * @fileoverview Agent Loop Execution Integration Tests (Mock Provider)
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { runAgentLoop } from '../../loop.js';
import { makeRegistry, registerBuiltinFamilies } from '../../tools/registry.js';
import { createConsentBroker } from '../../permissions.js';
import { resolveTools, createCapGate } from '../../capability/resolve.js';
import { tmpdir } from 'os';
import { join } from 'path';

describe('Agent Loop Execution Integration', () => {
  let registry;
  let consentBroker;
  let testRoot;
  const allTools = [
    'fs.read', 'fs.write', 'fs.list', 'fs.search',
    'web_search', 'web_fetch', 'web_request',
    'notebook.write', 'notebook.read', 'recall_conversation',
    'team.dispatch', 'team.spawn', 'team.summon', 'team.subagents',
    'team.steer', 'routine.list', 'session.list', 'task.list', 'loop.list', 'station.status', 'station.map', 'station.plan', 'station.build',
    'code.run', 'todo', 'deliverable_note',
    'shell.exec', 'shell.bg.write', 'shell.bg.read', 'terminal.list', 'verify.run',
    'browser.navigate', 'browser.snapshot',
    'skill.write', 'skill.list',
  ];

  before(async () => {
    testRoot = join(tmpdir(), 'nebula-test-loop-integration');
    
    registry = makeRegistry();
    await registerBuiltinFamilies(registry, {});
    
    consentBroker = createConsentBroker({
      workspaceRoot: testRoot,
      getFullAccess: () => true, // Full access for testing
      askHuman: async () => true
    });
  });

  // Mock provider factory
  function createMockProvider(responses) {
    let responseIndex = 0;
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
  }

  // Build capability context
  function buildCapCtx(agentId, station) {
    const resolved = resolveTools(agentId, station, { CAP_REGISTRY: {} }, { allTools });
    return {
      canUse: createCapGate(resolved),
      consent: async (capability, scope, args) => {
        return consentBroker.check(capability, scope, args);
      }
    };
  }

  it('should complete single turn without tool calls', async () => {
    const provider = createMockProvider([
      { type: 'text', text: 'Hello! How can I help?' },
      { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }
    ]);
    
    const station = {
      rooms: [{ id: 'room-1', objects: ['computer', 'cabinet'] }],
      agentPositions: { 'test-agent': 'room-1' }
    };
    
    const messages = [{ role: 'user', content: 'Hi' }];
    const capCtx = buildCapCtx('test-agent', station);
    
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
      capCtx,
      agentId: 'test-agent',
      runId: 'test-run-1',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 1);
    assert.strictEqual(result.messages.length, 2);
    assert.strictEqual(result.messages[1].role, 'assistant');
    assert.strictEqual(result.messages[1].content, 'Hello! How can I help?');
  });

  it('should execute tool calls and continue loop', async () => {
    let turn = 0;
    const provider = {
      async *stream(messages, tools, options) {
        turn++;
        if (turn === 1) {
          yield { type: 'tool_call', toolCall: { id: 'call-1', name: 'todo', arguments: { action: 'list' } } };
          yield { type: 'usage', usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } };
        } else if (turn === 2) {
          yield { type: 'text', text: 'Here are your todos: []' };
          yield { type: 'usage', usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 } };
        }
      }
    };
    
    const station = {
      rooms: [{ id: 'room-1', objects: ['computer', 'cabinet'] }],
      agentPositions: { 'test-agent': 'room-1' }
    };
    
    const messages = [{ role: 'user', content: 'List my todos' }];
    const capCtx = buildCapCtx('test-agent', station);
    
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
      capCtx,
      agentId: 'test-agent',
      runId: 'test-run-2',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 2);
    assert.strictEqual(result.messages.length, 4);
    
    const toolMsg = result.messages.find(m => m.role === 'tool');
    assert.ok(toolMsg);
    assert.ok(Array.isArray(toolMsg.content));
  });

  it('should stop at maxTurns limit', async () => {
    let turn = 0;
    const provider = {
      async *stream() {
        turn++;
        yield { type: 'tool_call', toolCall: { id: `call-${turn}`, name: 'todo', arguments: { action: 'list' } } };
        yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
      }
    };
    
    const station = {
      rooms: [{ id: 'room-1', objects: ['computer', 'cabinet'] }],
      agentPositions: { 'test-agent': 'room-1' }
    };
    
    const messages = [{ role: 'user', content: 'Loop forever' }];
    const capCtx = buildCapCtx('test-agent', station);
    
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
      capCtx,
      agentId: 'test-agent',
      runId: 'test-run-3',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 3);
  });

  it('should handle tool errors gracefully and continue', async () => {
    let turn = 0;
    const provider = {
      async *stream(messages, tools, options) {
        turn++;
        if (turn === 1) {
          yield { type: 'tool_call', toolCall: { id: 'call-1', name: 'nonexistent.tool', arguments: {} } };
          yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
        } else if (turn === 2) {
          yield { type: 'text', text: 'Tool failed but continuing' };
          yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
        }
      }
    };
    
    const station = {
      rooms: [{ id: 'room-1', objects: ['computer', 'cabinet'] }],
      agentPositions: { 'test-agent': 'room-1' }
    };
    
    const messages = [{ role: 'user', content: 'Call failing tool' }];
    const capCtx = buildCapCtx('test-agent', station);
    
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
      capCtx,
      agentId: 'test-agent',
      runId: 'test-run-4',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 2);
    
    const toolMsg = result.messages.find(m => m.role === 'tool');
    assert.ok(toolMsg);
    assert.ok(toolMsg.content.error || toolMsg.content.isError);
  });

  it('should respect abort signal', async () => {
    const controller = new AbortController();
    
    const provider = {
      async *stream() {
        yield { type: 'tool_call', toolCall: { id: 'call-1', name: 'todo', arguments: { action: 'list' } } };
        yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
        // Should not reach here if aborted
        yield { type: 'text', text: 'Should not appear' };
      }
    };
    
    const station = {
      rooms: [{ id: 'room-1', objects: ['computer', 'cabinet'] }],
      agentPositions: { 'test-agent': 'room-1' }
    };
    
    const messages = [{ role: 'user', content: 'Test abort' }];
    const capCtx = buildCapCtx('test-agent', station);
    
    // Abort immediately
    controller.abort();
    
    const result = await runAgentLoop({
      messages,
      provider,
      emit: () => {},
      tools: registry,
      limits: { maxTurns: 5 },
      signal: controller.signal,
      clock: () => Date.now(),
      cost: { calculate: () => 0 },
      dispatch: registry.dispatch.bind(registry),
      capCtx,
      agentId: 'test-agent',
      runId: 'test-run-5',
      model: 'test-model',
      trigger: 'test'
    });
    
    // Should have 0 turns due to immediate abort
    assert.strictEqual(result.turns, 0);
  });

  it('should track cost across turns', async () => {
    let totalCost = 0;
    const costCalculator = { calculate: (usage) => {
      const cost = (usage.prompt_tokens * 0.00001) + (usage.completion_tokens * 0.00003);
      totalCost += cost;
      return cost;
    }};
    
    let turn = 0;
    const provider = {
      async *stream() {
        turn++;
        if (turn === 1) {
          yield { type: 'text', text: 'First response' };
          yield { type: 'usage', usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } };
        } else if (turn === 2) {
          yield { type: 'text', text: 'Second response' };
          yield { type: 'usage', usage: { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 } };
        }
      }
    };
    
    const station = {
      rooms: [{ id: 'room-1', objects: ['computer', 'cabinet'] }],
      agentPositions: { 'test-agent': 'room-1' }
    };
    
    const messages = [{ role: 'user', content: 'Test cost' }];
    const capCtx = buildCapCtx('test-agent', station);
    
    const result = await runAgentLoop({
      messages,
      provider,
      emit: () => {},
      tools: registry,
      limits: { maxTurns: 5 },
      signal: AbortSignal.none,
      clock: () => Date.now(),
      cost: costCalculator,
      dispatch: registry.dispatch.bind(registry),
      capCtx,
      agentId: 'test-agent',
      runId: 'test-run-6',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 2);
    assert.ok(totalCost > 0);
    assert.ok(result.cost >= 0);
  });

  it('should handle multiple tool calls in one turn', async () => {
    let turn = 0;
    const provider = {
      async *stream() {
        turn++;
        if (turn === 1) {
          yield { type: 'tool_call', toolCall: { id: 'call-1', name: 'todo', arguments: { action: 'list' } } };
          yield { type: 'tool_call', toolCall: { id: 'call-2', name: 'todo', arguments: { action: 'add', item: 'New todo' } } };
          yield { type: 'usage', usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } };
        } else if (turn === 2) {
          yield { type: 'text', text: 'Added todo and listed them' };
          yield { type: 'usage', usage: { prompt_tokens: 15, completion_tokens: 10, total_tokens: 25 } };
        }
      }
    };
    
    const station = {
      rooms: [{ id: 'room-1', objects: ['computer', 'cabinet'] }],
      agentPositions: { 'test-agent': 'room-1' }
    };
    
    const messages = [{ role: 'user', content: 'Add and list todos' }];
    const capCtx = buildCapCtx('test-agent', station);
    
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
      capCtx,
      agentId: 'test-agent',
      runId: 'test-run-7',
      model: 'test-model',
      trigger: 'test'
    });
    
    assert.strictEqual(result.turns, 2);
    
    const toolMsgs = result.messages.filter(m => m.role === 'tool');
    assert.strictEqual(toolMsgs.length, 2);
  });
});
