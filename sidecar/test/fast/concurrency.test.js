/**
 * @fileoverview Concurrency Gate tests
 * @license MIT
 */

import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { createConcurrencyGate, createRunTable } from '../../concurrency.js';

describe('Concurrency Gate', () => {
  let gate;
  
  beforeEach(() => {
    gate = createConcurrencyGate({ globalMax: 3, perAgentMax: 1 });
  });
  
  afterEach(() => {
    // Ensure all released by getting usage and releasing any held
    const usage = gate.getUsage();
    for (const [agentId, count] of Object.entries(usage.perAgent)) {
      for (let i = 0; i < count; i++) {
        try { gate.release(agentId); } catch {}
      }
    }
  });

  it('should allow acquisition under limits', async () => {
    const { release } = await gate.acquire('agent-1');
    assert.strictEqual(typeof release, 'function');
    
    const usage = gate.getUsage();
    assert.strictEqual(usage.global, 1);
    assert.strictEqual(usage.perAgent['agent-1'], 1);
    
    release();
  });
  
  it('should enforce per-agent limit', async () => {
    const { release } = await gate.acquire('agent-2');
    
    assert.strictEqual(gate.canAcquire('agent-2'), false);
    assert.strictEqual(gate.canAcquire('agent-3'), true);
    
    release();
  });
  
  it('should enforce global limit', async () => {
    const releases = [];
    for (let i = 0; i < 3; i++) {
      const { release } = await gate.acquire(`agent-global-${i}`);
      releases.push(release);
    }
    
    assert.strictEqual(gate.canAcquire('agent-global-new'), false);
    
    for (const r of releases) r();
  });
  
  it('should release and allow next waiter', async () => {
    const { release: r1 } = await gate.acquire('agent-wait-1');
    const { release: r2 } = await gate.acquire('agent-wait-2');
    const { release: r3 } = await gate.acquire('agent-wait-3');
    
    assert.strictEqual(gate.canAcquire('agent-wait-4'), false);
    
    r1();
    assert.strictEqual(gate.canAcquire('agent-wait-4'), true);
    
    r2();
    r3();
  });
  
  it('should track usage correctly', async () => {
    const { release } = await gate.acquire('agent-usage');
    const usage = gate.getUsage();
    
    assert.ok(usage.perAgent['agent-usage'] >= 1);
    assert.strictEqual(usage.perAgentMax, 1);
    assert.strictEqual(usage.globalMax, 3);
    
    release();
  });
});

describe('Run Table', () => {
  let runTable;
  
  beforeEach(() => {
    runTable = createRunTable();
  });
  
  afterEach(() => {
    // Clean up all runs
    const runs = runTable.list();
    for (const run of runs) {
      runTable.unregister(run.runId);
    }
  });

  it('should register and track runs', () => {
    const controller = new AbortController();
    runTable.register('run-1', 'agent-1', controller, { model: 'gpt-4o' });
    
    const run = runTable.get('run-1');
    assert.ok(run);
    assert.strictEqual(run.agentId, 'agent-1');
    assert.strictEqual(run.metadata.model, 'gpt-4o');
  });
  
  it('should stop runs', () => {
    const controller = new AbortController();
    runTable.register('run-2', 'agent-1', controller);
    
    assert.strictEqual(controller.signal.aborted, false);
    runTable.stop('run-2');
    assert.strictEqual(controller.signal.aborted, true);
  });
  
  it('should list runs per agent', () => {
    const controller1 = new AbortController();
    const controller2 = new AbortController();
    const controller3 = new AbortController();
    
    runTable.register('run-3', 'agent-2', controller1);
    runTable.register('run-4', 'agent-2', controller2);
    runTable.register('run-5', 'agent-3', controller3);
    
    const agent2Runs = runTable.listForAgent('agent-2');
    assert.strictEqual(agent2Runs.length, 2);
    
    const allRuns = runTable.list();
    assert.strictEqual(allRuns.length, 3);
  });
  
  it('should unregister on end', () => {
    const controller = new AbortController();
    runTable.register('run-6', 'agent-1', controller);
    
    runTable.unregister('run-6');
    assert.strictEqual(runTable.get('run-6'), null);
  });
});