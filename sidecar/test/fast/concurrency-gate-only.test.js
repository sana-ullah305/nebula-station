import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { createConcurrencyGate } from '../../concurrency.js';

describe('Concurrency Gate', () => {
  let gate;
  
  before(() => {
    gate = createConcurrencyGate({ globalMax: 3, perAgentMax: 1 });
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
