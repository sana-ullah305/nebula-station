/**
 * @fileoverview Unit tests for NEBULA STATION ApprovalQueue.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { bus } from '../app/bus.js';

// --- minimal DOM mock so ApprovalQueue can construct its panel ---

function createMockDocument() {
  const byId = {};
  const bySel = { '.tab-bar': null };

  function makeEl() {
    const el = {
      _children: [],
      _html: '',
      _text: '',
      _style: {},
      _attrs: {},
      _value: '',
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
  const pendingList = makeEl();
  const pendingEmpty = makeEl();
  const pendingCount = makeEl();
  const historyList = makeEl();
  const historyEmpty = makeEl();
  const historyCount = makeEl();
  const policiesList = makeEl();
  const policiesEmpty = makeEl();
  const policiesCount = makeEl();
  const refreshBtn = makeEl();
  const actorInput = makeEl();
  const tabBar = makeEl();
  const grantBtn = makeEl();
  const grantCap = makeEl();
  const grantScope = makeEl();

  const ids = [
    'approvals-msg',
    'approvals-pending-list', 'approvals-pending-empty', 'approvals-pending-count',
    'approvals-history-list', 'approvals-history-empty', 'approvals-history-count',
    'approvals-policies-list', 'approvals-policies-empty', 'approvals-policies-count',
    'approvals-refresh', 'approvals-actor',
    'approvals-grant-btn', 'approvals-grant-cap', 'approvals-grant-scope'
  ];
  for (const id of ids) {
    const el = makeEl();
    byId[id] = el;
    byId[`#${id}`] = el;
  }
  bySel['.tab-bar'] = tabBar;

  const doc = {
    getElementById(id) { return byId[id] || null; },
    createElement(tag) { return makeEl(); },
    body: makeEl()
  };
  return { doc, panel, msgEl, pendingList, pendingEmpty, pendingCount, historyList, historyEmpty, historyCount, policiesList, policiesEmpty, policiesCount, refreshBtn, actorInput, tabBar, grantBtn, grantCap, grantScope };
}

describe('ApprovalQueue exports', () => {
  it('exports APPROVAL_STATUS with pending/approved/rejected', async () => {
    const mod = await import('../app/approvals.js');
    assert.strictEqual(mod.APPROVAL_STATUS.PENDING, 'pending');
    assert.strictEqual(mod.APPROVAL_STATUS.APPROVED, 'approved');
    assert.strictEqual(mod.APPROVAL_STATUS.REJECTED, 'rejected');
  });

  it('exports APPROVAL_TYPE with consent/deliverable/grant', async () => {
    const mod = await import('../app/approvals.js');
    assert.strictEqual(mod.APPROVAL_TYPE.CONSENT, 'consent');
    assert.strictEqual(mod.APPROVAL_TYPE.DELIVERABLE, 'deliverable');
    assert.strictEqual(mod.APPROVAL_TYPE.GRANT, 'grant');
  });
});

describe('ApprovalQueue', () => {
  let realDocument, realFetch;
  let dom, fetchCalls, fetchHandlers;

  beforeEach(async () => {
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
      return new Response(JSON.stringify({ approvals: [], grants: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
  });

  afterEach(() => {
    globalThis.document = realDocument;
    globalThis.fetch = realFetch;
    bus.removeAllListeners();
  });

  async function makeQueue() {
    const { ApprovalQueue } = await import('../app/approvals.js');
    return new ApprovalQueue({ containerId: 'ui' });
  }

  it('constructs and appends panel to container', async () => {
    const q = await makeQueue();
    assert.ok(q.el);
    assert.strictEqual(q.el.id, 'approvals-panel');
    assert.ok(q.container);
    assert.strictEqual(q.approvals.length, 0);
    assert.strictEqual(q.grants.length, 0);
  });

  it('fetchApprovals builds pending query params, renders list and emits approval.list.fetched', async () => {
    let emitted = null;
    bus.on('approval.list.fetched', (e) => { emitted = e; });

    fetchHandlers.set('http://localhost:8787/api/approvals?status=pending', () =>
      new Response(JSON.stringify({ approvals: [
        { id: 'a1', type: 'consent', capability: 'cabinet', scope: 'write', agentId: 'agent-1', status: 'pending', createdAt: Date.now(), args: { path: 'safe.txt' } }
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const q = await makeQueue();
    q.container = { appendChild() {} };
    await q.fetchApprovals();

    assert.strictEqual(q.approvals.length, 1);
    assert.strictEqual(q.approvals[0].capability, 'cabinet');
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'approval.list.fetched');
    assert.strictEqual(emitted.detail.approvals.length, 1);
    const pendingCall = fetchCalls.find((c) => c.url.includes('status=pending'));
    assert.ok(pendingCall);
    assert.ok(pendingCall.url.includes('status=pending'));
  });

  it('fetchGrants renders standing grants and emits grant.list.fetched', async () => {
    let emitted = null;
    bus.on('grant.list.fetched', (e) => { emitted = e; });

    fetchHandlers.set('http://localhost:8787/api/grants', () =>
      new Response(JSON.stringify({ grants: [
        { dangerKey: 'cabinet:write', capability: 'cabinet', scope: 'write', granted: true, permanent: true, provenance: 'commander', grantedAt: Date.now() }
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const q = await makeQueue();
    q.container = { appendChild() {} };
    await q.fetchGrants();

    assert.strictEqual(q.grants.length, 1);
    assert.strictEqual(q.grants[0].dangerKey, 'cabinet:write');
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'grant.list.fetched');
  });

  it('fetchApprovals loads history (non-pending) when status omitted', async () => {
    fetchHandlers.set('http://localhost:8787/api/approvals', () =>
      new Response(JSON.stringify({ approvals: [
        { id: 'a2', type: 'consent', capability: 'cabinet', scope: 'write', agentId: 'agent-1', status: 'approved', actor: 'owner', reason: 'ok', decidedAt: Date.now(), createdAt: Date.now() }
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const q = await makeQueue();
    q.container = { appendChild() {} };
    await q.fetchApprovals();

    assert.strictEqual(q.history.length, 1);
    assert.strictEqual(q.history[0].status, 'approved');
    assert.strictEqual(q.history[0].actor, 'owner');
  });

  it('approve POSTs actor+reason, emits approval.approved and refreshes', async () => {
    let emitted = null;
    let receivedBody = null;
    bus.on('approval.approved', (e) => { emitted = e; });

    fetchHandlers.set('http://localhost:8787/api/approvals/a1/approve', (url, opts) => {
      receivedBody = JSON.parse(opts.body || '{}');
      return new Response(JSON.stringify({ approval: { id: 'a1', status: 'approved', actor: 'owner', reason: 'looks good' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const q = await makeQueue();
    q.container = { appendChild() {} };
    q.actor = 'owner';
    await q.fetchApprovals(); // prime
    await q.approve('a1', 'looks good');

    assert.deepStrictEqual(receivedBody, { actor: 'owner', reason: 'looks good' });
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'approval.approved');
    assert.strictEqual(emitted.detail.approval.id, 'a1');
  });

  it('reject POSTs actor+reason, emits approval.rejected', async () => {
    let emitted = null;
    bus.on('approval.rejected', (e) => { emitted = e; });
    fetchHandlers.set('http://localhost:8787/api/approvals/a2/reject', () =>
      new Response(JSON.stringify({ approval: { id: 'a2', status: 'rejected', actor: 'owner', reason: 'unsafe' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const q = await makeQueue();
    q.container = { appendChild() {} };
    q.actor = 'owner';
    await q.reject('a2', 'unsafe');

    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'approval.rejected');
    assert.strictEqual(emitted.detail.approval.id, 'a2');
  });

  it('grant POSTs to /api/grants/grant and emits grant.updated', async () => {
    let emitted = null;
    bus.on('grant.updated', (e) => { emitted = e; });
    fetchHandlers.set('http://localhost:8787/api/grants/grant', () =>
      new Response(JSON.stringify({ granted: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const q = await makeQueue();
    q.container = { appendChild() {} };
    await q.grant('cabinet', 'write');

    const grantCall = fetchCalls.find((c) => c.url.endsWith('/api/grants/grant'));
    assert.ok(grantCall);
    assert.strictEqual(grantCall.opts.method, 'POST');
    assert.deepStrictEqual(JSON.parse(grantCall.opts.body), { capability: 'cabinet', scope: 'write', provenance: 'owner' });
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'grant.updated');
    assert.strictEqual(emitted.detail.action, 'grant');
  });

  it('revokeGrant POSTs to /api/grants/revoke and emits grant.updated', async () => {
    let emitted = null;
    bus.on('grant.updated', (e) => { emitted = e; });
    fetchHandlers.set('http://localhost:8787/api/grants/revoke', () =>
      new Response(JSON.stringify({ revoked: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const q = await makeQueue();
    q.container = { appendChild() {} };
    await q.revokeGrant('cabinet', 'write');

    const revokeCall = fetchCalls.find((c) => c.url.endsWith('/api/grants/revoke'));
    assert.ok(revokeCall);
    assert.strictEqual(revokeCall.opts.method, 'POST');
    assert.deepStrictEqual(JSON.parse(revokeCall.opts.body), { capability: 'cabinet', scope: 'write' });
    assert.ok(emitted);
    assert.strictEqual(emitted.detail.action, 'revoke');
  });

  it('fetchApprovals handles sidecar unreachable and emits approval.list.fetched with error', async () => {
    let emitted = null;
    bus.on('approval.list.fetched', (e) => { emitted = e; });
    globalThis.fetch = async () => { throw new TypeError('network down'); };

    const q = await makeQueue();
    q.container = { appendChild() {} };
    await q.fetchApprovals();

    assert.strictEqual(q.approvals.length, 0);
    assert.ok(emitted);
    assert.ok(emitted.detail.error);
  });
});
