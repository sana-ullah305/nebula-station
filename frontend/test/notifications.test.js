/**
 * @fileoverview Unit tests for NEBULA STATION NotificationsCenter.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { bus } from '../app/bus.js';

// --- minimal DOM mock so NotificationsCenter can construct its panel ---

function createMockDocument() {
  const byId = {};
  const bySel = {};

  function makeEl() {
    const el = {
      _children: [],
      _html: '',
      _text: '',
      _style: {},
      _attrs: {},
      _listeners: new Map(),
      tagName: 'DIV',
      id: '',
      className: '',
      style: {},
      innerHTML: '',
      textContent: '',
      value: '',
      dataset: {},
      appendChild(child) { this._children.push(child); return child; },
      querySelector(sel) { return byId[sel] || bySel[sel] || null; },
      querySelectorAll() { return []; },
      addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, new Set());
        this._listeners.get(type).add(fn);
      },
      setAttribute(k, v) { this._attrs[k] = v; },
      scrollIntoView() {}
    };
    el.style = el;
    el.style.display = el.style.display || '';
    return el;
  }

  const panel = makeEl();
  byId['ui'] = panel;

  const msgEl = makeEl();
  const listEl = makeEl();
  const emptyEl = makeEl();
  const unreadBadge = makeEl();
  const refreshBtn = makeEl();

  const ids = [
    'notifications-msg',
    'notifications-list',
    'notifications-empty',
    'notifications-unread',
    'notifications-refresh'
  ];
  for (const id of ids) {
    const el = makeEl();
    byId[id] = el;
    byId[`#${id}`] = el;
  }

  const doc = {
    getElementById(id) { return byId[id] || null; },
    createElement(tag) { return makeEl(); },
    body: makeEl()
  };
  return { doc, panel, msgEl, listEl, emptyEl, unreadBadge, refreshBtn };
}

describe('NotificationsCenter exports', () => {
  it('exports NOTIFICATION_TYPE with system/approval/task/channel', async () => {
    const mod = await import('../app/notifications.js');
    assert.strictEqual(mod.NOTIFICATION_TYPE.SYSTEM, 'system');
    assert.strictEqual(mod.NOTIFICATION_TYPE.APPROVAL, 'approval');
    assert.strictEqual(mod.NOTIFICATION_TYPE.TASK, 'task');
    assert.strictEqual(mod.NOTIFICATION_TYPE.CHANNEL, 'channel');
  });
});

describe('NotificationsCenter', () => {
  let realDocument, realFetch;
  let dom, fetchCalls, fetchHandlers;

  beforeEach(() => {
    realDocument = globalThis.document;
    realFetch = globalThis.fetch;
    dom = createMockDocument();
    globalThis.document = dom.doc;

    fetchCalls = [];
    fetchHandlers = new Map();
    globalThis.fetch = async (url, opts) => {
      fetchCalls.push({ url: String(url), opts });
      const handler = fetchHandlers.get(String(url));
      if (handler) return handler(url, opts);
      return new Response(JSON.stringify({ notifications: [], count: 0, unread: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
  });

  afterEach(() => {
    globalThis.document = realDocument;
    globalThis.fetch = realFetch;
    bus.removeAllListeners();
  });

  async function makeCenter() {
    const { NotificationsCenter } = await import('../app/notifications.js');
    return new NotificationsCenter({ containerId: 'ui' });
  }

  it('constructs and appends panel to container', async () => {
    const c = await makeCenter();
    assert.ok(c.el);
    assert.strictEqual(c.el.id, 'notifications-panel');
    assert.ok(c.container);
    assert.strictEqual(c.notifications.length, 0);
    assert.strictEqual(c.unread, 0);
  });

  it('fetch builds unread/limit query params, renders list, sets unread count and emits notification.list.fetched', async () => {
    let emitted = null;
    bus.on('notification.list.fetched', (e) => { emitted = e; });

    fetchHandlers.set('http://localhost:8787/api/notifications?unread=false&limit=50', () =>
      new Response(JSON.stringify({
        notifications: [
          { id: 'n1', type: 'approval', title: 'Approval pending', body: 'cabinet:write', sourceId: 'a1', read: false, dismissed: false, createdAt: Date.now() }
        ],
        count: 1,
        unread: 1
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const c = await makeCenter();
    c.container = { appendChild() {} };
    await c.fetch();

    assert.strictEqual(c.notifications.length, 1);
    assert.strictEqual(c.notifications[0].type, 'approval');
    assert.strictEqual(c.unread, 1);
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'notification.list.fetched');
    assert.strictEqual(emitted.detail.notifications.length, 1);
    assert.strictEqual(emitted.detail.unread, 1);
    const listCall = fetchCalls.find((c) => c.url.includes('/api/notifications'));
    assert.ok(listCall);
    assert.ok(listCall.url.includes('unread=false'));
    assert.ok(listCall.url.includes('limit=50'));
  });

  it('dismiss calls POST /api/notifications/:id/dismiss, removes from list and emits notification.dismissed', async () => {
    let emitted = null;
    bus.on('notification.dismissed', (e) => { emitted = e; });

    fetchHandlers.set('http://localhost:8787/api/notifications?unread=false&limit=50', () =>
      new Response(JSON.stringify({
        notifications: [
          { id: 'n1', type: 'system', title: 'System error', body: 'boom', sourceId: null, read: false, dismissed: false, createdAt: Date.now() }
        ],
        count: 1,
        unread: 1
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    fetchHandlers.set('http://localhost:8787/api/notifications/n1/dismiss', () =>
      new Response(JSON.stringify({ notification: { id: 'n1', dismissed: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const c = await makeCenter();
    c.container = { appendChild() {} };
    await c.fetch();
    assert.strictEqual(c.notifications.length, 1);

    const dismissed = await c.dismiss('n1');
    assert.strictEqual(dismissed.id, 'n1');
    assert.strictEqual(c.notifications.length, 0);
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'notification.dismissed');
    const dismissCall = fetchCalls.find((c) => c.url.includes('/api/notifications/n1/dismiss'));
    assert.ok(dismissCall);
    assert.strictEqual(dismissCall.opts.method, 'POST');
  });

  it('reacts to notification.created on bus by prepending and incrementing unread', async () => {
    const c = await makeCenter();
    c.container = { appendChild() {} };
    await c.fetch(); // fetch initial state before emitting bus events

    bus.emit('notification.created', {
      notification: {
        id: 'n2', type: 'task', title: 'Task completed', body: 'content factory run finished',
        sourceId: 'task-1', read: false, dismissed: false, createdAt: Date.now()
      }
    });

    assert.strictEqual(c.notifications.length, 1);
    assert.strictEqual(c.notifications[0].id, 'n2');
    assert.strictEqual(c.unread, 1);
  });

  it('reacts to notification.dismissed on bus by removing from list', async () => {
    const c = await makeCenter();
    c.container = { appendChild() {} };
    await c.fetch(); // fetch initial state before seeding

    // Seed a notification
    c.notifications = [
      { id: 'n1', type: 'system', title: 'Old', body: 'msg', sourceId: null, read: false, dismissed: false, createdAt: Date.now() },
      { id: 'n2', type: 'channel', title: 'New', body: 'msg', sourceId: null, read: true, dismissed: false, createdAt: Date.now() }
    ];
    c.unread = 1;

    bus.emit('notification.dismissed', {
      notification: { id: 'n1', dismissed: true }
    });

    assert.strictEqual(c.notifications.length, 1);
    assert.strictEqual(c.notifications[0].id, 'n2');
  });

  it('fetch failure surfaces error and emits notification.list.fetched with error', async () => {
    let emitted = null;
    bus.on('notification.list.fetched', (e) => { emitted = e; });

    // No handler for this URL -> default returns empty, but let's test a failing fetch
    globalThis.fetch = async () => {
      throw new Error('connection refused');
    };

    const c = await makeCenter();
    c.container = { appendChild() {} };
    await c.fetch();

    assert.strictEqual(c.notifications.length, 0);
    assert.ok(emitted);
    assert.ok(emitted.detail.error);
  });
});
