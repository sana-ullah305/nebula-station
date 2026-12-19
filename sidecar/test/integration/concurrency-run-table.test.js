/**
 * @fileoverview Concurrency Gate + Run Table Integration Tests
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { createConcurrencyGate, createRunTable } from '../../concurrency.js';
import { createUBus } from '../../ubus.js';
import { UBUS_EVENTS } from '../../ubus.js';

describe('Concurrency Gate + Run Table Integration', () => {
  let gate;
  let runTable;
  let bus;

  before(() => {
    bus = createUBus();
    gate = createConcurrencyGate({ globalMax: 5, perAgentMax: 2, bus });
    runTable = createRunTable(bus);
  });

  afterEach(async () => {
    // Clean up all runs
    const runs = runTable.list();
    for (const run of runs) {
      runTable.unregister(run.runId);
    }
    
    // Release any held concurrency slots
    const usage = gate.getUsage();
    for (const [agentId, count] of Object.entries(usage.perAgent)) {
      for (let i = 0; i < count; i++) {
        try { gate.release(agentId); } catch {}
      }
    }
  });

  it('should acquire and release concurrency slots', async () => {
    const { release } = await gate.acquire('agent-1');
    assert.strictEqual(typeof release, 'function');
    
    const usage = gate.getUsage();
    assert.strictEqual(usage.global, 1);
    assert.strictEqual(usage.perAgent['agent-1'], 1);
    
    release();
    
    const usageAfter = gate.getUsage();
    assert.strictEqual(usageAfter.global, 0);
    assert.strictEqual(usageAfter.perAgent['agent-1'], 0);
  });

  it('should enforce per-agent limit', async () => {
    const { release } = await gate.acquire('agent-2');
    const { release: release2 } = await gate.acquire('agent-2');

    assert.strictEqual(gate.canAcquire('agent-2'), false);
    assert.strictEqual(gate.canAcquire('agent-3'), true);

    release();
    release2();
  });

  it('should enforce global limit', async () => {
    const releases = [];
    for (let i = 0; i < 5; i++) {
      const { release } = await gate.acquire(`agent-global-${i}`);
      releases.push(release);
    }
    
    assert.strictEqual(gate.canAcquire('agent-global-new'), false);
    
    for (const r of releases) r();
  });

  it('should queue waiters and release in order', async () => {
    const { release: r1 } = await gate.acquire('agent-wait-1');
    const { release: r2 } = await gate.acquire('agent-wait-2');
    const { release: r3 } = await gate.acquire('agent-wait-3');
    const { release: r4 } = await gate.acquire('agent-wait-4');
    const { release: r5 } = await gate.acquire('agent-wait-5');
    
    // Global max is 5, so next should wait
    const waitPromise = gate.acquire('agent-wait-6');
    
    // Release first
    r1();
    
    // Waiter should now acquire
    const { release: r6 } = await waitPromise;
    assert.ok(r6);
    
    r2();
    r3();
    r4();
    r5();
    r6();
  });

  it('should emit concurrency events on bus', async () => {
    let acquiredEvents = 0;
    let releasedEvents = 0;
    
    bus.on(UBUS_EVENTS['concurrency.acquired'], () => acquiredEvents++);
    bus.on(UBUS_EVENTS['concurrency.released'], () => releasedEvents++);
    
    const { release } = await gate.acquire('agent-event-test');
    assert.strictEqual(acquiredEvents, 1);
    
    release();
    assert.strictEqual(releasedEvents, 1);
  });

  it('should register and track runs', () => {
    const controller = new AbortController();
    runTable.register('run-1', 'agent-1', controller, { model: 'gpt-4o' });
    
    const run = runTable.get('run-1');
    assert.ok(run);
    assert.strictEqual(run.agentId, 'agent-1');
    assert.strictEqual(run.metadata.model, 'gpt-4o');
    assert.ok(run.startedAt);
  });

  it('should stop runs via abort controller', () => {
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

  it('should emit run events on bus', () => {
    let startEvents = 0;
    let endEvents = 0;
    
    bus.on(UBUS_EVENTS['agent.run.start'], () => startEvents++);
    bus.on(UBUS_EVENTS['agent.run.end'], () => endEvents++);
    
    const controller = new AbortController();
    runTable.register('run-7', 'agent-1', controller);
    assert.strictEqual(startEvents, 1);
    
    runTable.unregister('run-7');
    assert.strictEqual(endEvents, 1);
  });

  it('should integrate concurrency gate with run table for agent runs', async () => {
    // Simulate starting an agent run: acquire concurrency + register run
    const { release } = await gate.acquire('agent-integration');
    const controller = new AbortController();
    runTable.register('run-integration', 'agent-integration', controller);
    
    const usage = gate.getUsage();
    assert.strictEqual(usage.perAgent['agent-integration'], 1);
    
    const run = runTable.get('run-integration');
    assert.ok(run);
    
    // Simulate run completion
    runTable.unregister('run-integration');
    release();
    
    const usageAfter = gate.getUsage();
    assert.strictEqual(usageAfter.perAgent['agent-integration'], 0);
  });

  it('should handle concurrent agents with different limits', async () => {
    // Agent A: 2 slots
    await gate.acquire('agent-a');
    await gate.acquire('agent-a');
    assert.strictEqual(gate.canAcquire('agent-a'), false);
    
    // Agent B: 2 slots (separate limit)
    await gate.acquire('agent-b');
    await gate.acquire('agent-b');
    assert.strictEqual(gate.canAcquire('agent-b'), false);
    
    // 4 slots used so far (2 per agent). Acquire one more to reach global max 5
    await gate.acquire('agent-c');
    assert.strictEqual(gate.canAcquire('agent-c'), false);
    assert.strictEqual(gate.canAcquire('agent-d'), false);
  });
});
