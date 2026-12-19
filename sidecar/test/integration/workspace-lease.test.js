/**
 * @fileoverview Workspace Lease + FS Jail Integration Tests
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createWorkspaceLease } from '../../workspace-lease.js';
import { checkOperation, isHardlinePath, POSTURES, POSTURE_CAPS, validateTransition } from '../../workspace-safety.js';
import { tmpdir } from 'os';
import { join, resolve, relative } from 'path';

describe('Workspace Lease + FS Jail Integration', () => {
  let lease;
  let testRoot;

  before(async () => {
    testRoot = join(tmpdir(), 'nebula-test-workspace-integration');
    lease = createWorkspaceLease({ workspacesRoot: testRoot, waitTimeout: 1000 });
  });

  after(async () => {
    // Cleanup: remove all test workspaces and symlinks
    try {
      const fs = await import('fs/promises');
      await fs.rm(testRoot, { recursive: true, force: true });
    } catch {}
  });

  it('should acquire exclusive lease for mutating operations', async () => {
    const { workspacePath, release } = await lease.acquire('agent-1', true);
    
    assert.ok(workspacePath.includes('agent-1'));
    assert.strictEqual(typeof release, 'function');
    
    // Verify workspace directory exists
    const fs = await import('fs/promises');
    const exists = await fs.access(workspacePath).then(() => true).catch(() => false);
    assert.strictEqual(exists, true);
    
    release();
  });

  it('should acquire non-exclusive lease for chat-only runs', async () => {
    const { workspacePath, release } = await lease.acquire('agent-2', false);
    
    assert.ok(workspacePath.includes('agent-2'));
    release();
  });

  it('should enforce mutex - second caller waits for release', async () => {
    const { release: release1 } = await lease.acquire('agent-3', true);
    
    // Second acquire should wait
    const promise = lease.acquire('agent-3', true);
    
    // Give it a moment to start waiting
    await new Promise(r => setTimeout(r, 50));
    
    // Release first
    release1();
    
    // Second should now succeed
    const { release: release2 } = await promise;
    release2();
  });

  it('should jail paths to workspace root', () => {
    const workspacePath = lease.getWorkspacePath('agent-4');
    const jailed = lease.jailPath('agent-4', join(workspacePath, 'subdir', 'file.txt'));
    
    assert.ok(jailed.startsWith(workspacePath));
    assert.ok(!jailed.includes('..'));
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

  it('should reject symlink escape attempts', async () => {
    const fs = await import('fs/promises');
    const workspacePath = lease.getWorkspacePath('agent-6');
    
    // Create workspace directory
    await fs.mkdir(workspacePath, { recursive: true });
    
    // Create a symlink pointing outside
    const linkPath = join(workspacePath, 'escape');
    await fs.symlink('/etc', linkPath);
    
    // Jail path should resolve and detect escape
    await assert.rejects(
      lease.jailPath('agent-6', join(linkPath, 'passwd')),
      /escapes workspace jail/
    );
  });

  it('should track lease state correctly', async () => {
    const { release } = await lease.acquire('agent-7', true);
    const state = lease.getLease('agent-7');
    
    assert.ok(state);
    assert.strictEqual(state.agentId, 'agent-7');
    assert.ok(state.mutexId);
    assert.strictEqual(state.mutating, true);
    
    release();
    assert.strictEqual(lease.getLease('agent-7'), null);
  });

  it('should validate posture capabilities', () => {
    // station-gear: read only
    assert.strictEqual(checkOperation(POSTURES['station-gear'], 'fsRead'), true);
    assert.strictEqual(checkOperation(POSTURES['station-gear'], 'fsWrite'), false);
    assert.strictEqual(checkOperation(POSTURES['station-gear'], 'netAccess'), false);
    assert.strictEqual(checkOperation(POSTURES['station-gear'], 'shellExec'), false);
    
    // trusted-project: read + write
    assert.strictEqual(checkOperation(POSTURES['trusted-project'], 'fsRead'), true);
    assert.strictEqual(checkOperation(POSTURES['trusted-project'], 'fsWrite'), true);
    assert.strictEqual(checkOperation(POSTURES['trusted-project'], 'netAccess'), false);
    
    // this-computer: full access
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsRead'), true);
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsWrite'), true);
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'netAccess'), true);
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'shellExec'), true);
  });

  it('should block hardline paths even with full access posture', () => {
    // Even this-computer cannot write to hardline paths
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsWrite', '.env'), false);
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsWrite', '.git/config'), false);
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsWrite', '.ssh/id_rsa'), false);
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsWrite', '/etc/passwd'), false);
    
    // But can write normal paths
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsWrite', 'normal.txt'), true);
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsWrite', 'src/index.js'), true);
  });

  it('should detect hardline paths correctly', () => {
    assert.strictEqual(isHardlinePath('.env'), true);
    assert.strictEqual(isHardlinePath('.git/config'), true);
    assert.strictEqual(isHardlinePath('.ssh/id_rsa'), true);
    assert.strictEqual(isHardlinePath('id_ed25519'), true);
    assert.strictEqual(isHardlinePath('.aws/credentials'), true);
    assert.strictEqual(isHardlinePath('/etc/passwd'), true);
    assert.strictEqual(isHardlinePath('normal.txt'), false);
    assert.strictEqual(isHardlinePath('src/index.js'), false);
    assert.strictEqual(isHardlinePath('project/.env'), true);
    assert.strictEqual(isHardlinePath('.env.production'), true);
  });

  it('should validate posture transitions', () => {
    // Downgrades always allowed
    assert.strictEqual(validateTransition('this-computer', 'station-gear').allowed, true);
    assert.strictEqual(validateTransition('trusted-project', 'station-gear').allowed, true);
    
    // Upgrade to this-computer requires desk confirmation
    assert.strictEqual(validateTransition('station-gear', 'this-computer', {}).allowed, false);
    assert.strictEqual(validateTransition('station-gear', 'this-computer', { deskConfirmed: true }).allowed, true);
    
    // Upgrade to trusted-project requires git repo
    assert.strictEqual(validateTransition('station-gear', 'trusted-project', {}).allowed, false);
    assert.strictEqual(validateTransition('station-gear', 'trusted-project', { isGitRepo: true }).allowed, true);
  });
});
