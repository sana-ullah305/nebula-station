/*
 * NEBULA STATION — app/command-center.js
 * Command Center dashboard — unified home view aggregating every live
 * metric the sidecar exposes: agents, costs, revenue, tasks, health.
 *
 * All figures come from real sidecar state (GET /api/* endpoints) or the
 * shared U.bus (SSE sidecar events). Nothing here is simulated.
 *
 * Revenue and profit: T028/T029 (revenue ledger, per-factory P&L) are
 * blocked on the Etsy/Printify connector credentials (T017/T018). Until
 * verified revenue exists, revenue shows $0.00 with a "no verified
 * revenue" note and profit is not reported — revenue is never invented.
 *
 * Publishes command-center.refreshed and command-center.error on U.bus.
 *
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { bus } from './bus.js';

const API_BASE = 'http://localhost:8787';
const REFRESH_MS = 30000;

const STATUS_CLASS = {
  running: 'badge-accent',
  completed: 'badge-ok',
  failed: 'badge-bad',
  paused: 'badge-warn',
  pending_approval: 'badge-warn',
  pending: 'badge-warn'
};

const CURRENCY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function escapeHtml(text) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return String(text == null ? '' : text).replace(/[&<>"']/g, (m) => map[m]);
}

function formatTime(timestamp) {
  if (!timestamp) return '—';
  return new Date(Number(timestamp)).toLocaleString([], {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}

function usd(dollars) {
  const value = Number(dollars) || 0;
  if (!Number.isFinite(value)) return '—';
  return CURRENCY.format(value);
}

function statusClass(status) {
  return STATUS_CLASS[String(status || '').toLowerCase()] || 'badge-muted';
}

/**
 * CommandCenter — owns the Command Center dashboard (home view).
 *
 * Aggregates live sidecar state on refresh():
 *   GET /api/agents              — agent roster
 *   GET /api/metrics             — system-wide KPI totals
 *   GET /api/metrics/agents      — per-agent performance KPIs
 *   GET /api/tasks               — workflow runs (tasks)
 *   GET /api/deliverables        — deliverables (pending count)
 *   GET /api/approvals           — approvals (awaiting-owner count)
 *   GET /api/notifications       — notifications (unread)
 *   GET /api/providers           — provider health
 *   GET /api/providers/cost      — tracked operational spend (usage receipts)
 *   GET /api/factories           — factories
 *   GET /api/workflows           — registered workflows
 *
 * Every endpoint is fetched independently and degrades gracefully: if one
 * source is unavailable its card shows a notice instead of failing the
 * whole board. Reacts to U.bus events from the SSE sidecar stream so the
 * board stays live as agents run, tasks complete and notifications arrive.
 */
