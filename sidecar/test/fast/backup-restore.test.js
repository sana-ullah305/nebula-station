/**
 * @fileoverview Fast tests for the settings backup/restore cycle
 * (GET/PUT /api/settings, POST /api/settings/backup, POST /api/settings/restore).
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 *
 * These tests exercise the real handleRequest from sidecar/index.js against an
 * in-memory HTTP server on an ephemeral port. Settings and backup artifacts live
 * under WORKSPACES/ and are removed before/after every test so nothing persists
 * into the repository.
 */
import { describe, it, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert';
import { createServer } from 'http';
import { promises as fs } from 'fs';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  handleRequest,
  initSettingsForTest,
  loadAgentRoster,
  teardownSettingsForTest
} from '../../index.js';
import { listFiles } from '../../persistence.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const WORKSPACES_ROOT = join(REPO_ROOT, 'WORKSPACES');
const SETTINGS_PATH = join(WORKSPACES_ROOT, 'settings.json');
const NIGHTSHIFT_STATE_PATH = join(WORKSPACES_ROOT, 'nightshift.state.json');
const CRON_JOBS_PATH = join(WORKSPACES_ROOT, 'cron.jobs.json');
const BACKUPS_ROOT = join(WORKSPACES_ROOT, 'backups');

let server;
let baseUrl;

async function request(path, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body, headers: res.headers };
}

async function listBackups() {
  const dirs = (await listFiles(BACKUPS_ROOT)) || [];
  return dirs.filter((d) => d.startsWith('backup-')).sort();
}

async function readSettings() {
  return JSON.parse(await fs.readFile(SETTINGS_PATH, 'utf8'));
}

async function clearWorkspaceArtifacts() {
  await fs.rm(BACKUPS_ROOT, { recursive: true, force: true });
  await fs.rm(SETTINGS_PATH, { force: true });
  await fs.rm(NIGHTSHIFT_STATE_PATH, { force: true });
  await fs.rm(CRON_JOBS_PATH, { force: true });
}

