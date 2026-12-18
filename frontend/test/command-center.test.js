/**
 * @fileoverview Unit tests for NEBULA STATION Command Center dashboard.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { bus } from '../app/bus.js';

// --- minimal DOM mock so CommandCenter can construct its panel ---

function makeEl() {
  let _inner = '';
  const el = {
    _children: [],
    _style: {},
    _attrs: {},
    _listeners: new Map(),
    tagName: 'DIV',
    id: '',
    className: '',
    style: {},
    get innerHTML() { return _inner; },
    set innerHTML(v) { _inner = String(v); el.textContent = String(v).replace(/<[^>]*>/g, ' '); },
    get textContent() { return el._text || ''; },
    set textContent(v) { el._text = String(v); },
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
const byId = {};
const bySel = {};

const ids = [
  'command-center-panel', 'cc-kpis', 'cc-updated', 'cc-agents', 'cc-tasks',
  'cc-costs', 'cc-revenue', 'cc-agent-performance', 'cc-business',
  'cc-activities', 'cc-notifications', 'cc-health', 'cc-warnings', 'cc-refresh'
];
for (const id of ids) {
  const el = makeEl();
  el.id = id;
  byId[id] = el;
  byId[`#${id}`] = el;
}

const doc = {
  getElementById(id) { return byId[id] || null; },
  createElement(tag) { return makeEl(); },
  body: makeEl()
};

const now = Date.now();

describe('CommandCenter exports', () => {
  it('exports CommandCenter class', async () => {
    const mod = await import('../app/command-center.js');
    assert.ok(mod.CommandCenter);
    assert.strictEqual(typeof mod.CommandCenter, 'function');
  });
});

describe('CommandCenter', () => {
  let realDocument, realFetch;
  let fetchCalls, fetchHandlers;

  beforeEach(() => {
    realDocument = globalThis.document;
    realFetch = globalThis.fetch;
    globalThis.document = doc;

    fetchCalls = [];
    fetchHandlers = new Map();
    globalThis.fetch = async (url, opts) => {
      fetchCalls.push({ url: String(url), opts });
      const handler = fetchHandlers.get(String(url));
      if (handler) return handler(url, opts);
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
  });

  afterEach(() => {
    globalThis.document = realDocument;
    globalThis.fetch = realFetch;
    bus.removeAllListeners();
  });

  async function makeCenter() {
    const { CommandCenter } = await import('../app/command-center.js');
    return new CommandCenter({ containerId: 'command-center-panel' });
  }

  // The constructor fetches best-effort; wait for that initial load to settle
  // before asserting rendered output or attaching bus listeners.
  async function settle(center) {
    while (center.refreshing || center.state.lastUpdated === null) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  function setEndpoints(handlers) {
    for (const [url, response] of Object.entries(handlers)) {
      fetchHandlers.set(`http://localhost:8787${url}`, () => response(url));
    }
  }

  const baseEndpoints = {
    '/api/agents': () => new Response(JSON.stringify({
      agents: [
        { id: 'a1', name: 'ULTROD', specialty: 'Chief Operating Agent', departmentId: 'bridge', model: {} },
        { id: 'a2', name: 'NOVA', specialty: 'Research Agent', departmentId: 'research', model: {} }
      ]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/metrics': () => new Response(JSON.stringify({
      metrics: { totalTasks: 10, tasksCompleted: 7, tasksFailed: 2, tasksSkipped: 1, totalCost: 12.50, avgCostPerTask: 1.25, successRate: 0.7, failureRate: 0.2, agentCount: 2 }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/metrics/agents': () => new Response(JSON.stringify({
      agents: [
        {
          agent: { id: 'a1', name: 'ULTROD', specialty: 'Chief Operating Agent', departmentId: 'bridge' },
          kpis: { totalTasks: 6, tasksCompleted: 5, tasksFailed: 1, tasksSkipped: 0, totalCost: 7.50, avgCostPerTask: 1.25, successRate: 0.83, failureRate: 0.17, totalTurns: 12, avgTurnsPerTask: 2, lastRunAt: now }
        },
        {
          agent: { id: 'a2', name: 'NOVA', specialty: 'Research Agent', departmentId: 'research' },
          kpis: { totalTasks: 4, tasksCompleted: 2, tasksFailed: 1, tasksSkipped: 1, totalCost: 5.00, avgCostPerTask: 1.25, successRate: 0.5, failureRate: 0.25, totalTurns: 8, avgTurnsPerTask: 2, lastRunAt: now }
        }
      ]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/tasks': () => new Response(JSON.stringify({
      tasks: [
        { id: 't1', factoryId: 'f1', workflowId: 'wf-content', workflowName: 'Content Factory', status: 'running', agentId: 'a1', startedAt: now - 10000, completedAt: null, cost: 1.25 },
        { id: 't2', factoryId: 'f1', workflowId: 'wf-content', workflowName: 'Content Factory', status: 'completed', agentId: 'a2', startedAt: now - 20000, completedAt: now - 15000, cost: 2.50 },
        { id: 't3', factoryId: 'f2', workflowId: 'wf-soft', workflowName: 'Software Factory', status: 'failed', agentId: 'a1', startedAt: now - 30000, completedAt: now - 28000, cost: 0.75 }
      ],
      count: 3
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/deliverables?status=pending': () => new Response(JSON.stringify({
      deliverables: [{ id: 'd1', title: 'Draft listing', status: 'pending', agentId: 'a1' }],
      count: 1
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/approvals?status=pending': () => new Response(JSON.stringify({
      approvals: [{ id: 'v1', capability: 'compute:deliverable', scope: 'public', status: 'pending', agentId: 'a1' }],
      count: 1
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/notifications?unread=true&limit=10': () => new Response(JSON.stringify({
      notifications: [{ id: 'n1', type: 'task', title: 'Task completed', sourceId: 't2', read: false, dismissed: false, createdAt: now }],
      count: 1, unread: 1
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/providers': () => new Response(JSON.stringify({
      providers: [
        { id: 'p1', provider: 'openrouter', health: true, latencyMs: 120 },
        { id: 'p2', provider: 'ollama', health: false, latencyMs: null }
      ]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/providers/cost': () => new Response(JSON.stringify({
      totalCost: 42.50, totalInputTokens: 1000, totalOutputTokens: 500, totalTokens: 1500, count: 3,
      byProvider: { openrouter: 42.50 }, byModel: { 'claude-3-5-sonnet': 42.50 }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/factories': () => new Response(JSON.stringify({ factories: [{ id: 'f1', name: 'Content Factory' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    '/api/workflows': () => new Response(JSON.stringify({ workflows: [{ id: 'wf-content', name: 'Content Factory' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  };

  it('constructs and appends panel to container', async () => {
    const c = await makeCenter();
    assert.ok(c.el);
    assert.strictEqual(c.el.id, 'command-center-panel');
    assert.strictEqual(c.el.style.display, ''); // home view: visible by default
  });

  it('refresh fetches every dashboard endpoint and renders the summary', async () => {
    setEndpoints(baseEndpoints);
    const c = await makeCenter();
    c.container = { appendChild() {} };
    await settle(c);

    let emitted = null;
    bus.on('command-center.refreshed', (e) => { emitted = e; });
    await c.refresh();

    assert.ok(emitted, 'command-center.refreshed emitted');
    const s = emitted.detail;
    assert.strictEqual(s.totalAgents, 2);
    assert.strictEqual(s.activeAgents, 2);
    assert.strictEqual(s.idleAgents, 0);
    assert.strictEqual(s.awaitingApproval, 1);
    assert.strictEqual(s.failedAgents, 2);
    assert.strictEqual(s.runningWorkflows, 1);
    assert.strictEqual(s.completedTasks, 7);
    assert.strictEqual(s.pendingDeliverables, 1);
    assert.strictEqual(s.spendUsd, 42.50);
    assert.strictEqual(s.healthy, false); // no SSE connection in the test harness

    const agentsSection = c.el.querySelector('#cc-agents').textContent;
    const costsSection = c.el.querySelector('#cc-costs').textContent;
    const revenueSection = c.el.querySelector('#cc-revenue').textContent;
    assert.ok(agentsSection.includes('ULTROD'), 'agent name rendered');
    assert.ok(costsSection.includes('$42.50'), 'spend rendered');
    assert.ok(revenueSection.includes('$0.00'), 'revenue shown as $0.00');
    assert.ok(/no verified revenue/i.test(revenueSection), 'no verified revenue note present');

    assert.ok(fetchCalls.find((call) => call.url.includes('/api/metrics')), 'system metrics endpoint fetched');
    assert.ok(fetchCalls.find((call) => call.url.includes('/api/metrics/agents')), 'agent metrics endpoint fetched');
    assert.ok(fetchCalls.find((call) => call.url.includes('/api/providers/cost')), 'cost endpoint fetched');
    assert.ok(fetchCalls.find((call) => call.url.includes('/api/notifications?unread=true&limit=10')), 'notifications endpoint fetched');
  });

  it('reports no verified revenue and does not invent profit figures', async () => {
    setEndpoints(baseEndpoints);
    const c = await makeCenter();
    c.container = { appendChild() {} };
    await settle(c);

    const revenueEl = c.el.querySelector('#cc-revenue');
    assert.ok(revenueEl.textContent.includes('$0.00'), 'revenue is $0.00');
    assert.ok(/no verified revenue yet/i.test(revenueEl.textContent), 'no verified revenue note present');
    assert.ok(/no revenue recorded/i.test(revenueEl.textContent), 'profit not invented');
  });

  it('renders health as degraded when SSE disconnects', async () => {
    setEndpoints(baseEndpoints);
    const c = await makeCenter();
    c.container = { appendChild() {} };
    await settle(c);

    bus.emit('sse.disconnected');
    const health = c.el.querySelector('#cc-health');
    assert.ok(health.textContent.includes('disconnected'));
    assert.ok(health.textContent.includes('degraded'));

    bus.emit('sse.connected');
    assert.ok(health.textContent.includes('live'));
    assert.ok(health.textContent.includes('healthy'));
  });

  it('toggle hides and shows the panel, refreshing on show', async () => {
    setEndpoints(baseEndpoints);
    const c = await makeCenter();
    c.container = { appendChild() {} };
    await settle(c);
    const callsBefore = fetchCalls.length;

    c.toggle();
    assert.strictEqual(c.el.style.display, 'none');

    c.toggle();
    assert.strictEqual(c.el.style.display, 'block');
    assert.ok(fetchCalls.length > callsBefore, 'refresh re-fetched on show');

    c.toggle(); // hide again so the auto-refresh timer does not keep the process alive
    assert.strictEqual(c.el.style.display, 'none');
  });

  it('reacts to agent.created on the bus by refreshing', async () => {
    setEndpoints(baseEndpoints);
    const c = await makeCenter();
    c.container = { appendChild() {} };
    await settle(c);
    const callsBefore = fetchCalls.length;

    bus.emit('agent.created', { agent: { id: 'a3', name: 'PIXEL', specialty: 'Creative Director', departmentId: 'studio' } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(fetchCalls.length > callsBefore, 'bus event triggered refresh');
  });

  it('renders warnings when an endpoint fails, without failing the board', async () => {
    setEndpoints(baseEndpoints);
    fetchHandlers.set('http://localhost:8787/api/providers/cost', () =>
      new Response(JSON.stringify({ error: 'boom' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
    );
    const c = await makeCenter();
    c.container = { appendChild() {} };
    await settle(c);

    const warnings = c.el.querySelector('#cc-warnings');
    assert.ok(warnings.style.display !== 'none');
    assert.ok(warnings.textContent.includes('cost'));
    assert.ok(c.el.querySelector('#cc-revenue').textContent.includes('$0.00'), 'revenue still rendered despite cost failure');
    c.destroy();
  });
});
