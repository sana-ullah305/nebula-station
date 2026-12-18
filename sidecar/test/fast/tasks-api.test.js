/**
 * @fileoverview Fast tests for the task surface backing GET /api/tasks.
 *
 * A task is a workflow run (factory production run) — real application state.
 * These tests exercise createWorkflowEngine directly: register a workflow, run a
 * factory workflow end-to-end (producing a real run), then verify listRuns(),
 * getRun() and the per-run transcript stream (`task:${runId}`) produced by the
 * wired-in transcript store.
 *
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert';
import { createFactoryStore, FACTORY_TYPES } from '../../factory-store.js';
import { createWorkflowEngine } from '../../workflow.js';
import { createTranscriptStore } from '../../transcriptstore.js';
import { createUBus } from '../../ubus.js';
import { makeRegistry } from '../../tools/registry.js';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';

const ROSTER = [
  { id: 'agent-owner', name: 'OWNER', specialty: 'owner', departmentId: 'command', approvalMode: 'full' },
  { id: 'agent-ultrod', name: 'ULTROD', specialty: 'chief', departmentId: 'command', approvalMode: 'full' },
  { id: 'agent-nova', name: 'NOVA', specialty: 'researcher', departmentId: 'research', approvalMode: 'full' },
  { id: 'agent-pixel', name: 'PIXEL', specialty: 'writer', departmentId: 'creative', approvalMode: 'full' }
];

const WORKFLOW = {
  id: 'task-wf',
  name: 'Task workflow',
  description: 'Minimal workflow for task management tests',
  factoryType: FACTORY_TYPES.CONTENT,
  stages: [
    { id: 'research', name: 'Research', agentId: 'agent-nova', prompt: 'Research the topic.', tools: [], maxTurns: 5 },
    { id: 'write', name: 'Write', agentId: 'agent-pixel', prompt: 'Write the report.', tools: [], maxTurns: 5 }
  ]
};

function newRoot(suffix) {
  return join(tmpdir(), `nebula-test-tasks-${randomUUID()}-${suffix}`);
}

async function buildEngine(root) {
  const bus = createUBus();
  const factoryStore = createFactoryStore({ workspacesRoot: root, agentRoster: ROSTER });
  await factoryStore.load();
  const transcriptStore = createTranscriptStore({ transcriptsRoot: join(root, 'transcripts'), bus });

  const registry = makeRegistry();
  const getAgent = (agentId) => ROSTER.find((a) => a.id === agentId) || null;
  const resolveRunModel = () => ({ provider: 'openrouter', modelId: 'anthropic/claude-3.5-sonnet', reasoningEffort: null });
  const getProvider = async () => ({
    async *stream() {
      yield { type: 'text', text: 'Stage completed.' };
      yield { type: 'usage', usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } };
    }
  });
  const buildCapCtx = () => ({
    canUse: () => true,
    consent: async () => ({ granted: true, tier: 1 }),
    beforeToolExecute: async () => {}
  });

  const engine = createWorkflowEngine({
    bus,
    factoryStore,
    toolRegistry: registry,
    getProvider,
    buildCapCtx,
    resolveRunModel,
    getAgent,
    transcript: transcriptStore,
    limits: { maxTurns: 5, maxTokens: 20000, maxCost: 1.00 }
  });
  engine.registerWorkflow(WORKFLOW);
  return { bus, factoryStore, transcriptStore, engine, getAgent };
}

async function runTask(engine, factoryStore) {
  const factory = await factoryStore.create({
    name: 'Test Factory',
    type: FACTORY_TYPES.CONTENT,
    owner: 'agent-owner',
    agents: ['agent-nova', 'agent-pixel'],
    status: 'active'
  });
  await factoryStore.linkWorkflows(factory.id, [WORKFLOW.id]);
  const run = await engine.runWorkflow(factory.id, WORKFLOW.id, { topic: 'nebula' }, 'test');
  return { factory, run };
}

describe('Task surface (workflow runs)', () => {
  it('listRuns returns real runs with factoryId, workflowId and status', async () => {
    const { factoryStore, engine } = await buildEngine(newRoot('one'));
    const { run, factory } = await runTask(engine, factoryStore);

    const runs = engine.listRuns();
    assert.strictEqual(runs.length, 1);
    assert.strictEqual(runs[0].id, run.id);
    assert.strictEqual(runs[0].factoryId, factory.id);
    assert.strictEqual(runs[0].workflowId, WORKFLOW.id);
    assert.ok(['running', 'completed', 'failed', 'paused'].includes(runs[0].status));
    assert.strictEqual(typeof runs[0].startedAt, 'number');
  });

  it('getRun returns task detail with stage results', async () => {
    const { factoryStore, engine } = await buildEngine(newRoot('two'));
    const { run } = await runTask(engine, factoryStore);

    const detail = engine.getRun(run.id);
    assert.ok(detail, 'task detail should exist');
    assert.strictEqual(detail.id, run.id);
    assert.strictEqual(detail.factoryId, run.factoryId);
    assert.strictEqual(detail.workflowId, WORKFLOW.id);
    assert.strictEqual(detail.stageResults.length, WORKFLOW.stages.length);
    assert.strictEqual(detail.stageResults[0].agentId, 'agent-nova');
    assert.strictEqual(detail.stageResults[1].agentId, 'agent-pixel');
  });

  it('listRuns is ordered newest first and is empty before any run', async () => {
    const { factoryStore, engine } = await buildEngine(newRoot('three'));
    assert.strictEqual(engine.listRuns().length, 0);

    await runTask(engine, factoryStore);
    const { run: second } = await runTask(engine, factoryStore);

    const runs = engine.listRuns();
    assert.strictEqual(runs.length, 2);
    assert.strictEqual(runs[0].id, second.id); // newest first
    assert.ok(runs[0].startedAt >= runs[1].startedAt);
  });

  it('each run writes a transcript to the task:${runId} stream', async () => {
    const { transcriptStore, engine, factoryStore } = await buildEngine(newRoot('four'));
    const { run } = await runTask(engine, factoryStore);

    const rows = await transcriptStore.pageAfter(`task:${run.id}`);
    assert.ok(rows.length > 0, 'task transcript should not be empty');
    const kinds = rows.map((r) => r.kind);
    assert.ok(kinds.includes('system'), 'transcript should include run start/end system rows');
    assert.ok(kinds.includes('assistant'), 'transcript should include assistant rows');
    // Rows carry the source (stage) run id rooted at the task run id
    assert.ok(rows.every((r) => String(r.sourceRunId).startsWith(run.id)));
    // All rows live in the task-level stream
    assert.ok(rows.every((r) => r.streamId === `task:${run.id}`));
  });

  it('unknown task detail returns null', async () => {
    const { engine } = await buildEngine(newRoot('five'));
    assert.strictEqual(engine.getRun('does-not-exist'), null);
  });

  after(async () => {
    // no-op placeholder; each test uses a fresh temp root
  });
});