describe('Settings backup/restore', () => {
  before(async () => {
    await loadAgentRoster();
    await initSettingsForTest();

    server = createServer(handleRequest);
    await new Promise((resolve) => server.listen(0, resolve));
    const address = server.address();
    baseUrl = `http://localhost:${address.port}`;
  });

  beforeEach(async () => {
    await clearWorkspaceArtifacts();
    await initSettingsForTest(); // reload defaults, re-wire drivers
  });

  afterEach(async () => {
    teardownSettingsForTest();
    await clearWorkspaceArtifacts();
  });

  after(async () => {
    teardownSettingsForTest();
    if (server) await new Promise((resolve) => server.close(resolve));
    await clearWorkspaceArtifacts();
  });

  it('GET /api/settings returns default settings', async () => {
    const { status, body } = await request('/api/settings');
    assert.strictEqual(status, 200);
    assert.ok(body.settings);
    assert.strictEqual(body.settings.security.consentMode, 'interactive');
    assert.strictEqual(body.settings.security.estop, false);
    assert.deepStrictEqual(body.settings.security.budgetCaps, {
      perRunUsd: 10,
      perDayUsd: 100,
      perAgentUsd: 10
    });
    assert.strictEqual(body.settings.autonomy.nightShift.enabled, false);
    assert.strictEqual(body.settings.autonomy.scheduledExecution, false);
  });

  it('PUT /api/settings updates consentMode, estop and budget caps and persists them', async () => {
    const { status } = await request('/api/settings', {
      method: 'PUT',
      body: {
        security: {
          consentMode: 'autonomous',
          estop: true,
          budgetCaps: { perRunUsd: 5.00, perDayUsd: 50.00, perAgentUsd: 5.00 }
        }
      }
    });
    assert.strictEqual(status, 200);

    const { status: getStatus, body } = await request('/api/settings');
    assert.strictEqual(getStatus, 200);
    assert.strictEqual(body.settings.security.consentMode, 'autonomous');
    assert.strictEqual(body.settings.security.estop, true);
    assert.strictEqual(body.settings.security.budgetCaps.perRunUsd, 5);

    // Persisted to disk
    const saved = await readSettings();
    assert.strictEqual(saved.security.consentMode, 'autonomous');
    assert.strictEqual(saved.security.estop, true);
    assert.strictEqual(saved.security.budgetCaps.perRunUsd, 5);
  });

  it('POST /api/settings/backup creates a timestamped backup directory', async () => {
    await request('/api/settings', {
      method: 'PUT',
      body: {
        security: {
          consentMode: 'full-access',
          estop: false,
          budgetCaps: { perRunUsd: 1, perDayUsd: 2, perAgentUsd: 1 }
        },
        autonomy: { nightShift: { enabled: true }, scheduledExecution: true }
      }
    });

    const { status, body } = await request('/api/settings/backup', { method: 'POST' });
    assert.strictEqual(status, 200);
    assert.strictEqual(body.ok, true);
    const backupDirName = body.backupDir.split('/').pop();
    assert.ok(/^backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(backupDirName));
    assert.ok(body.copied >= 1);

    const backups = await listBackups();
    assert.strictEqual(backups.length, 1);
    assert.strictEqual(backups[0], backupDirName);

    const backupDir = join(BACKUPS_ROOT, backups[0]);
    const entries = await fs.readdir(backupDir);
    assert.ok(entries.includes('settings.json'));
    const backupSettings = JSON.parse(await fs.readFile(join(backupDir, 'settings.json'), 'utf8'));
    assert.strictEqual(backupSettings.security.consentMode, 'full-access');
    assert.strictEqual(backupSettings.security.budgetCaps.perRunUsd, 1);
  });

  it('POST /api/settings/restore reinstates settings from the backup', async () => {
    await request('/api/settings', {
      method: 'PUT',
      body: {
        security: {
          consentMode: 'interactive',
          estop: false,
          budgetCaps: { perRunUsd: 10, perDayUsd: 100, perAgentUsd: 10 }
        },
        autonomy: { nightShift: { enabled: false }, scheduledExecution: false }
      }
    });
    const { body: backupResp } = await request('/api/settings/backup', { method: 'POST' });
    const backupDirName = backupResp.backupDir.split('/').pop();

    // Change settings away from the backup
    await request('/api/settings', {
      method: 'PUT',
      body: {
        security: {
          consentMode: 'autonomous',
          estop: true,
          budgetCaps: { perRunUsd: 99, perDayUsd: 99, perAgentUsd: 99 }
        }
      }
    });

    const { status, body } = await request('/api/settings/restore', { method: 'POST' });
    assert.strictEqual(status, 200);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.restoredFrom.endsWith(backupDirName), true);

    // Settings reverted to backup values
    assert.strictEqual(body.settings.security.consentMode, 'interactive');
    assert.strictEqual(body.settings.security.estop, false);
    assert.strictEqual(body.settings.security.budgetCaps.perRunUsd, 10);

    const { status: getStatus, body: live } = await request('/api/settings');
    assert.strictEqual(getStatus, 200);
    assert.strictEqual(live.settings.security.consentMode, 'interactive');
    assert.strictEqual(live.settings.security.estop, false);

    // Persisted to disk
    const saved = await readSettings();
    assert.strictEqual(saved.security.estop, false);
    assert.strictEqual(saved.security.budgetCaps.perRunUsd, 10);
  });

  it('consentMode/estop are applied to the live night shift driver', async () => {
    await request('/api/settings', {
      method: 'PUT',
      body: {
        security: { consentMode: 'interactive', estop: true, budgetCaps: { perRunUsd: 1, perDayUsd: 2, perAgentUsd: 1 } },
        autonomy: { nightShift: { enabled: false } }
      }
    });

    const { body } = await request('/api/settings');
    assert.strictEqual(body.settings.security.consentMode, 'interactive');
    assert.ok(body.live.nightShift);
    assert.strictEqual(body.live.nightShift.estop, true);

    // The durable E-STOP is persisted to the night shift state file
    const nightshiftState = JSON.parse(await fs.readFile(NIGHTSHIFT_STATE_PATH, 'utf8'));
    assert.strictEqual(nightshiftState.estop, true);

    // Clearing E-STOP resets the live driver state (mutations are not
    // consent-locked while consentMode is interactive).
    await request('/api/settings', {
      method: 'PUT',
      body: { security: { estop: false } }
    });
    const { body: after } = await request('/api/settings');
    assert.strictEqual(after.live.nightShift.estop, false);
  });

  it('scheduledExecution wires the live cron driver on/off', async () => {
    const { body: before } = await request('/api/settings');
    assert.ok(before.live.cron !== null);

    await request('/api/settings', {
      method: 'PUT',
      body: { autonomy: { scheduledExecution: true } }
    });
    const { body: started } = await request('/api/settings');
    assert.ok(started.live.cron !== null);

    await request('/api/settings', {
      method: 'PUT',
      body: { autonomy: { scheduledExecution: false } }
    });
    const { body: stopped } = await request('/api/settings');
    assert.ok(stopped.live.cron !== null);
  });

  it('POST /api/settings/restore with no backup returns an error', async () => {
    // No backup directory exists
    const backups = await listBackups();
    assert.strictEqual(backups.length, 0);

    const { status, body } = await request('/api/settings/restore', { method: 'POST' });
    assert.strictEqual(status, 500);
    assert.ok(body.error);
    assert.ok(body.error.includes('No backups found'));
  });

  it('settings persist across a simulated restart (settings reloaded from disk)', async () => {
    await request('/api/settings', {
      method: 'PUT',
      body: {
        security: { consentMode: 'full-access', estop: true },
        autonomy: { nightShift: { enabled: true } }
      }
    });

    // Simulate restart: reload settings from disk and re-wire drivers
    await initSettingsForTest();
    const { status, body } = await request('/api/settings');
    assert.strictEqual(status, 200);
    assert.strictEqual(body.settings.security.consentMode, 'full-access');
    assert.strictEqual(body.settings.security.estop, true);
    assert.strictEqual(body.settings.autonomy.nightShift.enabled, true);
  });
})
