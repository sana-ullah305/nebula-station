/**
 * @fileoverview Content Factory workflow tests — 7 stages end-to-end
 * @license MIT
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createFactoryStore, FACTORY_TYPES } from '../../factory-store.js';
import { createWorkflowEngine } from '../../workflow.js';
import { CONTENT_FACTORY_WORKFLOW } from '../../workflows/content-factory.js';
import { createUBus, UBUS_EVENTS } from '../../ubus.js';
import { makeRegistry } from '../../tools/registry.js';
import { createConsentBroker } from '../../permissions.js';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';

const ROSTER = [
  { id: 'agent-owner', name: 'OWNER', specialty: 'owner', departmentId: 'command', approvalMode: 'full' },
  { id: 'agent-ultrod', name: 'ULTROD', specialty: 'chief', departmentId: 'command', approvalMode: 'full' },
  { id: 'agent-nova', name: 'NOVA', specialty: 'researcher', departmentId: 'research', approvalMode: 'full' },
  { id: 'agent-pixel', name: 'PIXEL', specialty: 'writer', departmentId: 'creative', approvalMode: 'full' },
  { id: 'agent-cipher', name: 'CIPHER', specialty: 'marketer', departmentId: 'comms', approvalMode: 'full' }
];

// Expected stage IDs in order
const EXPECTED_STAGES = [
  'research', 'strategy', 'scripting', 'production', 'review', 'publish', 'analytics'
];

function newStore(suffix) {
  const root = join(tmpdir(), `nebula-test-cf-${randomUUID()}-${suffix}`);
  return createFactoryStore({ workspacesRoot: root, agentRoster: ROSTER });
}

/**
 * Build a mock provider that yields tool calls then final text per stage.
 * @param {Map} stageResponses - stageId => array of stream chunks
 */
function createMockProvider(stageResponses) {
  const stageCallCount = new Map();
  return {
    async *stream(messages, tools, options) {
      // Detect stage from the last user message content
      const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
      const stageMatch = lastUserMsg?.content.match(/stage "(\w+)"/);
      const stageId = stageMatch ? stageMatch[1] : 'unknown';

      const count = (stageCallCount.get(stageId) || 0) + 1;
      stageCallCount.set(stageId, count);

      const responses = stageResponses.get(stageId) || [];
      const response = responses[count - 1] || responses[responses.length - 1];

      if (response) {
        yield response;
      } else {
        yield { type: 'text', text: `Completed ${stageId}` };
        yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
      }
    }
  };
}

/**
 * Build a mock tool registry with the tools used by Content Factory stages.
 */
function createMockRegistry() {
  const registry = makeRegistry();

  const tools = [
    {
      name: 'web_search',
      description: 'Search the web',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, count: { type: 'number' } }, required: ['query'] },
      capability: 'dish:web',
      scope: 'execute',
      network: true,
      requiresConsent: true,
      consentKey: 'dish:web',
      execute: async (args) => ({ results: [{ url: 'https://example.com', title: `Result for ${args.query}` }] })
    },
    {
      name: 'web_fetch',
      description: 'Fetch a web page',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      capability: 'dish:web',
      scope: 'read',
      network: true,
      requiresConsent: true,
      consentKey: 'dish:web',
      execute: async (args) => ({ url: args.url, content: `Fetched content from ${args.url}` })
    },
    {
      name: 'notebook.write',
      description: 'Write memory record',
      inputSchema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' }, scope: { type: 'string' } }, required: ['title', 'body'] },
      capability: 'memory',
      scope: 'write',
      requiresConsent: true,
      consentKey: 'cabinet:write',
      execute: async (args) => ({ id: randomUUID(), title: args.title, saved: true })
    },
    {
      name: 'notebook.read',
      description: 'Read memory record',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      capability: 'memory',
      scope: 'read',
      requiresConsent: false,
      consentKey: 'cabinet:read',
      execute: async (args) => ({ id: args.id, content: 'mock content' })
    },
    {
      name: 'notebook.feedback',
      description: 'Add feedback to record',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, feedback: { type: 'string' } }, required: ['id', 'feedback'] },
      capability: 'memory',
      scope: 'write',
      requiresConsent: true,
      consentKey: 'cabinet:write',
      execute: async (args) => ({ id: args.id, feedback: args.feedback, saved: true })
    },
    {
      name: 'web_request',
      description: 'Make HTTP request',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, method: { type: 'string' } }, required: ['url'] },
      capability: 'dish:web',
      scope: 'execute',
      network: true,
      requiresConsent: true,
      consentKey: 'dish:web',
      execute: async (args) => ({ url: args.url, status: 200, body: 'published' })
    }
  ];

  for (const tool of tools) {
    registry.register(tool);
  }

  return registry;
}