export class CommandCenter {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);

    this.state = {
      agents: [],
      agentKpis: [],
      systemKpis: {},
      tasks: [],
      deliverables: [],
      approvals: [],
      notifications: [],
      unread: 0,
      providers: [],
      costSummary: {},
      factories: [],
      workflows: [],
      sseConnected: false,
      lastUpdated: null,
      error: null,
      warnings: []
    };

    this.refreshing = false;
    this._timer = null;

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this._wireBus();

    // Best-effort initial load; the board degrades gracefully if the
    // sidecar is not reachable yet.
    this.refresh();
  }

  /* ---------------------------------------------------------------- public */

  /** Show/hide the panel. Refreshes when shown. */
  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) {
      this.refresh();
      this._startAutoRefresh();
    } else {
      this._stopAutoRefresh();
    }
    return this;
  }

  /** Refresh every dashboard metric from the sidecar. Each endpoint is
   *  fetched independently so one unavailable source degrades its card
   *  instead of failing the whole board. */
  async refresh() {
    if (this.refreshing) return;
    this.refreshing = true;
    this.state.warnings = [];
    try {
      await Promise.all([
        this._fetchAgents(),
        this._fetchSystemKpis(),
        this._fetchAgentKpis(),
        this._fetchTasks(),
        this._fetchPendingDeliverables(),
        this._fetchPendingApprovals(),
        this._fetchNotifications(),
        this._fetchProviders(),
        this._fetchCost(),
        this._fetchFactories(),
        this._fetchWorkflows()
      ]);
      this.state.error = null;
      this.state.lastUpdated = Date.now();
    } catch (err) {
      // Total failure (should be rare since each endpoint catches its own
      // errors); surface it in-panel.
      this.state.error = err.message;
    } finally {
      this.refreshing = false;
    }
    this._render();
    bus.emit('command-center.refreshed', this.summary());
  }

  /** Read-only snapshot of the derived dashboard metrics. */
  summary() {
    const {
      agents, agentKpis, systemKpis, tasks, deliverables,
      approvals, costSummary, providers
    } = this.state;
    const totalAgents = agents.length;
    const activeAgents = agentKpis.filter((k) => (k.kpis?.totalTasks || 0) > 0).length;
    const idleAgents = totalAgents - activeAgents;
    const failedAgents = agentKpis.filter((k) => (k.kpis?.tasksFailed || 0) > 0).length;
    const awaitingApproval = approvals.filter((a) => a.status === 'pending').length;
    const runningWorkflows = tasks.filter((t) => t.status === 'running').length;
    const completedTasks = Number(systemKpis.tasksCompleted || 0);
    const failedTasks = Number(systemKpis.tasksFailed || 0);
    const pendingDeliverables = deliverables.filter((d) => d.status === 'pending').length;
    const spend = Number(costSummary.totalCost || 0);
    return {
      totalAgents,
      activeAgents,
      idleAgents,
      failedAgents,
      awaitingApproval,
      runningWorkflows,
      completedTasks,
      failedTasks,
      pendingDeliverables,
      spendUsd: spend,
      byProvider: { ...(costSummary.byProvider || {}) },
      byModel: { ...(costSummary.byModel || {}) },
      sseConnected: this.state.sseConnected,
      unread: this.state.unread,
      healthy: Boolean(this.state.sseConnected && providers.length > 0),
      lastUpdated: this.state.lastUpdated
    };
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'command-center-panel';
    panel.className = 'panel command-center-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.setAttribute('aria-label', 'Command Center dashboard');
    panel.innerHTML = `
      <div class="cc-titlebar">
        <div class="cc-title">COMMAND CENTER</div>
        <div class="cc-actions">
          <button id="cc-refresh" class="btn btn-sm" title="Refresh dashboard">↻</button>
          <span id="cc-updated" class="cc-sub">data: —</span>
        </div>
      </div>
      <div id="cc-msg" class="msg" style="display:none"></div>
      <div id="cc-kpis" class="kpi-strip"></div>
      <div class="cc-grid">
        <div class="cc-section">
          <div class="cc-section-header"><div class="cc-section-title">Agents</div></div>
          <div class="cc-section-body" id="cc-agents"></div>
        </div>
        <div class="cc-section">
          <div class="cc-section-header"><div class="cc-section-title">Tasks &amp; Workflows</div></div>
          <div class="cc-section-body" id="cc-tasks"></div>
        </div>
        <div class="cc-section">
          <div class="cc-section-header"><div class="cc-section-title">Operational Costs</div></div>
          <div class="cc-section-body" id="cc-costs"></div>
        </div>
        <div class="cc-section">
          <div class="cc-section-header"><div class="cc-section-title">Revenue &amp; Profit</div></div>
          <div class="cc-section-body" id="cc-revenue"></div>
        </div>
        <div class="cc-section cc-wide">
          <div class="cc-section-header"><div class="cc-section-title">Agent Performance</div></div>
          <div class="cc-section-body" id="cc-agent-performance"></div>
        </div>
        <div class="cc-section">
          <div class="cc-section-header"><div class="cc-section-title">Business Performance</div></div>
          <div class="cc-section-body" id="cc-business"></div>
        </div>
        <div class="cc-section cc-wide">
          <div class="cc-section-header"><div class="cc-section-title">Recent Activities</div></div>
          <div class="cc-section-body" id="cc-activities"></div>
        </div>
        <div class="cc-section">
          <div class="cc-section-header"><div class="cc-section-title">Notifications</div></div>
          <div class="cc-section-body" id="cc-notifications"></div>
        </div>
        <div class="cc-section">
          <div class="cc-section-header"><div class="cc-section-title">System Health</div></div>
          <div class="cc-section-body" id="cc-health"></div>
        </div>
      </div>
      <div id="cc-warnings" class="cc-warnings" style="display:none"></div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const el = this.el;
    el.querySelector('#cc-refresh').addEventListener('click', () => this.refresh());
  }

  _wireBus() {
    // SSE connection lifecycle drives system health live.
    bus.on('sse.connected', () => { this.state.sseConnected = true; this._renderHealth(); });
    bus.on('sse.disconnected', () => { this.state.sseConnected = false; this._renderHealth(); });

    // Roster changes re-derive agent counts.
    bus.on('agent.created', () => this.refresh());
    bus.on('agent.updated', () => this.refresh());
    bus.on('agent.deleted', () => this.refresh());

    // Notification stream updates incrementally (avoid refetching on every
    // message) and in full on dismissal.
    bus.on('notification.created', (e) => {
      const n = e?.detail?.notification;
      if (n) {
        this.state.notifications.unshift(n);
        if (!n.read) this.state.unread += 1;
        this._renderNotifications();
        bus.emit('command-center.refreshed', this.summary());
      }
    });
    bus.on('notification.dismissed', (e) => {
      const n = e?.detail?.notification;
      if (n && n.id) {
        this.state.notifications = this.state.notifications.filter((x) => x.id !== n.id);
        this.state.unread = this.state.notifications.filter((x) => !x.read).length;
        this._renderNotifications();
        bus.emit('command-center.refreshed', this.summary());
      }
    });

    // Approval and deliverable events change counted metrics.
    bus.on('approval.pending', () => this.refresh());
    bus.on('approval.approved', () => this.refresh());
    bus.on('approval.rejected', () => this.refresh());
    bus.on('deliverable.list.fetched', () => this.refresh());

    // Provider health/cost changes refresh costs and health.
    bus.on('provider.notify', () => this.refresh());

    // Station-wide errors surface on the board.
    bus.on('system.error', () => {
      this.state.error = 'system error reported by sidecar';
      this._render();
    });
  }

  /* ---------------------------------------------------------------- data fetching */

  async _getJSON(path) {
    const res = await fetch(`${this.apiBase}${path}`);
    if (!res.ok) throw new Error(`${path} HTTP ${res.status}`);
    return res.json();
  }

  _warn(source, message) {
    this.state.warnings.push({ source, message });
  }

  async _fetchAgents() {
    try {
      const { agents = [] } = await this._getJSON('/api/agents');
      this.state.agents = Array.isArray(agents) ? agents : [];
    } catch (e) {
      this._warn('agents', e.message);
    }
  }

  async _fetchSystemKpis() {
    try {
      const { metrics = {} } = await this._getJSON('/api/metrics');
      this.state.systemKpis = metrics;
    } catch (e) {
      this._warn('system metrics', e.message);
    }
  }

  async _fetchAgentKpis() {
    try {
      const { agents = [] } = await this._getJSON('/api/metrics/agents');
      this.state.agentKpis = Array.isArray(agents) ? agents : [];
    } catch (e) {
      this._warn('agent metrics', e.message);
    }
  }

  async _fetchTasks() {
    try {
      const { tasks = [] } = await this._getJSON('/api/tasks');
      this.state.tasks = Array.isArray(tasks) ? tasks : [];
    } catch (e) {
      this._warn('tasks', e.message);
    }
  }

  async _fetchPendingDeliverables() {
    try {
      const { deliverables = [] } = await this._getJSON('/api/deliverables?status=pending');
      this.state.deliverables = Array.isArray(deliverables) ? deliverables : [];
    } catch (e) {
      this._warn('deliverables', e.message);
    }
  }

  async _fetchPendingApprovals() {
    try {
      const { approvals = [] } = await this._getJSON('/api/approvals?status=pending');
      this.state.approvals = Array.isArray(approvals) ? approvals : [];
    } catch (e) {
      this._warn('approvals', e.message);
    }
  }

  async _fetchNotifications() {
    try {
      const { notifications = [], unread } = await this._getJSON('/api/notifications?unread=true&limit=10');
      this.state.notifications = Array.isArray(notifications) ? notifications : [];
      this.state.unread = Number.isFinite(Number(unread)) ? Number(unread)
        : this.state.notifications.filter((n) => !n.read).length;
    } catch (e) {
      this._warn('notifications', e.message);
    }
  }

  async _fetchProviders() {
    try {
      const { providers = [] } = await this._getJSON('/api/providers');
      this.state.providers = Array.isArray(providers) ? providers : [];
    } catch (e) {
      this._warn('providers', e.message);
    }
  }

  async _fetchCost() {
    try {
      // GET /api/providers/cost returns the summary object directly:
      // { totalCost, totalInputTokens, totalOutputTokens, totalTokens,
      //   count, byProvider, byModel } — real tracked spend from usage
      //   receipts. The sidecar exposes aggregated spend only; there is no
      //   per-period (today/month) cost endpoint yet (T028/T029 blocked).
      const summary = await this._getJSON('/api/providers/cost');
      this.state.costSummary = summary && typeof summary === 'object' ? summary : {};
    } catch (e) {
      this._warn('cost', e.message);
    }
  }

  async _fetchFactories() {
    try {
      const { factories = [] } = await this._getJSON('/api/factories');
      this.state.factories = Array.isArray(factories) ? factories : [];
    } catch (e) {
      this._warn('factories', e.message);
    }
  }

  async _fetchWorkflows() {
    try {
      const { workflows = [] } = await this._getJSON('/api/workflows');
      this.state.workflows = Array.isArray(workflows) ? workflows : [];
    } catch (e) {
      this._warn('workflows', e.message);
    }
  }

  /* ---------------------------------------------------------------- rendering */

  _render() {
    this._renderKpis();
    this._renderAgents();
    this._renderTasks();
    this._renderCosts();
    this._renderRevenue();
    this._renderAgentPerformance();
    this._renderBusiness();
    this._renderActivities();
    this._renderNotifications();
    this._renderHealth();
    this._renderWarnings();
  }

  _renderKpis() {
    const s = this.summary();
    const el = this.el.querySelector('#cc-kpis');
    const updated = this.state.lastUpdated
      ? `data: ${formatTime(this.state.lastUpdated)}`
      : 'data: —';
    el.querySelector('#cc-updated').textContent = updated;

    const cards = [
      { label: 'Total agents', value: String(s.totalAgents), note: 'roster', key: 'agents' },
      { label: 'Active agents', value: String(s.activeAgents), note: 'with ≥1 task', color: s.activeAgents ? 'ok' : 'muted', key: 'active' },
      { label: 'Idle agents', value: String(s.idleAgents), note: 'no tasks yet', color: s.idleAgents ? 'warn' : 'ok', key: 'idle' },
      { label: 'Awaiting approval', value: String(s.awaitingApproval), note: 'approvals pending', color: s.awaitingApproval ? 'bad' : 'ok', key: 'approvals' },
      { label: 'Failed agents', value: String(s.failedAgents), note: '≥1 failed task', color: s.failedAgents ? 'bad' : 'ok', key: 'failed' },
      { label: 'Running workflows', value: String(s.runningWorkflows), note: 'in flight', color: s.runningWorkflows ? 'accent' : 'muted', key: 'running' },
      { label: 'Completed tasks', value: String(s.completedTasks), note: 'system-wide', color: 'ok', key: 'completed' },
      { label: 'Pending deliverables', value: String(s.pendingDeliverables), note: 'status: pending', color: s.pendingDeliverables ? 'warn' : 'ok', key: 'deliverables' },
      { label: 'Spend tracked', value: usd(s.spendUsd), note: 'usage receipts, all time', color: 'ok', key: 'spend' },
      { label: 'Revenue (verified)', value: '$0.00', note: 'no verified revenue', color: 'muted', key: 'revenue' },
      { label: 'System health', value: s.healthy ? 'healthy' : 'degraded', note: s.sseConnected ? 'SSE live' : 'SSE disconnected', color: s.healthy ? 'ok' : 'bad', key: 'health' }
    ];

    el.innerHTML = cards.map((c) => `
      <div class="kpi-card${c.color ? ' kpi-' + c.color : ''}">
        <div class="kpi-label">${escapeHtml(c.label)}</div>
        <div class="kpi-value">${escapeHtml(c.value)}</div>
        <div class="kpi-note">${escapeHtml(c.note)}</div>
      </div>
    `).join('');
  }

  _renderAgents() {
    const { agents } = this.state;
    const body = this.el.querySelector('#cc-agents');
    if (!agents.length) {
      body.innerHTML = '<div class="cc-empty">No agents in roster.</div>';
      return;
    }
    const rows = agents.slice(0, 10).map((a) => `
      <div class="cc-agent-row">
        <span class="cc-agent-name">${escapeHtml(a.name || '(unnamed)')}</span>
        <span class="cc-agent-meta">${escapeHtml(a.specialty || '—')}</span>
        <span class="cc-agent-dept">${escapeHtml(a.departmentId || '—')}</span>
      </div>
    `).join('');
    const more = agents.length > 10 ? `<div class="cc-empty">+${agents.length - 10} more agents</div>` : '';
    body.innerHTML = rows + more;
  }

  _renderTasks() {
    const { tasks } = this.state;
    const body = this.el.querySelector('#cc-tasks');
    const running = tasks.filter((t) => t.status === 'running').length;
    const completed = tasks.filter((t) => t.status === 'completed').length;
    const failed = tasks.filter((t) => t.status === 'failed').length;
    const paused = tasks.filter((t) => t.status === 'paused').length;
    body.innerHTML = `
      <div class="cc-metric-row"><span class="cc-metric-label">Running</span><span class="cc-metric-value cc-badge-${statusClass('running')}">${running}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Completed</span><span class="cc-metric-value cc-badge-${statusClass('completed')}">${completed}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Failed</span><span class="cc-metric-value cc-badge-${statusClass('failed')}">${failed}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Paused</span><span class="cc-metric-value cc-badge-${statusClass('paused')}">${paused}</span></div>
      <div class="cc-empty cc-note">Tasks are workflow runs from GET /api/tasks. Use Task Management for drill-down.</div>
    `;
  }

  _renderCosts() {
    const s = this.summary();
    const body = this.el.querySelector('#cc-costs');
    const byProvider = Object.entries(s.byProvider);
    const byModel = Object.entries(s.byModel);
    const breakdown = byProvider.length
      ? `<div class="cc-cost-breakdown"><div class="cc-breakdown-label">by provider</div>${byProvider.map(([p, c]) => `<div class="cc-breakdown-row"><span>${escapeHtml(p)}</span><span>${usd(c)}</span></div>`).join('')}</div>`
      : '<div class="cc-empty">No usage-receipt spend recorded yet.</div>';
    body.innerHTML = `
      <div class="cc-cost-cards">
        <div class="cc-cost-card">
          <div class="cc-cost-label">Tracked operational spend</div>
          <div class="cc-cost-value">${usd(s.spendUsd)}</div>
          <div class="cc-cost-note">all time · usage receipts (GET /api/providers/cost)</div>
        </div>
        <div class="cc-cost-card">
          <div class="cc-cost-label">Today's operational cost</div>
          <div class="cc-cost-value cc-cost-na">n/a</div>
          <div class="cc-cost-note">no per-period cost endpoint yet</div>
        </div>
        <div class="cc-cost-card">
          <div class="cc-cost-label">Monthly operational cost</div>
          <div class="cc-cost-value cc-cost-na">n/a</div>
          <div class="cc-cost-note">per-period split lands with T028/T029 (blocked)</div>
        </div>
      </div>
      ${breakdown}
      <div class="cc-empty cc-note">Today / monthly cost breakdown requires a per-period cost endpoint; the sidecar reports aggregated tracked spend only. Itemized revenue/P&L per factory is blocked (T028/T029, waiting on T017/T018 credentials).</div>
    `;
  }

  _renderRevenue() {
    const body = this.el.querySelector('#cc-revenue');
    body.innerHTML = `
      <div class="cc-revenue-card">
        <div class="cc-revenue-label">Revenue (verified integrations)</div>
        <div class="cc-revenue-value">$0.00</div>
        <div class="cc-revenue-note">No verified revenue yet — Etsy/Printify connectors (T017/T018) are blocked on developer credentials. Revenue is never invented; this stays $0.00 until a verified integration records sales.</div>
      </div>
      <div class="cc-revenue-card">
        <div class="cc-revenue-label">Profit / expenses</div>
        <div class="cc-revenue-value cc-revenue-na">n/a</div>
        <div class="cc-revenue-note">Expenses = tracked operational spend above. Profit cannot be determined with no revenue recorded (T029 blocked).</div>
      </div>
    `;
  }

  _renderAgentPerformance() {
    const { agents, agentKpis } = this.state;
    const body = this.el.querySelector('#cc-agent-performance');
    const byId = new Map(agents.map((a) => [a.id, a]));
    const rows = agentKpis
      .slice()
      .sort((a, b) => (b.totalTasks || 0) - (a.totalTasks || 0))
      .slice(0, 12)
      .map((k) => {
        const agent = byId.get(k.agentId) || {};
        const kp = k.kpis || {};
        const success = kp.totalTasks ? ((kp.tasksCompleted || 0) / kp.totalTasks * 100).toFixed(0) : '—';
        return `
          <tr>
            <td>${escapeHtml(agent.name || k.agentId || '—')}</td>
            <td>${escapeHtml(agent.specialty || '—')}</td>
            <td>${escapeHtml(agent.departmentId || '—')}</td>
            <td class="cc-num">${kp.totalTasks || 0}</td>
            <td class="cc-num">${kp.tasksCompleted || 0}</td>
            <td class="cc-num cc-fail">${kp.tasksFailed || 0}</td>
            <td class="cc-num">${success}%</td>
            <td class="cc-num">${usd(kp.totalCost)}</td>
            <td>${formatTime(kp.lastRunAt)}</td>
          </tr>
        `;
      }).join('');
    if (!rows) {
      body.innerHTML = '<div class="cc-empty">No agent performance data yet (GET /api/metrics/agents).</div>';
      return;
    }
    body.innerHTML = `
      <table class="cc-table">
        <thead>
          <tr>
            <th>Agent</th><th>Specialty</th><th>Dept</th>
            <th>Tasks</th><th>Completed</th><th>Failed</th>
            <th>Success</th><th>Cost</th><th>Last run</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="cc-empty cc-note">Active = agent with ≥1 tracked task. Cost and success rate from real run records (metrics store).</div>
    `;
  }

  _renderBusiness() {
    const { factories, workflows, tasks } = this.state;
    const body = this.el.querySelector('#cc-business');
    const running = tasks.filter((t) => t.status === 'running').length;
    const completed = tasks.filter((t) => t.status === 'completed').length;
    body.innerHTML = `
      <div class="cc-metric-row"><span class="cc-metric-label">Factories</span><span class="cc-metric-value">${factories.length}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Registered workflows</span><span class="cc-metric-value">${workflows.length}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Task runs (total)</span><span class="cc-metric-value">${tasks.length}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Running runs</span><span class="cc-metric-value cc-badge-${statusClass('running')}">${running}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Completed runs</span><span class="cc-metric-value cc-badge-${statusClass('completed')}">${completed}</span></div>
      <div class="cc-empty cc-note">Revenue/P&L per factory is blocked (T028/T029, waiting on T017/T018 credentials) — no factory revenue figures are shown until verified.</div>
    `;
  }

  _renderActivities() {
    const { tasks } = this.state;
    const body = this.el.querySelector('#cc-activities');
    const recent = tasks.slice(0, 8);
    if (!recent.length) {
      body.innerHTML = '<div class="cc-empty">No task runs yet.</div>';
      return;
    }
    const rows = recent.map((t) => `
      <div class="cc-activity-row">
        <span class="cc-activity-time">${formatTime(t.startedAt)}</span>
        <span class="cc-activity-name">${escapeHtml(t.workflowName || t.workflowId || t.id)}</span>
        <span class="cc-activity-badge cc-badge-${statusClass(t.status)}">${escapeHtml(t.status)}</span>
        <span class="cc-activity-cost">${usd(t.cost)}</span>
      </div>
    `).join('');
    body.innerHTML = rows;
  }

  _renderNotifications() {
    const { notifications, unread } = this.state;
    const body = this.el.querySelector('#cc-notifications');
    const header = `<div class="cc-note-row"><span class="cc-metric-label">Unread</span><span class="cc-metric-value cc-badge-${unread ? 'warn' : 'ok'}">${unread}</span></div>`;
    if (!notifications.length) {
      body.innerHTML = header + '<div class="cc-empty">No notifications.</div>';
      return;
    }
    const rows = notifications.slice(0, 6).map((n) => `
      <div class="cc-activity-row">
        <span class="cc-activity-time">${formatTime(n.createdAt)}</span>
        <span class="cc-activity-name">${escapeHtml(n.title || '(untitled)')}</span>
        <span class="cc-activity-badge cc-badge-${statusClass(n.type)}">${escapeHtml(String(n.type || '').toUpperCase())}</span>
        <span class="cc-activity-cost">${escapeHtml(n.sourceId || '')}</span>
      </div>
    `).join('');
    body.innerHTML = header + rows;
  }

  _renderHealth() {
    const s = this.summary();
    const body = this.el.querySelector('#cc-health');
    const sseDot = `<span class="dot ${s.sseConnected ? 'online' : ''}"></span>`;
    const healthyProviders = this.state.providers.filter((p) => p.health).length;
    body.innerHTML = `
      <div class="cc-metric-row"><span class="cc-metric-label">SSE sidecar stream</span><span class="cc-metric-value">${sseDot}${s.sseConnected ? 'live' : 'disconnected'}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Providers</span><span class="cc-metric-value">${this.state.providers.length}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Providers healthy</span><span class="cc-metric-value cc-badge-${healthyProviders === this.state.providers.length && this.state.providers.length ? 'ok' : 'warn'}">${healthyProviders} / ${this.state.providers.length}</span></div>
      <div class="cc-metric-row"><span class="cc-metric-label">Overall</span><span class="cc-metric-value cc-badge-${s.healthy ? 'ok' : 'bad'}">${s.healthy ? 'healthy' : 'degraded'}</span></div>
      <div class="cc-empty cc-note">Overall healthy = SSE stream live and at least one provider configured.</div>
    `;
  }

  _renderWarnings() {
    const el = this.el.querySelector('#cc-warnings');
    const { warnings, error } = this.state;
    if (!warnings.length && !error) {
      el.style.display = 'none';
      return;
    }
    const items = warnings.map((w) => `<div class="cc-warning"><span class="cc-warning-source">${escapeHtml(w.source)}:</span> ${escapeHtml(w.message)}</div>`).join('');
    const totalErr = error ? `<div class="cc-warning cc-warning-bad"><span class="cc-warning-source">board:</span> ${escapeHtml(error)}</div>` : '';
    el.innerHTML = totalErr + items;
    el.style.display = 'block';
  }

  /** Stop auto-refresh. For tests / teardown. Bus listeners are cleared by
   *  the test harness via bus.removeAllListeners(). */
  destroy() {
    this._stopAutoRefresh();
    return this;
  }

  /* ---------------------------------------------------------------- auto refresh */

  _startAutoRefresh() {
    this._stopAutoRefresh();
    this._timer = setInterval(() => this.refresh(), REFRESH_MS);
  }

  _stopAutoRefresh() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }
}
