/**
 * @fileoverview Unit tests for NEBULA STATION Agent Management UI.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { bus } from '../app/bus.js';

// --- minimal DOM mock so AgentManager can construct its panel ---

function createMockDocument() {
  const formNamed = new Map([
    ['id', { id: 'id', tagName: 'INPUT', value: '', dataset: {}, style: {} }],
    ['name', { id: 'name', tagName: 'INPUT', value: '', dataset: {}, style: {} }],
    ['specialty', { id: 'specialty', tagName: 'SELECT', value: '', dataset: {}, style: {} }],
    ['departmentId', { id: 'departmentId', tagName: 'SELECT', value: '', dataset: {}, style: {} }],
    ['persona', { id: 'persona', tagName: 'INPUT', value: '', dataset: {}, style: {} }],
    ['skin', { id: 'skin', tagName: 'INPUT', value: '', dataset: {}, style: {} }],
    ['model.provider', { id: 'model.provider', tagName: 'SELECT', value: '', dataset: {}, style: {} }],
    ['model.modelId', { id: 'model.modelId', tagName: 'INPUT', value: '', dataset: {}, style: {} }],
    ['model.tier', { id: 'model.tier', tagName: 'SELECT', value: '', dataset: {}, style: {} }],
    ['model.reasoningEffort', { id: 'model.reasoningEffort', tagName: 'SELECT', value: '', dataset: {}, style: {} }],
    ['approvalMode', { id: 'approvalMode', tagName: 'SELECT', value: '', dataset: {}, style: {} }],
    ['executionProfile', { id: 'executionProfile', tagName: 'SELECT', value: '', dataset: {}, style: {} }],
    ['skills', { id: 'skills', tagName: 'INPUT', value: '', dataset: {}, style: {} }],
    ['budget.runCapUsd', { id: 'budget.runCapUsd', tagName: 'INPUT', value: '', dataset: {}, style: {} }],
    ['budget.agentDailyCapUsd', { id: 'budget.agentDailyCapUsd', tagName: 'INPUT', value: '', dataset: {}, style: {} }],
    ['budget.globalDailyCapUsd', { id: 'budget.globalDailyCapUsd', tagName: 'INPUT', value: '', dataset: {}, style: {} }]
  ]);

  const container = makeEl('ui');
  const panel = makeEl('agent-panel');
  const listEl = makeEl('agents-list');
  const emptyEl = makeEl('agents-empty');
  const countEl = makeEl('agents-count');
  const msgEl = makeEl('agents-msg');
  const formMsgEl = makeEl('agents-form-msg');
  const detailEl = makeEl('agents-detail');
  const formEl = makeEl('agents-form');
  const specialtySel = makeEl('agents-specialty');
  const departmentSel = makeEl('agents-department');
  const statusSel = makeEl('agents-status');
  const qInput = makeEl('agents-q');
  const addBtn = makeEl('agents-add');
  const refreshBtn = makeEl('agents-refresh');
  const searchBtn = makeEl('agents-search');
  const cancelBtn = makeEl('agents-form-cancel');

  const selectorMap = {
    '#agents-list': listEl, '#agents-empty': emptyEl, '#agents-count': countEl,
    '#agents-msg': msgEl, '#agents-form-msg': formMsgEl, '#agents-detail': detailEl,
    '#agents-form': formEl, '#agents-specialty': specialtySel, '#agents-department': departmentSel,
    '#agents-status': statusSel, '#agents-q': qInput, '#agents-add': addBtn,
    '#agents-refresh': refreshBtn, '#agents-search': searchBtn, '#agents-form-cancel': cancelBtn
  };

  function makeEl(id) {
    const el = {
      id, _children: [], _html: '', _style: {}, _attrs: {}, _listeners: new Map(),
      _value: '', tagName: 'DIV', className: '', style: {}, innerHTML: '',
      textContent: '', value: '', dataset: {}, _named: new Map(),
      appendChild(child) { this._children.push(child); return child; },
      querySelector(sel) { return selectorMap[sel] || null; },
      querySelectorAll() { return []; },
      addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, new Set());
        this._listeners.get(type).add(fn);
      },
      setAttribute() {},
      reset() {},
      scrollIntoView() {}
    };
    el.style = el;
    el.style.display = el.style.display || '';
    return el;
  }

  formEl.elements = new Proxy({}, {
    get(_, name) { return formNamed.get(name) || null; }
  });

  const doc = {
    getElementById(id) {
      const byId = new Map([
        ['ui', container], ['agent-panel', panel], ['agents-list', listEl],
        ['agents-empty', emptyEl], ['agents-count', countEl], ['agents-msg', msgEl],
        ['agents-form-msg', formMsgEl], ['agents-detail', detailEl], ['agents-form', formEl],
        ['agents-specialty', specialtySel], ['agents-department', departmentSel],
        ['agents-status', statusSel], ['agents-q', qInput]
      ]);
      return byId.get(id) || null;
    },
    createElement() { return makeEl('el'); },
    body: makeEl('body')
  };
  return { doc, container, panel, listEl, emptyEl, countEl, msgEl, formMsgEl, detailEl, formEl, formNamed };
}

describe('AgentManager exports', () => {
  it('exports roster-derived specialty, department and provider lists', async () => {
    const mod = await import('../app/agent-management.js');
    assert.ok(Array.isArray(mod.AGENT_SPECIALTIES));
    assert.ok(mod.AGENT_SPECIALTIES.includes('engineer'));
    assert.ok(mod.AGENT_SPECIALTIES.includes('researcher'));
    assert.ok(Array.isArray(mod.AGENT_DEPARTMENTS));
    assert.ok(mod.AGENT_DEPARTMENTS.includes('factory'));
    assert.ok(Array.isArray(mod.AGENT_PROVIDERS));
    assert.ok(mod.AGENT_PROVIDERS.includes('openrouter'));
    assert.ok(mod.AgentManager);
  });
});

describe('AgentManager', () => {
  let realDocument, realFetch, realConfirm;
  let dom, fetchCalls, fetchHandlers;

  beforeEach(() => {
    realDocument = globalThis.document;
    realFetch = globalThis.fetch;
    realConfirm = globalThis.confirm;
    dom = createMockDocument();
    globalThis.document = dom.doc;

    fetchCalls = [];
    fetchHandlers = new Map();
    globalThis.fetch = async (url, opts) => {
      fetchCalls.push({ url: String(url), opts: opts || {} });
      const handler = fetchHandlers.get(String(url));
      if (handler) return handler(opts || {});
      if (String(url).includes('/api/agents')) {
        return new Response(JSON.stringify({ agents: [] }), {
          status: 200, headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({ error: 'not handled' }), { status: 404 });
    };
  });

  afterEach(() => {
    globalThis.document = realDocument;
    globalThis.fetch = realFetch;
    globalThis.confirm = realConfirm;
    bus.removeAllListeners();
  });

  const importManager = async () => {
    const mod = await import('../app/agent-management.js');
    return new mod.AgentManager({ containerId: 'ui' });
  };

  it('constructs and appends panel to container', async () => {
    const mgr = await importManager();
    assert.ok(mgr.el);
    assert.strictEqual(mgr.el.id, 'agent-panel');
    assert.ok(mgr.container);
    assert.strictEqual(mgr.agents.length, 0);
    assert.strictEqual(mgr._editingId, null);
    assert.strictEqual(mgr._viewingId, null);
  });

  it('toggle shows and hides the panel', async () => {
    const mgr = await importManager();
    mgr.el.style.display = 'none';
    mgr.toggle();
    assert.strictEqual(mgr.el.style.display, 'block');
    mgr.toggle();
    assert.strictEqual(mgr.el.style.display, 'none');
  });

  it('validate rejects missing name on create', async () => {
    const { AgentManager } = await import('../app/agent-management.js');
    const mgr = Object.create(AgentManager.prototype);
    const errors = mgr.validate({ specialty: 'engineer', model: { provider: 'openrouter', modelId: 'x' } }, true);
    assert.ok(errors.some((e) => e.includes('Name')));
  });

  it('validate rejects specialty not from roster', async () => {
    const { AgentManager } = await import('../app/agent-management.js');
    const mgr = Object.create(AgentManager.prototype);
    const errors = mgr.validate({
      name: 'X', specialty: 'wizard', model: { provider: 'openrouter', modelId: 'x' }
    }, true);
    assert.ok(errors.some((e) => e.includes('Specialty')));
  });

  it('validate rejects invalid provider', async () => {
    const { AgentManager } = await import('../app/agent-management.js');
    const mgr = Object.create(AgentManager.prototype);
    const errors = mgr.validate({
      name: 'X', specialty: 'engineer', model: { provider: 'nope', modelId: 'x' }
    }, true);
    assert.ok(errors.some((e) => e.includes('provider')));
  });

  it('validate rejects missing model id on create', async () => {
    const { AgentManager } = await import('../app/agent-management.js');
    const mgr = Object.create(AgentManager.prototype);
    const errors = mgr.validate({
      name: 'X', specialty: 'engineer', model: { provider: 'openrouter', modelId: '' }
    }, true);
    assert.ok(errors.some((e) => e.includes('Model ID')));
  });

  it('validate rejects negative budget and daily over global cap', async () => {
    const { AgentManager } = await import('../app/agent-management.js');
    const mgr = Object.create(AgentManager.prototype);
    let errors = mgr.validate({
      name: 'X', specialty: 'engineer', model: { provider: 'openrouter', modelId: 'x' },
      budget: { runCapUsd: -1 }
    }, true);
    assert.ok(errors.some((e) => e.includes('runCapUsd')));
    errors = mgr.validate({
      name: 'X', specialty: 'engineer', model: { provider: 'openrouter', modelId: 'x' },
      budget: { agentDailyCapUsd: 100, globalDailyCapUsd: 10 }
    }, true);
    assert.ok(errors.some((e) => e.includes('daily cap')));
  });

  it('validate accepts a fully valid agent (create and update)', async () => {
    const { AgentManager } = await import('../app/agent-management.js');
    const mgr = Object.create(AgentManager.prototype);
    assert.strictEqual(mgr.validate({
      name: 'ULTROD', specialty: 'chief',
      model: { provider: 'openrouter', modelId: 'anthropic/claude-3.5-sonnet' },
      budget: { runCapUsd: 10, agentDailyCapUsd: 50, globalDailyCapUsd: 200 }
    }, true).length, 0);
    assert.strictEqual(mgr.validate({ specialty: 'engineer' }, false).length, 0);
  });

  it('fetchAgents lists agents, renders rows and emits agent.list.fetched', async () => {
    let emitted = null;
    bus.on('agent.list.fetched', (e) => { emitted = e; });

    fetchHandlers.set('http://localhost:8787/api/agents?', () =>
      new Response(JSON.stringify({ agents: [
        { id: 'agent-1', name: 'ULTROD', specialty: 'chief', departmentId: 'command',
          model: { provider: 'openrouter', modelId: 'anthropic/claude-3.5-sonnet' },
          state: 'idle', budget: { runCapUsd: 10, agentDailyCapUsd: 50, globalDailyCapUsd: 200 } },
        { id: 'agent-2', name: 'NOVA', specialty: 'researcher', departmentId: 'research',
          model: { provider: 'openrouter', modelId: 'anthropic/claude-3.5-sonnet' },
          state: 'running', budget: { runCapUsd: 5, agentDailyCapUsd: 25, globalDailyCapUsd: 100 } }
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const mgr = await importManager();
    await mgr.fetchAgents();

    assert.strictEqual(mgr.agents.length, 2);
    const listHtml = mgr.el.querySelector('#agents-list').innerHTML;
    assert.ok(listHtml.includes('ULTROD'));
    assert.ok(listHtml.includes('NOVA'));
    assert.ok(fetchCalls.some((c) => c.url === 'http://localhost:8787/api/agents?'));
    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'agent.list.fetched');
    assert.strictEqual(emitted.detail.agents.length, 2);
  });

  it('fetchAgents sends filters as query params', async () => {
    const mgr = await importManager();
    mgr.filters = { specialty: 'engineer', department: '', status: '', q: 'forge' };
    await mgr.fetchAgents();
    const called = fetchCalls[fetchCalls.length - 1].url;
    assert.ok(called.includes('specialty=engineer') || called.includes('q=forge'), `unexpected url: ${called}`);
  });

  it('fetchAgents handles unreachable sidecar and emits error', async () => {
    let emitted = null;
    bus.on('agent.list.fetched', (e) => { emitted = e; });
    fetchHandlers.set('http://localhost:8787/api/agents?', () => { throw new TypeError('network down'); });

    const mgr = await importManager();
    await mgr.fetchAgents();

    assert.strictEqual(mgr.agents.length, 0);
    assert.ok(emitted);
    assert.strictEqual(emitted.detail.error, 'network down');
  });

  it('createAgent posts to sidecar, emits agent.created and refreshes', async () => {
    let createdEmitted = null;
    bus.on('agent.created', (e) => { createdEmitted = e; });

    fetchHandlers.set('http://localhost:8787/api/agents', (opts) => {
      const input = JSON.parse(opts.body);
      return new Response(JSON.stringify({
        id: 'agent-new-1', name: input.name, specialty: input.specialty, createdAt: Date.now()
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    });
    fetchHandlers.set('http://localhost:8787/api/agents?', () =>
      new Response(JSON.stringify({ agents: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const mgr = await importManager();
    const created = await mgr.createAgent({
      name: 'TEST AGENT', specialty: 'engineer',
      model: { provider: 'openrouter', modelId: 'anthropic/claude-3.5-sonnet' },
      budget: { runCapUsd: 5, agentDailyCapUsd: 25, globalDailyCapUsd: 100 }
    });

    const postCall = fetchCalls.find((c) => c.opts.method === 'POST');
    assert.ok(postCall);
    assert.strictEqual(JSON.parse(postCall.opts.body).name, 'TEST AGENT');
    assert.strictEqual(created.id, 'agent-new-1');
    assert.ok(createdEmitted);
    assert.strictEqual(createdEmitted.detail.agent.name, 'TEST AGENT');
  });

  it('createAgent throws on validation failure without calling the API', async () => {
    const mgr = await importManager();
    await assert.rejects(
      mgr.createAgent({ specialty: 'nope', model: { provider: 'openrouter', modelId: '' } }),
      /Name/
    );
    assert.strictEqual(fetchCalls.filter((c) => c.opts.method === 'POST').length, 0);
  });

  it('updateAgent puts to sidecar and emits agent.updated', async () => {
    let updatedEmitted = null;
    bus.on('agent.updated', (e) => { updatedEmitted = e; });

    const mgr = await importManager();
    mgr.agents = [{ id: 'agent-1', name: 'OLD', specialty: 'engineer', departmentId: 'factory', model: {}, budget: {} }];
    fetchHandlers.set('http://localhost:8787/api/agents/agent-1', (opts) => {
      const patch = JSON.parse(opts.body);
      return new Response(JSON.stringify({ agent: { id: 'agent-1', name: patch.name || 'OLD', specialty: patch.specialty } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    fetchHandlers.set('http://localhost:8787/api/agents?', () =>
      new Response(JSON.stringify({ agents: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const updated = await mgr.updateAgent('agent-1', { name: 'NEW NAME' });
    const putCall = fetchCalls.find((c) => c.opts.method === 'PUT');
    assert.ok(putCall);
    assert.strictEqual(putCall.url, 'http://localhost:8787/api/agents/agent-1');
    assert.strictEqual(updated.name, 'NEW NAME');
    assert.ok(updatedEmitted);
    assert.strictEqual(updatedEmitted.detail.agent.name, 'NEW NAME');
  });

  it('deleteAgent deletes from sidecar and emits agent.deleted (confirm mocked)', async () => {
    let deletedEmitted = null;
    bus.on('agent.deleted', (e) => { deletedEmitted = e; });
    globalThis.confirm = () => true;

    const mgr = await importManager();
    mgr.agents = [{ id: 'agent-1', name: 'TO DELETE', specialty: 'writer' }];
    fetchHandlers.set('http://localhost:8787/api/agents/agent-1', () =>
      new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    fetchHandlers.set('http://localhost:8787/api/agents?', () =>
      new Response(JSON.stringify({ agents: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const ok = await mgr.deleteAgent('agent-1');
    const delCall = fetchCalls.find((c) => c.opts.method === 'DELETE');
    assert.ok(delCall);
    assert.strictEqual(ok, true);
    assert.ok(deletedEmitted);
    assert.strictEqual(deletedEmitted.detail.agent.name, 'TO DELETE');
    assert.strictEqual(mgr._viewingId, null);
  });

  it('deleteAgent aborts when user cancels confirm', async () => {
    globalThis.confirm = () => false;
    const mgr = await importManager();
    mgr.agents = [{ id: 'agent-1', name: 'TO DELETE', specialty: 'writer' }];
    const ok = await mgr.deleteAgent('agent-1');
    assert.strictEqual(ok, false);
    assert.strictEqual(fetchCalls.filter((c) => c.opts.method === 'DELETE').length, 0);
  });

  it('select emits agent.selected and shows detail view', async () => {
    let selectedEmitted = null;
    bus.on('agent.selected', (e) => { selectedEmitted = e; });

    const mgr = await importManager();
    mgr.agents = [{ id: 'agent-1', name: 'SELECTED', specialty: 'marketer', model: {}, budget: {} }];
    mgr._select('agent-1');

    assert.strictEqual(mgr._viewingId, 'agent-1');
    assert.ok(selectedEmitted);
    assert.strictEqual(selectedEmitted.detail.agent.name, 'SELECTED');
    assert.strictEqual(mgr.el.querySelector('#agents-detail').style.display, 'block');
    mgr._closeDetail();
    assert.strictEqual(mgr.el.querySelector('#agents-detail').style.display, 'none');
  });
});
