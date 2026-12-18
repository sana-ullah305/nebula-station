/**
 * @fileoverview Fast tests for sidecar agent CRUD API endpoints
 * (GET/POST/GET/PUT/DELETE /api/agents).
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 *
 * These tests exercise the real handleRequest from sidecar/index.js against an
 * in-memory HTTP server on an ephemeral port. The persisted roster file
 * (WORKSPACES/agent.roster.json) is backed up before each test and restored
 * after each test so the five T010 core agents are never permanently modified.
 */
import { describe, it, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert';
import { createServer } from 'http';
import { readFileSync } from 'fs';
import { writeFile } from 'fs/promises';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { handleRequest, loadAgentRoster } from '../../index.js';
import { bus } from '../../index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const ROSTER_PATH = join(REPO_ROOT, 'WORKSPACES', 'agent.roster.json');

let server;
let baseUrl;
let rosterBackup;

async function request(path, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body, headers: res.headers };
}

function readRoster() {
  return JSON.parse(readFileSync(ROSTER_PATH, 'utf8'));
}

describe('Agent CRUD API', () => {
  before(async () => {
    rosterBackup = readFileSync(ROSTER_PATH, 'utf8');

    server = createServer(handleRequest);
    await new Promise((resolve) => server.listen(0, resolve));
    const address = server.address();
    baseUrl = `http://localhost:${address.port}`;

    // Populate the module's in-memory roster from the persisted file.
    await loadAgentRoster();
  });

  beforeEach(async () => {
    // Start every test from the pristine T010 roster.
    await writeFile(ROSTER_PATH, rosterBackup, 'utf8');
    await loadAgentRoster();
  });

  afterEach(async () => {
    await writeFile(ROSTER_PATH, rosterBackup, 'utf8');
    await loadAgentRoster();
    bus.removeAllListeners();
  });

  after(async () => {
    await writeFile(ROSTER_PATH, rosterBackup, 'utf8');
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('GET /api/agents lists the five core roster agents', async () => {
    const { status, body } = await request('/api/agents');
    assert.strictEqual(status, 200);
    assert.ok(Array.isArray(body.agents));
    assert.strictEqual(body.agents.length, 6);
    const names = body.agents.map((a) => a.name);
    assert.ok(names.includes('ULTROD'));
    assert.ok(names.includes('NOVA'));
    assert.ok(names.includes('FORGE'));
    assert.ok(names.includes('PIXEL'));
    assert.ok(names.includes('CIPHER'));
  });

  it('GET /api/agents/:id inspects a single agent', async () => {
    const { status, body } = await request('/api/agents/agent-ultrod');
    assert.strictEqual(status, 200);
    assert.strictEqual(body.agent.id, 'agent-ultrod');
    assert.strictEqual(body.agent.name, 'ULTROD');
    assert.strictEqual(body.agent.specialty, 'chief');
    assert.strictEqual(body.agent.departmentId, 'command');
  });

  it('GET /api/agents/:id returns 404 for unknown agent', async () => {
    const { status } = await request('/api/agents/agent-does-not-exist');
    assert.strictEqual(status, 404);
  });

  it('POST /api/agents creates a new agent and persists it', async () => {
    let created = null;
    bus.on('agent.created', (e) => { created = e.payload.agent; });

    const { status, body } = await request('/api/agents', {
      method: 'POST',
      body: {
        name: 'TEST AGENT',
        specialty: 'engineer',
        departmentId: 'factory',
        model: { provider: 'openrouter', modelId: 'anthropic/claude-3.5-sonnet', tier: 'balanced', reasoningEffort: 'medium' },
        budget: { runCapUsd: 7, agentDailyCapUsd: 35, globalDailyCapUsd: 140 }
      }
    });
    assert.strictEqual(status, 201);
    assert.strictEqual(body.name, 'TEST AGENT');
    assert.ok(body.id);
    assert.strictEqual(body.specialty, 'engineer');
    assert.ok(created);
    assert.strictEqual(created.name, 'TEST AGENT');

    // Persisted and now listed
    const { status: listStatus, body: list } = await request('/api/agents');
    assert.strictEqual(listStatus, 200);
    assert.strictEqual(list.agents.length, 7);
    const saved = readRoster();
    assert.ok(saved.agents.some((a) => a.id === body.id));
    assert.strictEqual(saved.agents.length, 7);
  });

  it('POST /api/agents validates: name required', async () => {
    const { status, body } = await request('/api/agents', {
      method: 'POST',
      body: { specialty: 'engineer' }
    });
    assert.strictEqual(status, 400);
    assert.strictEqual(body.error, 'Validation failed');
    assert.ok(body.errors.some((e) => e.includes('name')));
  });

  it('POST /api/agents validates: specialty must be from roster', async () => {
    const { status, body } = await request('/api/agents', {
      method: 'POST',
      body: { name: 'X', specialty: 'wizard', model: { provider: 'openrouter', modelId: 'x' } }
    });
    assert.strictEqual(status, 400);
    assert.ok(body.errors.some((e) => e.includes('specialty')));
  });

  it('POST /api/agents validates: provider must be valid', async () => {
    const { status, body } = await request('/api/agents', {
      method: 'POST',
      body: { name: 'X', specialty: 'engineer', model: { provider: 'nope', modelId: 'x' } }
    });
    assert.strictEqual(status, 400);
    assert.ok(body.errors.some((e) => e.includes('provider')));
  });

  it('POST /api/agents validates: modelId required on create', async () => {
    const { status, body } = await request('/api/agents', {
      method: 'POST',
      body: { name: 'X', specialty: 'engineer', model: { provider: 'openrouter', modelId: '' } }
    });
    assert.strictEqual(status, 400);
    assert.ok(body.errors.some((e) => e.includes('modelId')));
  });

  it('POST /api/agents validates: budget limits', async () => {
    const neg = await request('/api/agents', {
      method: 'POST',
      body: { name: 'X', specialty: 'engineer', model: { provider: 'openrouter', modelId: 'x' }, budget: { runCapUsd: -5 } }
    });
    assert.strictEqual(neg.status, 400);
    assert.ok(neg.body.errors.some((e) => e.includes('runCapUsd')));

    const over = await request('/api/agents', {
      method: 'POST',
      body: { name: 'X', specialty: 'engineer', model: { provider: 'openrouter', modelId: 'x' }, budget: { agentDailyCapUsd: 100, globalDailyCapUsd: 10 } }
    });
    assert.strictEqual(over.status, 400);
    assert.ok(over.body.errors.some((e) => e.includes('exceed')));
  });

  it('PUT /api/agents/:id configures an existing agent', async () => {
    // Create an agent first, then update only that one (core roster untouched).
    const { body: created } = await request('/api/agents', {
      method: 'POST',
      body: {
        name: 'TO UPDATE',
        specialty: 'writer',
        model: { provider: 'openrouter', modelId: 'anthropic/claude-3.5-sonnet', tier: 'balanced', reasoningEffort: 'medium' },
        budget: { runCapUsd: 5, agentDailyCapUsd: 25, globalDailyCapUsd: 100 }
      }
    });
    const id = created.id;
    const beforeUpdate = readRoster().agents.find((a) => a.id === id).updatedAt;

    let updated = null;
    bus.on('agent.updated', (e) => { updated = e.payload.agent; });

    const { status, body } = await request(`/api/agents/${id}`, {
      method: 'PUT',
      body: { name: 'UPDATED NAME', specialty: 'marketer', budget: { runCapUsd: 9 } }
    });
    assert.strictEqual(status, 200);
    assert.strictEqual(body.agent.name, 'UPDATED NAME');
    assert.strictEqual(body.agent.specialty, 'marketer');
    assert.strictEqual(body.agent.budget.runCapUsd, 9);
    assert.ok(body.agent.updatedAt >= beforeUpdate);
    assert.ok(updated);
    assert.strictEqual(updated.name, 'UPDATED NAME');
  });

  it('PUT /api/agents/:id validates and returns 404 for unknown agent', async () => {
    const { status } = await request('/api/agents/agent-unknown', {
      method: 'PUT',
      body: { name: 'X' }
    });
    assert.strictEqual(status, 404);

    const bad = await request('/api/agents/agent-ultrod', {
      method: 'PUT',
      body: { specialty: 'not-a-real-specialty' }
    });
    assert.strictEqual(bad.status, 400);
    // Core agent unchanged
    const roster = readRoster();
    const untouched = roster.agents.find((a) => a.id === 'agent-ultrod');
    assert.strictEqual(untouched.specialty, 'chief');
  });

  it('DELETE /api/agents/:id removes an agent', async () => {
    const { body: created } = await request('/api/agents', {
      method: 'POST',
      body: {
        name: 'TO DELETE',
        specialty: 'researcher',
        model: { provider: 'openrouter', modelId: 'anthropic/claude-3.5-sonnet', tier: 'balanced', reasoningEffort: 'medium' },
        budget: { runCapUsd: 5, agentDailyCapUsd: 25, globalDailyCapUsd: 100 }
      }
    });
    const id = created.id;

    let deleted = null;
    bus.on('agent.deleted', (e) => { deleted = e.payload.agent; });

    const { status, body } = await request(`/api/agents/${id}`, { method: 'DELETE' });
    assert.strictEqual(status, 200);
    assert.strictEqual(body.ok, true);
    assert.ok(deleted);
    assert.strictEqual(deleted.id, id);

    const { status: listStatus, body: list } = await request('/api/agents');
    assert.strictEqual(listStatus, 200);
    assert.strictEqual(list.agents.length, 6);
    assert.ok(!list.agents.some((a) => a.id === id));
  });

  it('DELETE /api/agents/:id returns 404 for unknown agent', async () => {
    const { status } = await request('/api/agents/agent-unknown', { method: 'DELETE' });
    assert.strictEqual(status, 404);
  });
});
