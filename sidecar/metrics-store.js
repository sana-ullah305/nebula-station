/**
 * @fileoverview Agent Performance KPI Store — Persisted run records + KPI rollups
 *
 * Every metric is derived from real run/cost data: agent loop runs
 * (runAgentLoop), workflow stages (workflow engine), and usage receipts
 * (logUsageReceipt / getCostSummary in providers/usage-receipts.js). Cost is
 * captured per run from the runAgentLoop return value, which accumulates the
 * receipt costUsd for every model call in that run. Nothing here is simulated.
 *
 * Records are persisted to WORKSPACES/metrics-runs.json so KPIs survive
 * restarts even though the in-memory run tables (workflow engine, sidecar) do
 * not.
 * @license MIT
 */

import { atomicRead, atomicWrite, ensureDir } from './persistence.js';
import { join } from 'path';
import { randomUUID } from 'crypto';

/**
 * Run record written when an agent task finishes.
 * @typedef {object} MetricsRun
 * @property {string} id - run record id (uuid)
 * @property {string} agentId - agent the task was attributed to
 * @property {string} runId - originating loop/workflow run id
 * @property {'loop'|'stage'} kind - 'loop' for /api/run & dispatchRun,
 *                                   'stage' for a workflow engine stage
 * @property {'completed'|'failed'|'skipped'} status - task outcome
 * @property {number} cost - total USD cost for the run (from usage receipts)
 * @property {number} turns - loop turns taken
 * @property {number} tokens - total tokens consumed
 * @property {number} startedAt - epoch ms
 * @property {number} completedAt - epoch ms
 * @property {string} model - model used
 * @property {string} trigger - what triggered the run
 * @property {string} [factoryId] - factory for stage runs
 * @property {string} [workflowId] - workflow for stage runs
 * @property {string} [stageId] - stage for stage runs
 * @property {number} [recordedAt] - when the record was persisted
 */

/**
 * Create a metrics store backed by WORKSPACES/metrics-runs.json.
 * @param {object} options
 * @param {string} options.workspacesRoot - WORKSPACES directory path
 * @returns {object}
 */
export function createMetricsStore({ workspacesRoot } = {}) {
  if (!workspacesRoot) {
    throw new Error('workspacesRoot is required');
  }

  const path = join(workspacesRoot, 'metrics-runs.json');
  let runs = [];

  async function load() {
    try {
      const data = await atomicRead(path, { runs: [] });
      runs = Array.isArray(data.runs) ? data.runs : [];
    } catch {
      runs = [];
    }
  }

  async function save() {
    await ensureDir(workspacesRoot);
    await atomicWrite(path, { runs });
  }

  /**
   * Persist a finished task run. Callers supply real run/cost data observed
   * from runAgentLoop (which itself totals logUsageReceipt costs).
   * @param {object} run
   * @returns {Promise<MetricsRun>}
   */
  async function recordRun(run) {
    const record = {
      id: run.id || randomUUID(),
      recordedAt: Date.now(),
      ...run
    };
    runs.push(record);
    await save();
    return record;
  }

  /**
   * List run records, optionally filtered.
   * @param {object} [filter] - { agentId?, kind?, status? }
   * @returns {MetricsRun[]} newest first
   */
  function listRuns(filter = {}) {
    let result = runs;
    if (filter.agentId) result = result.filter((r) => r.agentId === filter.agentId);
    if (filter.kind) result = result.filter((r) => r.kind === filter.kind);
    if (filter.status) result = result.filter((r) => r.status === filter.status);
    return [...result].sort((a, b) => (b.completedAt || b.startedAt || 0) - (a.completedAt || a.startedAt || 0));
  }

  /**
   * Aggregate KPIs for a single agent from its real run records.
   * @param {string} agentId
   * @returns {object}
   */
  function computeAgentKPIs(agentId) {
    const agentRuns = runs.filter((r) => r.agentId === agentId);
    const totalTasks = agentRuns.length;
    const completed = agentRuns.filter((r) => r.status === 'completed');
    const failed = agentRuns.filter((r) => r.status === 'failed');
    const skipped = agentRuns.filter((r) => r.status === 'skipped');

    // Total real spend across every task attempted (failed runs still consume
    // tokens and cost — they count toward total cost).
    const totalCost = agentRuns.reduce((sum, r) => sum + (r.cost || 0), 0);
    const totalTurns = agentRuns.reduce((sum, r) => sum + (r.turns || 0), 0);

    // cost/task = total real spend divided by tasks attempted (all runs count
    // toward cost; completed tasks drive the success rate).
    const avgCostPerTask = totalTasks ? totalCost / totalTasks : 0;
    const successRate = totalTasks ? completed.length / totalTasks : 0;
    const failureRate = totalTasks ? failed.length / totalTasks : 0;
    const avgTurnsPerTask = totalTasks ? totalTurns / totalTasks : 0;

    const timestamps = agentRuns
      .map((r) => r.completedAt || r.startedAt || 0)
      .filter((t) => t > 0);
    const lastRunAt = timestamps.length ? Math.max(...timestamps) : null;

    return {
      agentId,
      totalTasks,
      tasksCompleted: completed.length,
      tasksFailed: failed.length,
      tasksSkipped: skipped.length,
      totalCost,
      avgCostPerTask,
      successRate,
      failureRate,
      totalTurns,
      avgTurnsPerTask,
      lastRunAt
    };
  }

  /**
   * System-wide KPI rollup across every agent's real run records.
   * @returns {object}
   */
  function computeSystemKPIs() {
    const totalTasks = runs.length;
    const completed = runs.filter((r) => r.status === 'completed').length;
    const failed = runs.filter((r) => r.status === 'failed').length;
    const skipped = runs.filter((r) => r.status === 'skipped').length;
    const totalCost = runs.reduce((sum, r) => sum + (r.cost || 0), 0);

    /** @type {object<string, {totalTasks:number,totalCost:number,completed:number}>} */
    const byAgent = {};
    for (const run of runs) {
      if (!run.agentId) continue;
      if (!byAgent[run.agentId]) {
        byAgent[run.agentId] = { totalTasks: 0, totalCost: 0, completed: 0 };
      }
      byAgent[run.agentId].totalTasks += 1;
      byAgent[run.agentId].totalCost += run.cost || 0;
      if (run.status === 'completed') byAgent[run.agentId].completed += 1;
    }

    return {
      totalTasks,
      tasksCompleted: completed,
      tasksFailed: failed,
      tasksSkipped: skipped,
      totalCost,
      avgCostPerTask: totalTasks ? totalCost / totalTasks : 0,
      successRate: totalTasks ? completed / totalTasks : 0,
      failureRate: totalTasks ? failed / totalTasks : 0,
      byAgent,
      agentCount: Object.keys(byAgent).length
    };
  }

  return { load, save, recordRun, listRuns, computeAgentKPIs, computeSystemKPIs };
}

export default { createMetricsStore };
