/**
 * @fileoverview Fast tests for conversation API endpoints
 * (GET/POST /api/conversations, GET /api/conversations/:id,
 * POST /api/conversations/:id/messages).
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 *
 * These tests exercise the real handleRequest from sidecar/index.js against an
 * in-memory HTTP server on an ephemeral port. WORKSPACES/conversations.json is
 * backed up before each test and restored afterwards.
 */
import { describe, it, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert';
import { createServer } from 'http';
import { readFileSync } from 'fs';
import { readdir, rm, writeFile, unlink } from 'fs/promises';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { handleRequest, conversations } from '../../index.js';
import { bus } from '../../index.js';
import { UBUS_EVENTS } from '../../ubus.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const CONVERSATIONS_PATH = join(REPO_ROOT, 'WORKSPACES', 'conversations.json');
const TRANSCRIPTS_ROOT = join(REPO_ROOT, 'WORKSPACES', 'transcripts');

let server;
let baseUrl;
let conversationsBackup;
let busEvents;

async function removeConversationTranscripts() {
  try {
    const entries = await readdir(TRANSCRIPTS_ROOT, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('conversation:')) {
        await rm(join(TRANSCRIPTS_ROOT, entry.name), { recursive: true, force: true });
      }
    }
  } catch {
    // No transcripts directory yet
  }
}

async function request(path, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  const body = res.status === 204 ? null : await res.json();
  return { status: res.status, body, headers: res.headers };
}

function hasConversationsFile() {
  try {
    readFileSync(CONVERSATIONS_PATH, 'utf8');
    return true;
  } catch {
    return false;
  }
}