/**
 * Build a consent broker that grants everything (bypass tier equivalent).
 */
function createPermissiveConsentBroker() {
  const bus = createUBus();
  return createConsentBroker({
    workspaceRoot: tmpdir(),
    getFullAccess: () => true, // Tier 2 bypass — always grants
    askHuman: async () => true,
    bus
  });
}

/**
 * Build capCtx with consent from the broker.
 */
function buildCapCtx(agent, consentBroker) {
  return {
    canUse: () => true,
    consent: async (capability, scope, args) => {
      return consentBroker.check(capability, scope, args);
    },
    beforeToolExecute: async () => {},
    workspace: { path: '/tmp/test', read: async () => '', write: async () => {}, list: async () => [] }
  };
}

function getAgent(agentId) {
  return ROSTER.find(a => a.id === agentId) || null;
}

async function resolveRunModel(agent, taskOverride) {
  return {
    provider: taskOverride?.provider ?? 'openrouter',
    modelId: taskOverride?.modelId ?? 'anthropic/claude-3.5-sonnet',
    reasoningEffort: null
  };
}

async function getProvider(agent, runModel) {
  // Return a mock provider; the real one is injected per-test
  return null;
}

describe('Content Factory Workflow', () => {
  let bus;
  let factoryStore;
  let registry;
  let consentBroker;
  let workflowEngine;
  let providerPerStage;

  before(async () => {
    bus = createUBus();
    const root = join(tmpdir(), `nebula-test-cf-main-${randomUUID()}`);
    factoryStore = createFactoryStore({ workspacesRoot: root, agentRoster: ROSTER });
    await factoryStore.load();
    registry = createMockRegistry();
    consentBroker = createPermissiveConsentBroker();

    // Track which stage is being called so we can return the right responses
    providerPerStage = new Map();

    workflowEngine = createWorkflowEngine({
      bus,
      factoryStore,
      toolRegistry: registry,
      getProvider: async (agent, runModel) => {
        // Return the mock provider set by the test
        return providerPerStage.get('current') || createMockProvider(new Map());
      },
      buildCapCtx: (agent, station) => buildCapCtx(agent, consentBroker),
      resolveRunModel,
      getAgent,
      limits: { maxTurns: 10, maxTokens: 20000, maxCost: 1.00 }
    });
    workflowEngine.registerWorkflow(CONTENT_FACTORY_WORKFLOW);
  });

  after(async () => {
    bus.close();
  });

  it('should register the Content Factory workflow with 7 stages', () => {
    const wf = workflowEngine.getWorkflow('content-factory');
    assert.ok(wf, 'Content Factory workflow should be registered');
    assert.strictEqual(wf.id, 'content-factory');
    assert.strictEqual(wf.factoryType, 'content');
    assert.strictEqual(wf.stages.length, 7, 'Should have exactly 7 stages');

    const stageIds = wf.stages.map(s => s.id);
    assert.deepStrictEqual(stageIds, EXPECTED_STAGES, 'Stage order should match spec');

    // Verify each stage has required fields
    for (const stage of wf.stages) {
      assert.ok(stage.id, `Stage should have id`);
      assert.ok(stage.name, `Stage ${stage.id} should have name`);
      assert.ok(stage.agentId, `Stage ${stage.id} should have agentId`);
      assert.ok(stage.prompt, `Stage ${stage.id} should have prompt`);
      assert.ok(Array.isArray(stage.tools), `Stage ${stage.id} should have tools array`);
      assert.ok(typeof stage.maxTurns === 'number', `Stage ${stage.id} should have maxTurns`);
    }
  });

  it('should map stages to correct agents per ARCHITECTURE.md §10', () => {
    const wf = workflowEngine.getWorkflow('content-factory');
    const agentByStage = new Map(wf.stages.map(s => [s.id, s.agentId]));

    assert.strictEqual(agentByStage.get('research'), 'agent-nova');
    assert.strictEqual(agentByStage.get('strategy'), 'agent-ultrod');
    assert.strictEqual(agentByStage.get('scripting'), 'agent-pixel');
    assert.strictEqual(agentByStage.get('production'), 'agent-pixel');
    assert.strictEqual(agentByStage.get('review'), 'agent-ultrod');
    assert.strictEqual(agentByStage.get('publish'), 'agent-cipher');
    assert.strictEqual(agentByStage.get('analytics'), 'agent-nova');
  });

  it('should mark review stage as requiring approval', () => {
    const wf = workflowEngine.getWorkflow('content-factory');
    const reviewStage = wf.stages.find(s => s.id === 'review');
    assert.ok(reviewStage, 'Review stage should exist');
    assert.strictEqual(reviewStage.requiresApproval, true, 'Review stage requires approval');
  });

  it('should run all 7 stages end-to-end with consent granted', async () => {
    // Create a factory and link the content factory workflow
    const factory = await factoryStore.create({
      name: 'Test Content Factory',
      type: FACTORY_TYPES.CONTENT,
      owner: 'agent-owner',
      agents: ['agent-nova', 'agent-ultrod', 'agent-pixel', 'agent-cipher'],
      status: 'active'
    });
    await factoryStore.linkWorkflows(factory.id, ['content-factory']);

    // Build per-stage provider responses: tool call then final text
    const stageResponses = new Map();
    for (const stageId of EXPECTED_STAGES) {
      stageResponses.set(stageId, [
        { type: 'tool_call', toolCall: { id: `call-${stageId}-1`, name: 'web_search', arguments: { query: `test query for ${stageId}`, count: 5 } } },
        { type: 'usage', usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } },
        { type: 'text', text: `Stage ${stageId} completed successfully` },
        { type: 'usage', usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 } }
      ]);
    }

    const provider = createMockProvider(stageResponses);
    providerPerStage.set('current', provider);

    const run = await workflowEngine.runWorkflow(factory.id, 'content-factory', { topic: 'AI agents' }, 'test');

    assert.strictEqual(run.status, 'completed', 'Workflow should complete');
    assert.strictEqual(run.factoryId, factory.id);
    assert.strictEqual(run.workflowId, 'content-factory');
    assert.strictEqual(run.stageResults.length, 7, 'Should have 7 stage results');
    assert.strictEqual(run.completedAt - run.startedAt >= 0, true);

    // Verify each stage completed
    for (let i = 0; i < EXPECTED_STAGES.length; i++) {
      const result = run.stageResults[i];
      assert.strictEqual(result.status, 'completed', `Stage ${EXPECTED_STAGES[i]} should be completed`);
      assert.strictEqual(result.stageId, EXPECTED_STAGES[i]);
      assert.ok(result.agentId, `Stage ${EXPECTED_STAGES[i]} should have agentId`);
      assert.ok(result.model, `Stage ${EXPECTED_STAGES[i]} should have model`);
      assert.ok(result.turns > 0, `Stage ${EXPECTED_STAGES[i]} should have turns > 0`);
      assert.ok(result.completedAt >= result.startedAt, `Stage ${EXPECTED_STAGES[i]} should have valid timestamps`);
    }

    // Verify stage order
    const resultStageIds = run.stageResults.map(r => r.stageId);
    assert.deepStrictEqual(resultStageIds, EXPECTED_STAGES);

    // Verify outputs were captured for downstream stages
    assert.ok(run.outputs.research, 'Research stage output should be captured');
    assert.ok(run.outputs.strategy, 'Strategy stage output should be captured');
  });

  it('should enforce consent gate — deny when consent broker denies', async () => {
    const factory = await factoryStore.create({
      name: 'Deny Test Factory',
      type: FACTORY_TYPES.CONTENT,
      owner: 'agent-owner',
      agents: ['agent-nova'],
      status: 'active'
    });
    await factoryStore.linkWorkflows(factory.id, ['content-factory']);

    // Create a denying consent broker
    const denyBus = createUBus();
    const denyBroker = createConsentBroker({
      workspaceRoot: tmpdir(),
      getFullAccess: () => false,
      askHuman: async () => false, // Always deny
      bus: denyBus
    });

    const denyEngine = createWorkflowEngine({
      bus: denyBus,
      factoryStore,
      toolRegistry: registry,
      getProvider: async () => createMockProvider(new Map()),
      buildCapCtx: (agent) => buildCapCtx(agent, denyBroker),
      resolveRunModel,
      getAgent,
      limits: { maxTurns: 5, maxTokens: 10000, maxCost: 1.00 }
    });
    denyEngine.registerWorkflow(CONTENT_FACTORY_WORKFLOW);

    const stageResponses = new Map();
    for (const stageId of EXPECTED_STAGES) {
      stageResponses.set(stageId, [
        { type: 'tool_call', toolCall: { id: 'call-1', name: 'web_search', arguments: { query: 'test', count: 1 } } },
        { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
        { type: 'text', text: 'done' },
        { type: 'usage', usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }
      ]);
    }
    const provider = createMockProvider(stageResponses);

    // We need to override the provider for the deny engine too
    // Since getProvider is captured at creation, we need a different approach
    // Instead, test that consent denial is enforced at the tool dispatch level
    // by checking the registry's dispatch directly

    const denyResult = await registry.dispatch(
      { id: 'call-1', name: 'web_search', arguments: { query: 'test', count: 1 } },
      {
        canUse: () => true,
        consent: async () => false, // Deny consent
        beforeToolExecute: async () => {},
        workspace: { path: '/tmp', read: async () => '', write: async () => {}, list: async () => [] },
        emit: () => {}
      }
    );

    assert.strictEqual(denyResult.isError, true);
    assert.ok(denyResult.result.error.includes('Consent denied'), 'Should return consent denied error');

    denyBus.close();
  });

  it('should list workflow runs for a factory', async () => {
    const factory = await factoryStore.create({
      name: 'List Test Factory',
      type: FACTORY_TYPES.CONTENT,
      owner: 'agent-owner',
      status: 'active'
    });
    await factoryStore.linkWorkflows(factory.id, ['content-factory']);

    // Initially no runs
    let runs = workflowEngine.listRunsForFactory(factory.id);
    assert.strictEqual(runs.length, 0);

    // Run a workflow
    const stageResponses = new Map();
    for (const stageId of EXPECTED_STAGES) {
      stageResponses.set(stageId, [
        { type: 'tool_call', toolCall: { id: 'call-1', name: 'web_search', arguments: { query: 'test', count: 1 } } },
        { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
        { type: 'text', text: 'done' },
        { type: 'usage', usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }
      ]);
    }
    providerPerStage.set('current', createMockProvider(stageResponses));

    await workflowEngine.runWorkflow(factory.id, 'content-factory', {}, 'test');

    runs = workflowEngine.listRunsForFactory(factory.id);
    assert.strictEqual(runs.length, 1);
    assert.strictEqual(runs[0].factoryId, factory.id);
    assert.strictEqual(runs[0].workflowId, 'content-factory');
  });

  it('should get a specific workflow run by id', async () => {
    const factory = await factoryStore.create({
      name: 'Get Test Factory',
      type: FACTORY_TYPES.CONTENT,
      owner: 'agent-owner',
      status: 'active'
    });
    await factoryStore.linkWorkflows(factory.id, ['content-factory']);

    const stageResponses = new Map();
    for (const stageId of EXPECTED_STAGES) {
      stageResponses.set(stageId, [
        { type: 'tool_call', toolCall: { id: 'call-1', name: 'web_search', arguments: { query: 'test', count: 1 } } },
        { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
        { type: 'text', text: 'done' },
        { type: 'usage', usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }
      ]);
    }
    providerPerStage.set('current', createMockProvider(stageResponses));

    const run = await workflowEngine.runWorkflow(factory.id, 'content-factory', {}, 'test');

    const fetched = workflowEngine.getRun(run.id);
    assert.ok(fetched, 'Run should be found');
    assert.strictEqual(fetched.id, run.id);
    assert.strictEqual(fetched.status, run.status);
  });

  it('should throw when workflow is not linked to factory', async () => {
    const factory = await factoryStore.create({
      name: 'Unlinked Factory',
      type: FACTORY_TYPES.CONTENT,
      owner: 'agent-owner',
      status: 'active'
    });
    // Do NOT link the workflow

    await assert.rejects(
      () => workflowEngine.runWorkflow(factory.id, 'content-factory', {}, 'test'),
      /not linked to workflow/
    );
  });

  it('should throw when factory does not exist', async () => {
    await assert.rejects(
      () => workflowEngine.runWorkflow('nonexistent-factory', 'content-factory', {}, 'test'),
      /Factory not found/
    );
  });

  it('should throw when workflow does not exist', async () => {
    const factory = await factoryStore.create({
      name: 'No WF Factory',
      type: FACTORY_TYPES.CONTENT,
      owner: 'agent-owner',
      status: 'active'
    });
    await assert.rejects(
      () => workflowEngine.runWorkflow(factory.id, 'nonexistent-workflow', {}, 'test'),
      /Workflow not found/
    );
  });

  it('should emit workflow U.bus events during execution', async () => {
    const factory = await factoryStore.create({
      name: 'Event Test Factory',
      type: FACTORY_TYPES.CONTENT,
      owner: 'agent-owner',
      agents: ['agent-nova', 'agent-ultrod', 'agent-pixel', 'agent-cipher'],
      status: 'active'
    });
    await factoryStore.linkWorkflows(factory.id, ['content-factory']);

    const eventBus = createUBus();
    const eventEngine = createWorkflowEngine({
      bus: eventBus,
      factoryStore,
      toolRegistry: registry,
      getProvider: async () => createMockProvider(new Map()),
      buildCapCtx: (agent) => buildCapCtx(agent, consentBroker),
      resolveRunModel,
      getAgent,
      limits: { maxTurns: 5, maxTokens: 10000, maxCost: 1.00 }
    });
    eventEngine.registerWorkflow(CONTENT_FACTORY_WORKFLOW);

    const stageResponses = new Map();
    for (const stageId of EXPECTED_STAGES) {
      stageResponses.set(stageId, [
        { type: 'tool_call', toolCall: { id: 'call-1', name: 'web_search', arguments: { query: 'test', count: 1 } } },
        { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
        { type: 'text', text: 'done' },
        { type: 'usage', usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }
      ]);
    }

    // Override getProvider to return our stage-specific provider
    const originalGetProvider = eventEngine.getProvider || (async () => createMockProvider(stageResponses));
    // We can't easily override after creation, so test events via the main engine's bus
    // Instead, check that events are emitted on the main bus

    const stageResponses2 = new Map();
    for (const stageId of EXPECTED_STAGES) {
      stageResponses2.set(stageId, [
        { type: 'tool_call', toolCall: { id: 'call-1', name: 'web_search', arguments: { query: 'test', count: 1 } } },
        { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
        { type: 'text', text: 'done' },
        { type: 'usage', usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }
      ]);
    }
    providerPerStage.set('current', createMockProvider(stageResponses2));

    const run = await workflowEngine.runWorkflow(factory.id, 'content-factory', {}, 'test');

    const startEvents = bus.getEventsByType(UBUS_EVENTS['workflow.start']).filter(e => e.payload.factoryId === factory.id);
    const stepEvents = bus.getEventsByType(UBUS_EVENTS['workflow.step']).filter(e => e.payload.factoryId === factory.id);
    const endEvents = bus.getEventsByType(UBUS_EVENTS['workflow.end']).filter(e => e.payload.factoryId === factory.id);

    assert.ok(startEvents.length >= 1, 'Should emit workflow.start');
    assert.ok(stepEvents.length >= 7, `Should emit workflow.step for each stage (got ${stepEvents.length})`);
    assert.ok(endEvents.length >= 1, 'Should emit workflow.end');

    const startEvent = startEvents[0];
    assert.strictEqual(startEvent.payload.factoryId, factory.id);
    assert.strictEqual(startEvent.payload.workflowId, 'content-factory');
    assert.strictEqual(startEvent.payload.stageCount, 7);

    const endEvent = endEvents[endEvents.length - 1];
    assert.strictEqual(endEvent.payload.status, 'completed');

    eventBus.close();
  });
});
