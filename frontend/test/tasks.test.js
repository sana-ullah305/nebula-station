/**
 * @fileoverview Unit tests for NEBULA STATION TaskManager.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { bus } from '../app/bus.js';

// --- minimal DOM mock so TaskManager can construct its panel ---

function createMockDocument() {
  const createEl = () => {
    const el = {
      _children: [],
      _html: '',
      _text: '',
      _className: '',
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
      querySelector(sel) {
        if (sel === '#tasks-list') return listEl;
        if (sel === '#tasks-empty') return emptyEl;
        if (sel === '#tasks-count') return countEl;
        if (sel === '#tasks-msg') return msgEl;
        if (sel === '#tasks-detail') return detailEl;
        if (sel === '#tasks-status') return statusSelect;
        if (sel === '#tasks-agent') return agentInput;
        if (sel === '#tasks-factory') return factoryInput;
        if (sel === '#tasks-q') return qInput;
        if (sel === '#tasks-search' || sel === '#tasks-refresh') return createEl();
        if (sel === '#tasks-transcript') return transcriptEl;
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
  const transcriptEl = createEl();
  const statusSelect = createEl();
  const agentInput = createEl();
  const factoryInput = createEl();
  const qInput = createEl();

  const doc = {
    getElementById(id) {
      if (id === 'ui') return createEl();
      return null;
    },
    createElement(tag) { return createEl(); },
    body: createEl()
  };
  return { doc, listEl, emptyEl, countEl, msgEl, detailEl, statusSelect, agentInput, factoryInput, qInput };
}

describe('TaskManager exports', () => {
  it('exports TASK_STATUS with running/completed/failed/paused', async () => {
    const mod = await import('../app/tasks.js');
    assert.ok(Array.isArray(mod.TASK_STATUS));
    assert.ok(mod.TASK_STATUS.includes('running'));
    assert.ok(mod.TASK_STATUS.includes('completed'));
    assert.ok(mod.TASK_STATUS.includes('failed'));
    assert.ok(mod.TASK_STATUS.includes('paused'));
  });
});

describe('TaskManager', () => {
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
      return new Response(JSON.stringify({ tasks: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
  });

  afterEach(() => {
    globalThis.document = realDocument;
    globalThis.fetch = realFetch;
    bus.removeAllListeners();
  });

  async function makeManager() {
    const { TaskManager } = await import('../app/tasks.js');
    return new TaskManager({ containerId: 'ui' });
  }

  it('constructs and appends panel to container', async () => {
    const mgr = await makeManager();
    assert.ok(mgr.el);
    assert.strictEqual(mgr.el.id, 'tasks-panel');
    assert.ok(mgr.container);
    assert.strictEqual(mgr.tasks.length, 0);
  });

  it('escapeHtml escapes dangerous characters', async () => {
    const { TaskManager } = await import('../app/tasks.js');
    const mgr = Object.create(TaskManager.prototype);
    assert.strictEqual(mgr._escapeHtml('<script>x</script>'), '&lt;script&gt;x&lt;/script&gt;');
    assert.strictEqual(mgr._escapeHtml('a & b'), 'a &amp; b');
  });

  it('statusClass maps statuses to badge classes', async () => {
    const { TaskManager } = await import('../app/tasks.js');
    const mgr = Object.create(TaskManager.prototype);
    assert.strictEqual(mgr._statusClass('running'), 'accent');
    assert.strictEqual(mgr._statusClass('completed'), 'ok');
    assert.strictEqual(mgr._statusClass('failed'), 'bad');
    assert.strictEqual(mgr._statusClass('paused'), 'warn');
    assert.strictEqual(mgr._statusClass('unknown'), 'muted');
  });

  it('fetchTasks builds query params from filters and emits task.list.fetched', async () => {
    let emitted = null;
    bus.on('task.list.fetched', (e) => { emitted = e; });

    const mgr = await makeManager();
    mgr.container = { appendChild() {} };
    fetchHandlers.set('http://localhost:8787/api/tasks?status=completed&agentId=agent-nova&factoryId=factory-1&q=report', () =>
      new Response(JSON.stringify({ tasks: [
        { id: 't1', factoryId: 'factory-1', workflowId: 'wf-1', workflowName: 'Report workflow', status: 'completed', agentId: 'agent-nova', agentIds: ['agent-nova'], startedAt: Date.now(), turns: 3, cost: 0.5 }
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    mgr.filters = { status: 'completed', agentId: 'agent-nova', factoryId: 'factory-1', q: 'report' };
    await mgr.fetchTasks();

    assert.strictEqual(mgr.tasks.length, 1);
    assert.strictEqual(mgr.tasks[0].id, 't1');
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'task.list.fetched');
    assert.strictEqual(emitted.detail.count, 1);
    assert.strictEqual(emitted.detail.filters.status, 'completed');

    const calledUrl = fetchCalls[fetchCalls.length - 1].url;
    assert.ok(calledUrl.includes('status=completed'));
    assert.ok(calledUrl.includes('agentId=agent-nova'));
    assert.ok(calledUrl.includes('factoryId=factory-1'));
    assert.ok(calledUrl.includes('q=report'));
  });

  it('fetchTasks handles sidecar unreachable and emits task.error', async () => {
    let emitted = null;
    bus.on('task.error', (e) => { emitted = e; });

    const mgr = await makeManager();
    mgr.container = { appendChild() {} };
    globalThis.fetch = async () => { throw new Error('connection refused'); };

    await mgr.fetchTasks();

    assert.strictEqual(mgr.tasks.length, 0);
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'task.error');
  });
});
