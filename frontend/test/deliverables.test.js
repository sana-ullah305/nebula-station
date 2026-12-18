/**
 * @fileoverview Unit tests for NEBULA STATION OUTBOX / DeliverableManager.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { bus } from '../app/bus.js';

// --- minimal DOM mock so DeliverableManager can construct its panel ---

function createMockDocument() {
  const elements = new Map();
  const createEl = () => {
    const el = {
      _children: [],
      _html: '',
      _text: '',
      _className: '',
      _style: {},
      _attrs: {},
      _listeners: new Map(),
      _value: '',
      _checked: false,
      tagName: 'DIV',
      id: '',
      className: '',
      style: {},
      innerHTML: '',
      textContent: '',
      value: '',
      dataset: {},
      appendChild(child) { this._children.push(child); return child; },
      querySelector(sel) {
        if (sel === '#outbox-list') return listEl;
        if (sel === '#outbox-empty') return emptyEl;
        if (sel === '#outbox-count') return countEl;
        if (sel === '#outbox-msg') return msgEl;
        if (sel === '#outbox-detail') return detailEl;
        if (sel === '#outbox-type') return typeSelect;
        if (sel === '#outbox-status') return statusSelect;
        if (sel === '#outbox-agent') return agentInput;
        if (sel === '#outbox-q') return qInput;
        if (sel === '#outbox-search' || sel === '#outbox-refresh') return createEl();
        return null;
      },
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
  };
  const listEl = createEl();
  const emptyEl = createEl();
  const countEl = createEl();
  const msgEl = createEl();
  const detailEl = createEl();
  const typeSelect = createEl();
  const statusSelect = createEl();
  const agentInput = createEl();
  const qInput = createEl();

  const doc = {
    getElementById(id) {
      if (id === 'ui') return createEl();
      return elements.get(id) || null;
    },
    createElement(tag) { return createEl(); },
    body: createEl()
  };
  return { doc, listEl, emptyEl, countEl, msgEl, detailEl, typeSelect, statusSelect, agentInput, qInput };
}

describe('DeliverableManager exports', () => {
  it('exports OUTBOX_TYPES with listing, proposal, code, design', async () => {
    const mod = await import('../app/deliverables.js');
    assert.ok(Array.isArray(mod.OUTBOX_TYPES));
    assert.ok(mod.OUTBOX_TYPES.includes('listing'));
    assert.ok(mod.OUTBOX_TYPES.includes('proposal'));
    assert.ok(mod.OUTBOX_TYPES.includes('code'));
    assert.ok(mod.OUTBOX_TYPES.includes('design'));
  });

  it('exports OUTBOX_STATUS with kept/implemented/pending/failed/discarded', async () => {
    const mod = await import('../app/deliverables.js');
    assert.strictEqual(mod.OUTBOX_STATUS.KEPT, 'kept');
    assert.strictEqual(mod.OUTBOX_STATUS.IMPLEMENTED, 'implemented');
    assert.strictEqual(mod.OUTBOX_STATUS.PENDING, 'pending');
    assert.strictEqual(mod.OUTBOX_STATUS.FAILED, 'failed');
    assert.strictEqual(mod.OUTBOX_STATUS.DISCARDED, 'discarded');
  });
});

describe('DeliverableManager', () => {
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
      if (handler) return handler();
      return new Response(JSON.stringify({ deliverables: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

  });

  afterEach(() => {
    globalThis.document = realDocument;
    globalThis.fetch = realFetch;
    bus.removeAllListeners();
  });

  async function makeManager() {
    const { DeliverableManager } = await import('../app/deliverables.js');
    return new DeliverableManager({ containerId: 'ui' });
  }

  it('constructs and appends panel to container', async () => {
    const mgr = await makeManager();
    assert.ok(mgr.el);
    assert.strictEqual(mgr.el.id, 'outbox-panel');
    assert.ok(mgr.container);
    assert.strictEqual(mgr.deliverables.length, 0);
  });

  it('escapeHtml escapes dangerous characters', async () => {
    const { DeliverableManager } = await import('../app/deliverables.js');
    const mgr = Object.create(DeliverableManager.prototype);
    assert.strictEqual(mgr._escapeHtml('<script>x</script>'), '&lt;script&gt;x&lt;/script&gt;');
    assert.strictEqual(mgr._escapeHtml('a & b'), 'a &amp; b');
  });

  it('typeClass maps business types to badge classes', async () => {
    const { DeliverableManager } = await import('../app/deliverables.js');
    const mgr = Object.create(DeliverableManager.prototype);
    assert.strictEqual(mgr._typeClass('listing'), 'accent');
    assert.strictEqual(mgr._typeClass('proposal'), 'warn');
    assert.strictEqual(mgr._typeClass('code'), 'ok');
    assert.strictEqual(mgr._typeClass('design'), 'muted');
    assert.strictEqual(mgr._typeClass('unknown'), 'muted');
  });

  it('statusClass maps statuses to badge classes', async () => {
    const { DeliverableManager } = await import('../app/deliverables.js');
    const mgr = Object.create(DeliverableManager.prototype);
    assert.strictEqual(mgr._statusClass('kept'), 'ok');
    assert.strictEqual(mgr._statusClass('implemented'), 'accent');
    assert.strictEqual(mgr._statusClass('pending'), 'warn');
    assert.strictEqual(mgr._statusClass('failed'), 'bad');
    assert.strictEqual(mgr._statusClass('discarded'), 'muted');
    assert.strictEqual(mgr._statusClass('unknown'), 'muted');
  });

  it('fetchDeliverables builds query params from filters and emits deliverable.list.fetched', async () => {
    let emitted = null;
    bus.on('deliverable.list.fetched', (e) => { emitted = e; });

    const mgr = await makeManager();
    // Patch bus and container to isolated test bus
    mgr.container = { appendChild() {} };
    // Re-bind: need fetch to return our data
    fetchHandlers.set('http://localhost:8787/api/deliverables?type=code&status=kept&agentId=agent-1&q=report', () =>
      new Response(JSON.stringify({ deliverables: [
        { id: 'd1', agentId: 'agent-1', runId: 'r1', title: 'Weekly report', content: '...', type: 'code', status: 'kept', createdAt: Date.now() }
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    mgr.filters = { type: 'code', status: 'kept', agentId: 'agent-1', q: 'report' };
    await mgr.fetchDeliverables();

    assert.strictEqual(mgr.deliverables.length, 1);
    assert.strictEqual(mgr.deliverables[0].title, 'Weekly report');
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'deliverable.list.fetched');
    assert.strictEqual(emitted.detail.count, 1);
    assert.strictEqual(emitted.detail.filters.type, 'code');

    // Verify URL encoded
    const calledUrl = fetchCalls[fetchCalls.length - 1].url;
    assert.ok(calledUrl.includes('type=code'));
    assert.ok(calledUrl.includes('status=kept'));
    assert.ok(calledUrl.includes('agentId=agent-1'));
    assert.ok(calledUrl.includes('q=report'));
  });

  it('fetchDeliverables handles sidecar unreachable and emits deliverable.error', async () => {
    let emitted = null;
    bus.on('deliverable.error', (e) => { emitted = e; });

    const mgr = await makeManager();
    mgr.container = { appendChild() {} };
    globalThis.fetch = async () => { throw new Error('connect ECONNREFUSED'); };

    await mgr.fetchDeliverables();

    assert.strictEqual(mgr.deliverables.length, 0);
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'deliverable.error');
    assert.ok(emitted.detail.error.includes('ECONNREFUSED'));
  });

  it('rowHtml renders type/status badges, title, agent, created at', async () => {
    const { DeliverableManager } = await import('../app/deliverables.js');
    const mgr = Object.create(DeliverableManager.prototype);
    const now = Date.now();
    const html = mgr._rowHtml({
      id: 'd_abc123', agentId: 'agent-pixel', runId: 'r1', title: 'Landing page design',
      content: '<p>hello</p>', type: 'design', status: 'kept', createdAt: now
    });
    assert.ok(html.includes('design'));
    assert.ok(html.includes('kept'));
    assert.ok(html.includes('Landing page design'));
    assert.ok(html.includes('agent-pixel'));
    assert.ok(html.includes('…abc123'));
    assert.ok(html.includes('data-deliverable-id="d_abc123"'));
    assert.ok(html.includes('data-action="view"'));
  });

  it('typeBadgeHtml and statusBadgeHtml produce badge markup', async () => {
    const { DeliverableManager } = await import('../app/deliverables.js');
    const mgr = Object.create(DeliverableManager.prototype);
    assert.ok(mgr._typeBadgeHtml('code').includes('type-ok'));
    assert.ok(mgr._typeBadgeHtml('code').includes('code'));
    assert.ok(mgr._statusBadgeHtml('kept').includes('status-ok'));
    assert.ok(mgr._statusBadgeHtml('failed').includes('status-bad'));
  });
});
