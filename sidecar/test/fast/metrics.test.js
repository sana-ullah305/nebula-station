/**
 * @fileoverview Fast tests for Agent Performance KPIs (T030).
 *
 * The metrics store derives every metric from real run/cost data: agent loop
 * runs and workflow stage runs, where cost is accumulated from usage receipts
 * (logUsageReceipt / getCostSummary in providers/usage-receipts.js). Nothing
 * here is simulated.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import { createMetricsStore } from '../../metrics-store.js';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';

function newRoot(suffix) {
  return join(tmpdir(), `nebula-test-metrics-${randomUUID()}-${suffix}`);
}

const NOW = 1_700_000_000_000;

function makeRun(overrides = {}) {
  return {
    id: `run-${randomUUID().slice(0, 6)}`,
    agentId: 'agent-forge',
    runId: `run-${randomUUID().slice(0, 6)}`,
    kind: 'loop',
    status: 'completed',
    cost: 0,
    turns: 1,
    tokens: 10,
    startedAt: NOW,
    completedAt: NOW + 100,
    model: 'anthropic/claude-3.5-sonnet',
    trigger: 'manual',
    ...overrides
  };
}

describe('Agent Performance KPIs', () => {
  it('computes zero KPIs for an agent with no real runs', async () => {
    const store = createMetricsStore({ workspacesRoot: newRoot('zero') });
    await store.load();

    const kpis = store.computeAgentKPIs('agent-nova');

    assert.strictEqual(kpis.agentId, 'agent-nova');
    assert.strictEqual(kpis.totalTasks, 0);
    assert.strictEqual(kpis.tasksCompleted, 0);
    assert.strictEqual(kpis.tasksFailed, 0);
    assert.strictEqual(kpis.tasksSkipped, 0);
    assert.strictEqual(kpis.totalCost, 0);
    assert.strictEqual(kpis.avgCostPerTask, 0);
    assert.strictEqual(kpis.successRate, 0);
    assert.strictEqual(kpis.failureRate, 0);
    assert.strictEqual(kpis.totalTurns, 0);
    assert.strictEqual(kpis.avgTurnsPerTask, 0);
    assert.strictEqual(kpis.lastRunAt, null);
  });

  it('aggregates completed/failed tasks, total cost, avg cost/task and success rate from real run data', async () => {
    const store = createMetricsStore({ workspacesRoot: newRoot('agg') });
    await store.load();

    await store.recordRun(makeRun({ status: 'completed', cost: 0.10, turns: 3, tokens: 100 }));
    await store.recordRun(makeRun({ status: 'completed', cost: 0.20, turns: 2, tokens: 80, kind: 'stage' }));
    await store.recordRun(makeRun({ status: 'failed', cost: 0.05, turns: 1, tokens: 40 }));

    const kpis = store.computeAgentKPIs('agent-forge');

    assert.strictEqual(kpis.totalTasks, 3);
    assert.strictEqual(kpis.tasksCompleted, 2);
    assert.strictEqual(kpis.tasksFailed, 1);
    assert.strictEqual(kpis.tasksSkipped, 0);
    assert.ok(Math.abs(kpis.totalCost - 0.35) < 1e-9); // real spend from receipts
    assert.ok(Math.abs(kpis.avgCostPerTask - (0.35 / 3)) < 1e-9); // cost per task attempted
    assert.ok(Math.abs(kpis.successRate - (2 / 3)) < 1e-9);
    assert.ok(Math.abs(kpis.failureRate - (1 / 3)) < 1e-9);
    assert.strictEqual(kpis.totalTurns, 6);
    assert.ok(Math.abs(kpis.avgTurnsPerTask - 2) < 1e-9);
    assert.strictEqual(kpis.lastRunAt, NOW + 100);
  });

  it('does not attribute one agent runs to another agent', async () => {
    const store = createMetricsStore({ workspacesRoot: newRoot('iso') });
    await store.load();

    await store.recordRun(makeRun({ agentId: 'agent-forge', status: 'completed', cost: 5.00 }));
    await store.recordRun(makeRun({ agentId: 'agent-pixel', status: 'completed', cost: 1.00 }));

    const forge = store.computeAgentKPIs('agent-forge');
    const pixel = store.computeAgentKPIs('agent-pixel');

    assert.strictEqual(forge.totalTasks, 1);
    assert.ok(Math.abs(forge.totalCost - 5.00) < 1e-9);
    assert.strictEqual(pixel.totalTasks, 1);
    assert.ok(Math.abs(pixel.totalCost - 1.00) < 1e-9);
  });

  it('system KPIs roll up across all agents', async () => {
    const store = createMetricsStore({ workspacesRoot: newRoot('sys') });
    await store.load();

    await store.recordRun(makeRun({ agentId: 'agent-forge', status: 'completed', cost: 0.10, turns: 3 }));
    await store.recordRun(makeRun({ agentId: 'agent-pixel', status: 'failed', cost: 0.20, turns: 2 }));
    await store.recordRun(makeRun({ agentId: 'agent-nova', status: 'completed', cost: 0.30, turns: 1 }));

    const sys = store.computeSystemKPIs();

    assert.strictEqual(sys.totalTasks, 3);
    assert.strictEqual(sys.tasksCompleted, 2);
    assert.strictEqual(sys.tasksFailed, 1);
    assert.ok(Math.abs(sys.totalCost - 0.60) < 1e-9);
    assert.ok(Math.abs(sys.successRate - (2 / 3)) < 1e-9);
    assert.ok(Math.abs(sys.failureRate - (1 / 3)) < 1e-9);
    assert.strictEqual(sys.agentCount, 3);
    assert.ok(Math.abs(sys.byAgent['agent-forge'].totalCost - 0.10) < 1e-9);
    assert.ok(Math.abs(sys.byAgent['agent-pixel'].totalCost - 0.20) < 1e-9);
    assert.ok(Math.abs(sys.byAgent['agent-nova'].totalCost - 0.30) < 1e-9);
  });

  it('persists run records to WORKSPACES so KPIs survive reload', async () => {
    const root = newRoot('persist');
    const store = createMetricsStore({ workspacesRoot: root });
    await store.load();
    await store.recordRun(makeRun({ status: 'completed', cost: 0.25, turns: 4 }));

    // Simulate restart: a new store instance reading the same persisted file
    const reloaded = createMetricsStore({ workspacesRoot: root });
    await reloaded.load();

    const kpis = reloaded.computeAgentKPIs('agent-forge');
    assert.strictEqual(kpis.totalTasks, 1);
    assert.strictEqual(kpis.tasksCompleted, 1);
    assert.ok(Math.abs(kpis.totalCost - 0.25) < 1e-9);
    assert.strictEqual(reloaded.listRuns().length, 1);
  });

  it('listRuns filters by agent, kind and status', async () => {
    const store = createMetricsStore({ workspacesRoot: newRoot('filter') });
    await store.load();

    await store.recordRun(makeRun({ agentId: 'agent-forge', kind: 'loop', status: 'completed' }));
    await store.recordRun(makeRun({ agentId: 'agent-pixel', kind: 'stage', status: 'failed' }));
    await store.recordRun(makeRun({ agentId: 'agent-forge', kind: 'stage', status: 'skipped' }));

    assert.strictEqual(store.listRuns({ agentId: 'agent-forge' }).length, 2);
    assert.strictEqual(store.listRuns({ kind: 'stage' }).length, 2);
    assert.strictEqual(store.listRuns({ status: 'failed' }).length, 1);
    assert.strictEqual(store.listRuns({ agentId: 'agent-pixel', status: 'failed' }).length, 1);
    // newest first
    const all = store.listRuns();
    assert.ok(all[0].completedAt >= all[all.length - 1].completedAt);
  });
});
