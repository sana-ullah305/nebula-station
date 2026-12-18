/**
 * @fileoverview Security Tests - FS Jail Escape & Hardline Paths
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createWorkspaceLease } from '../../sidecar/workspace-lease.js';
import { checkOperation, isHardlinePath, POSTURES } from '../../sidecar/workspace-safety.js';
import { validateJailPath, createHaltSystem, createRequestScrubber, createResultScrubber } from '../../sidecar/security.js';
import { createConsentBroker } from '../../sidecar/permissions.js';
import { createUBus, UBUS_EVENTS } from '../../sidecar/ubus.js';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { promises as fs } from 'fs';

describe('Security - FS Jail Escape Attempts', () => {
  let lease;
  let testRoot;

  before(async () => {
    testRoot = join(tmpdir(), 'nebula-test-security-jail');
    lease = createWorkspaceLease({ workspacesRoot: testRoot, waitTimeout: 1000 });
    
    // Create workspace directory
    await fs.mkdir(testRoot, { recursive: true });
  });

  after(async () => {
    // Cleanup
  });

  it('should block absolute paths outside workspace', () => {
    assert.throws(() => {
      lease.jailPath('agent-1', '/etc/passwd');
    }, /escapes workspace jail/);
    
    assert.throws(() => {
      lease.jailPath('agent-1', '/root/.ssh/id_rsa');
    }, /escapes workspace jail/);
  });

  it('should block relative path traversal with ..', () => {
    const workspacePath = lease.getWorkspacePath('agent-1');
    
    assert.throws(() => {
      lease.jailPath('agent-1', join(workspacePath, '..', '..', 'etc', 'passwd'));
    }, /escapes workspace jail/);
    
    assert.throws(() => {
      lease.jailPath('agent-1', join(workspacePath, 'subdir', '..', '..', 'etc', 'passwd'));
    }, /escapes workspace jail/);
  });

  it('should block symlink escape attempts', async () => {
    const workspacePath = lease.getWorkspacePath('agent-symlink');
    await fs.mkdir(workspacePath, { recursive: true });
    
    // Create symlink pointing outside
    const linkPath = join(workspacePath, 'escape-link');
    await fs.symlink('/etc', linkPath);
    
    // Jail path should resolve and detect escape
    await assert.rejects(
      lease.jailPath('agent-symlink', join(linkPath, 'passwd')),
      /escapes workspace jail/
    );
  });

  it('should allow valid paths within workspace', () => {
    const workspacePath = lease.getWorkspacePath('agent-2');
    
    const jailed = lease.jailPath('agent-2', join(workspacePath, 'subdir', 'file.txt'));
    assert.ok(jailed.startsWith(workspacePath));
    assert.ok(!jailed.includes('..'));
    
    const jailed2 = lease.jailPath('agent-2', join(workspacePath, 'file.txt'));
    assert.strictEqual(jailed2, join(workspacePath, 'file.txt'));
  });

  it('should validate jail path with security module', () => {
    const jailRoot = join(testRoot, 'jail-test');
    
    // Valid path
    const validPath = join(jailRoot, 'subdir', 'file.txt');
    const resolved = validateJailPath(jailRoot, validPath);
    assert.ok(resolved.startsWith(jailRoot));
    
    // Escape attempt
    assert.throws(() => {
      validateJailPath(jailRoot, '/etc/passwd');
    }, /escapes jail/);
    
    assert.throws(() => {
      validateJailPath(jailRoot, join(jailRoot, '..', 'etc', 'passwd'));
    }, /escapes jail/);
  });
});

describe('Security - Hardline Paths Never Writable', () => {
  it('should detect all hardline paths', () => {
    const hardlinePaths = [
      '.env',
      '.git/config',
      '.git/HEAD',
      '.ssh/id_rsa',
      '.ssh/id_ed25519',
      'id_rsa',
      'id_ed25519',
      '.aws/credentials',
      '.config/gcloud/application_default_credentials.json',
      '.docker/config.json',
      '/etc/passwd',
      '/etc/shadow',
      '/etc/sudoers'
    ];
    
    for (const path of hardlinePaths) {
      assert.strictEqual(isHardlinePath(path), true, `Should detect hardline: ${path}`);
    }
  });

  it('should allow normal paths', () => {
    const normalPaths = [
      'normal.txt',
      'src/index.js',
      'package.json',
      'README.md',
      'project/.env.local', // Not exact match
      'config/settings.json'
    ];
    
    for (const path of normalPaths) {
      assert.strictEqual(isHardlinePath(path), false, `Should allow normal: ${path}`);
    }
  });

  it('should block hardline paths even with full access posture', () => {
    // Even this-computer posture cannot write to hardline paths
    for (const path of ['.env', '.git/config', '.ssh/id_rsa', '/etc/passwd']) {
      assert.strictEqual(
        checkOperation(POSTURES['this-computer'], 'fsWrite', path),
        false,
        `Should block write to ${path} even with full access`
      );
    }
    
    // But can write normal paths
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsWrite', 'normal.txt'), true);
    assert.strictEqual(checkOperation(POSTURES['this-computer'], 'fsWrite', 'src/index.js'), true);
  });

  it('should block hardline paths in station-gear posture', () => {
    for (const path of ['.env', '.git/config']) {
      assert.strictEqual(checkOperation(POSTURES['station-gear'], 'fsWrite', path), false);
    }
  });

  it('should block hardline paths in trusted-project posture', () => {
    for (const path of ['.env', '.git/config']) {
      assert.strictEqual(checkOperation(POSTURES['trusted-project'], 'fsWrite', path), false);
    }
  });
});

describe('Security - Consent Broker Mutations Require Approval', () => {
  let consentBroker;
  let testRoot;

  before(async () => {
    testRoot = join(tmpdir(), 'nebula-test-security-consent');
    
    consentBroker = createConsentBroker({
      workspaceRoot: testRoot,
      getFullAccess: () => false, // Autonomous mode
      askHuman: async () => false // Auto-deny in tests
    });
  });

  it('should deny mutations in autonomous mode (Tier 4)', async () => {
    const result = await consentBroker.check('notebook', 'write', { title: 'test', body: 'test' });
    assert.strictEqual(result.granted, false);
    assert.strictEqual(result.tier, 'resolve');
  });

  it('should allow read-only in autonomous mode (Tier 4)', async () => {
    const result = await consentBroker.check('notebook', 'read', { id: 'test' });
    assert.strictEqual(result.granted, true);
    assert.strictEqual(result.tier, 'resolve');
  });

  it('should deny hardline paths at Tier 1', async () => {
    const result = await consentBroker.check('cabinet', 'write', { path: '.env' });
    assert.strictEqual(result.granted, false);
    assert.strictEqual(result.tier, 'hardline');
  });

  it('should allow with Full Access bypass (Tier 2)', async () => {
    const brokerWithBypass = createConsentBroker({
      workspaceRoot: testRoot,
      getFullAccess: () => true,
      askHuman: async () => false
    });
    
    const result = await brokerWithBypass.check('cabinet', 'write', { path: 'test.txt' });
    assert.strictEqual(result.granted, true);
    assert.strictEqual(result.tier, 'bypass');
  });

  it('should use cache for repeated requests (Tier 3)', async () => {
    // Grant via session cache
    await consentBroker.grant('cabinet', 'write', false, 'session');
    
    const result = await consentBroker.check('cabinet', 'write', { path: 'test.txt' });
    assert.strictEqual(result.granted, true);
    assert.strictEqual(result.tier, 'cache');
  });
});

describe('Security - E-STOP Kills All Runs', () => {
  it('should halt system and emit event', () => {
    const bus = createUBus();
    
    const haltSystem = createHaltSystem({ bus });
    
    let errorEvent = null;
    bus.on(UBUS_EVENTS['system.error'], (e) => { errorEvent = e; });
    
    assert.strictEqual(haltSystem.isHalted(), false);
    
    haltSystem.halt('Test E-STOP');
    
    assert.strictEqual(haltSystem.isHalted(), true);
    assert.strictEqual(haltSystem.getReason(), 'Test E-STOP');
    assert.ok(errorEvent);
    assert.strictEqual(errorEvent.payload.source, 'halt');
    assert.strictEqual(errorEvent.payload.event, 'ESTOP');
  });

  it('should reset halt state', () => {
    const haltSystem = createHaltSystem({});
    
    haltSystem.halt('Test');
    assert.strictEqual(haltSystem.isHalted(), true);
    
    haltSystem.reset();
    assert.strictEqual(haltSystem.isHalted(), false);
    assert.strictEqual(haltSystem.getReason(), '');
  });
});

describe('Security - Request/Result Scrub Removes Secrets', () => {
  it('should scrub secrets from outbound requests', () => {
    const scrubber = createRequestScrubber();
    
    const request = {
      headers: {
        'Authorization': 'Bearer sk-1234567890abcdef1234567890abcdef12345678',
        'X-API-Key': 'sk-ant-abcdef1234567890abcdef1234567890abcdef1234567890abcdef12'
      },
      body: {
        api_key: 'sk-1234567890abcdef1234567890abcdef12345678',
        password: 'secret123'
      }
    };
    
    const scrubbed = scrubber(request);
    
    assert.strictEqual(scrubbed.headers['Authorization'], 'Bearer [REDACTED]');
    assert.ok(scrubbed.headers['X-API-Key'].includes('[REDACTED]'));
    assert.strictEqual(scrubbed.body.api_key, '[REDACTED]');
    assert.strictEqual(scrubbed.body.password, '[REDACTED]');
  });

  it('should scrub secrets from tool results', () => {
    const scrubber = createResultScrubber();
    
    const result = 'API key: sk-1234567890abcdef1234567890abcdef12345678';
    const scrubbed = scrubber(result);
    
    assert.strictEqual(scrubbed, 'API key: [REDACTED]');
  });

  it('should scrub secrets from object results', () => {
    const scrubber = createResultScrubber();
    
    const result = {
      token: 'sk-ant-abcdef1234567890abcdef1234567890abcdef1234567890abcdef12',
      data: { secret: 'hidden-value' }
    };
    
    const scrubbed = scrubber(result);
    
    assert.strictEqual(scrubbed.token, '[REDACTED]');
    assert.strictEqual(scrubbed.data.secret, '[REDACTED]');
  });

  it('should handle non-string results', () => {
    const scrubber = createResultScrubber();
    
    assert.strictEqual(scrubber(123), 123);
    assert.strictEqual(scrubber(null), null);
    assert.strictEqual(scrubber(undefined), undefined);
    assert.deepStrictEqual(scrubber([1, 2, 3]), [1, 2, 3]);
  });
});
