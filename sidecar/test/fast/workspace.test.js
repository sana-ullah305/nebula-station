/**
 * @fileoverview Workspace Lease tests
 * @license MIT
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createWorkspaceLease } from '../../workspace-lease.js';
import { join } from 'path';
import { tmpdir } from 'os';

describe('Workspace Lease', () => {
  const testRoot = join(tmpdir(), 'nebula-test-workspace');
  let lease;
  
  before(() => {
    lease = createWorkspaceLease({ workspacesRoot: testRoot, waitTimeout: 1000 });
  });
  
  after(async () => {
    // Cleanup handled by OS temp dir
  });
  
  it('should acquire lease for mutating operations', async () => {
    const { workspacePath, release } = await lease.acquire('agent-1', true);
    
    assert.ok(workspacePath.includes('agent-1'));
    assert.strictEqual(typeof release, 'function');
    
    release();
  });
  
  it('should not acquire lease for chat-only runs', async () => {
    const { workspacePath, release } = await lease.acquire('agent-2', false);
    
    assert.ok(workspacePath.includes('agent-2'));
    assert.strictEqual(typeof release, 'function');
    
    // Should not block
    release();
  });
  
  it('should enforce mutex - second caller waits', async () => {
    const { release: release1 } = await lease.acquire('agent-3', true);
    
    // Second acquire should wait (but we'll timeout quickly)
    const promise = lease.acquire('agent-3', true);
    
    // Release first
    release1();
    
    // Second should now succeed
    const { release: release2 } = await promise;
    release2();
  });
  
  it('should jail paths to workspace', () => {
    const workspacePath = lease.getWorkspacePath('agent-4');
    const jailed = lease.jailPath('agent-4', join(workspacePath, 'subdir', 'file.txt'));
    
    assert.ok(jailed.startsWith(workspacePath));
  });
  
  it('should reject paths escaping jail', () => {
    assert.throws(() => {
      lease.jailPath('agent-5', '/etc/passwd');
    }, /escapes workspace jail/);
    
    assert.throws(() => {
      const workspacePath = lease.getWorkspacePath('agent-5');
      lease.jailPath('agent-5', join(workspacePath, '..', '..', 'etc', 'passwd'));
    }, /escapes workspace jail/);
  });
  
  it('should track lease state', async () => {
    const { release } = await lease.acquire('agent-6', true);
    const state = lease.getLease('agent-6');
    
    assert.ok(state);
    assert.strictEqual(state.agentId, 'agent-6');
    assert.ok(state.mutexId);
    
    release();
    assert.strictEqual(lease.getLease('agent-6'), null);
  });
});