describe('Conversations API', () => {
  before(async () => {
    conversationsBackup = hasConversationsFile() ? readFileSync(CONVERSATIONS_PATH, 'utf8') : null;

    server = createServer(handleRequest);
    await new Promise((resolve) => server.listen(0, resolve));
    const address = server.address();
    baseUrl = `http://localhost:${address.port}`;

    busEvents = [];
    bus.on('event', (e) => { busEvents.push(e); });
  });

  beforeEach(async () => {
    // Start every test from a clean conversations store (file + memory map).
    conversations.clear();
    if (conversationsBackup !== null) {
      await writeFile(CONVERSATIONS_PATH, conversationsBackup, 'utf8');
    } else {
      await unlink(CONVERSATIONS_PATH).catch(() => {});
    }
    await removeConversationTranscripts();
    busEvents = [];
    bus.removeAllListeners();
    bus.on('event', (e) => { busEvents.push(e); });
  });

  afterEach(async () => {
    if (conversationsBackup !== null) {
      await writeFile(CONVERSATIONS_PATH, conversationsBackup, 'utf8');
    } else {
      await unlink(CONVERSATIONS_PATH).catch(() => {});
    }
    await removeConversationTranscripts();
    bus.removeAllListeners();
  });

  after(async () => {
    if (conversationsBackup !== null) {
      await writeFile(CONVERSATIONS_PATH, conversationsBackup, 'utf8');
    } else {
      await unlink(CONVERSATIONS_PATH).catch(() => {});
    }
    await removeConversationTranscripts();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('POST /api/conversations creates an agent conversation', async () => {
    const { status, body } = await request('/api/conversations', {
      method: 'POST',
      body: { type: 'agent', title: 'ULTROD direct', agentId: 'agent-ultrod' }
    });
    assert.strictEqual(status, 201);
    assert.ok(body.conversation);
    assert.strictEqual(body.conversation.type, 'agent');
    assert.strictEqual(body.conversation.title, 'ULTROD direct');
    assert.strictEqual(body.conversation.agentId, 'agent-ultrod');
    assert.strictEqual(body.conversation.messageCount, 0);
    assert.ok(body.conversation.id);
    assert.ok(body.conversation.createdAt);
  });

  it('POST /api/conversations creates task and delegation conversations', async () => {
    const task = await request('/api/conversations', {
      method: 'POST',
      body: { type: 'task', title: 'Research task', taskId: 'task-1', participants: ['agent-ultrod', 'agent-nova'] }
    });
    assert.strictEqual(task.status, 201);

    const delegation = await request('/api/conversations', {
      method: 'POST',
      body: { type: 'delegation', title: 'ULTROD → NOVA → FORGE', participants: ['agent-ultrod', 'agent-nova', 'agent-forge'] }
    });
    assert.strictEqual(delegation.status, 201);
    assert.strictEqual(delegation.body.conversation.type, 'delegation');
    assert.deepStrictEqual(delegation.body.conversation.participants, ['agent-ultrod', 'agent-nova', 'agent-forge']);
  });

  it('POST /api/conversations validates input', async () => {
    const badType = await request('/api/conversations', { method: 'POST', body: { type: 'group', title: 'x' } });
    assert.strictEqual(badType.status, 400);

    const noTitle = await request('/api/conversations', { method: 'POST', body: { type: 'agent' } });
    assert.strictEqual(noTitle.status, 400);
  });

  it('GET /api/conversations lists and filters conversations', async () => {
    await request('/api/conversations', { method: 'POST', body: { type: 'agent', title: 'Agent chat', agentId: 'agent-ultrod' } });
    await request('/api/conversations', { method: 'POST', body: { type: 'task', title: 'Task chat', taskId: 'task-1' } });
    await request('/api/conversations', { method: 'POST', body: { type: 'delegation', title: 'Delegation thread', participants: ['agent-nova'] } });

    const { status, body } = await request('/api/conversations');
    assert.strictEqual(status, 200);
    assert.strictEqual(body.conversations.length, 3);

    const agents = await request('/api/conversations?type=agent');
    assert.strictEqual(agents.body.conversations.length, 1);
    assert.strictEqual(agents.body.conversations[0].type, 'agent');

    const nov = await request('/api/conversations?agentId=agent-nova');
    assert.strictEqual(nov.body.conversations.length, 1);
    assert.strictEqual(nov.body.conversations[0].type, 'delegation');
  });

  it('GET /api/conversations/:id returns 404 for unknown conversation', async () => {
    const { status } = await request('/api/conversations/conv-missing');
    assert.strictEqual(status, 404);
  });

  it('POST /api/conversations/:id/messages sends and retrieves a message', async () => {
    const created = await request('/api/conversations', {
      method: 'POST',
      body: { type: 'agent', title: 'Agent chat', agentId: 'agent-ultrod' }
    });
    const convId = created.body.conversation.id;

    const sent = await request(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      body: { actor: 'agent-ultrod', text: 'Hello NOVA', kind: 'user' }
    });
    assert.strictEqual(sent.status, 200);
    assert.ok(sent.body.message);
    assert.strictEqual(sent.body.message.content.text, 'Hello NOVA');
    assert.strictEqual(sent.body.message.content.actor, 'agent-ultrod');
    assert.strictEqual(sent.body.conversation.messageCount, 1);

    const got = await request(`/api/conversations/${convId}`);
    assert.strictEqual(got.status, 200);
    assert.strictEqual(got.body.messages.length, 1);
    assert.strictEqual(got.body.messages[0].content.text, 'Hello NOVA');
  });

  it('POST message without text returns 400', async () => {
    const created = await request('/api/conversations', {
      method: 'POST',
      body: { type: 'agent', title: 'Agent chat' }
    });
    const convId = created.body.conversation.id;

    const { status } = await request(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      body: { actor: 'agent-ultrod', text: '' }
    });
    assert.strictEqual(status, 400);
  });

  it('delegation message records the hop and emits delegation.started', async () => {
    const created = await request('/api/conversations', {
      method: 'POST',
      body: { type: 'delegation', title: 'ULTROD → NOVA', participants: ['agent-ultrod', 'agent-nova'] }
    });
    const convId = created.body.conversation.id;

    const sent = await request(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      body: {
        actor: 'agent-ultrod',
        text: 'Please research this',
        kind: 'user',
        delegation: { from: 'agent-ultrod', to: 'agent-nova' }
      }
    });
    assert.strictEqual(sent.status, 200);
    assert.deepStrictEqual(sent.body.message.content.delegation, { from: 'agent-ultrod', to: 'agent-nova' });

    const got = await request(`/api/conversations/${convId}`);
    assert.deepStrictEqual(got.body.conversation.delegations, [
      { from: 'agent-ultrod', to: 'agent-nova', at: got.body.conversation.delegations[0].at }
    ]);
    assert.ok(got.body.conversation.participants.includes('agent-ultrod'));
    assert.ok(got.body.conversation.participants.includes('agent-nova'));
  });

  it('emits conversation.created, message.sent and delegation.started on the bus', async () => {
    await request('/api/conversations', {
      method: 'POST',
      body: { type: 'delegation', title: 'Delegation thread', participants: ['agent-ultrod', 'agent-forge'] }
    });
    const createdEvents = busEvents.filter((e) => e.type === UBUS_EVENTS['conversation.created']);
    assert.strictEqual(createdEvents.length, 1);

    const convId = createdEvents[0].payload.conversation.id;
    await request(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      body: { actor: 'agent-ultrod', text: 'handoff', kind: 'user', delegation: { from: 'agent-ultrod', to: 'agent-forge' } }
    });

    const messageEvents = busEvents.filter((e) => e.type === UBUS_EVENTS['message.sent']);
    assert.strictEqual(messageEvents.length, 1);
    assert.strictEqual(messageEvents[0].payload.message.content.text, 'handoff');

    const delegationEvents = busEvents.filter((e) => e.type === UBUS_EVENTS['delegation.started']);
    assert.strictEqual(delegationEvents.length, 1);
    assert.deepStrictEqual(delegationEvents[0].payload.delegation.from, 'agent-ultrod');
    assert.deepStrictEqual(delegationEvents[0].payload.delegation.to, 'agent-forge');
    assert.ok(Number.isFinite(delegationEvents[0].payload.delegation.at));
  });
});
