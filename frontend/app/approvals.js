/*
 * NEBULA STATION — app/approvals.js
 * Approvals Queue: pending consent cards, decision history and grant policies.
 *
 * Reads real consent/grant state from the sidecar (GET /api/approvals,
 * GET /api/grants) and mutates it via POST /api/approvals/:id/approve|reject
 * and POST /api/grants/grant|revoke. Every approval represents a real consent
 * decision tracked by the sidecar's 4-tier consent ladder
 * (sidecar/permissions.js); no simulated approvals are shown.
 *
 * Publishes approval.* and grant.* events on the shared U.bus and reacts to
 * the same events arriving over the SSE stream for real-time updates.
 *
 * Renders a DOM panel over the CRT canvas, following the existing UI overlay
 * pattern (dark NEBULA palette, monospace, type/status badges) used by
 * Provider Management (app/providers.js), Memory Explorer (app/memory.js),
 * OUTBOX (app/deliverables.js) and Task Management (app/tasks.js).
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
 * all copies or substantial portions of the Software.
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

export const APPROVAL_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected'
};

export const APPROVAL_TYPE = {
  CONSENT: 'consent',
  DELIVERABLE: 'deliverable',
  GRANT: 'grant'
};

const TABS = ['pending', 'history', 'policies'];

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

function statusClass(status) {
  switch (status) {
    case APPROVAL_STATUS.PENDING: return 'status-warn';
    case APPROVAL_STATUS.APPROVED: return 'status-ok';
    case APPROVAL_STATUS.REJECTED: return 'status-bad';
    default: return 'status-muted';
  }
}

function typeClass(type) {
  switch (type) {
    case APPROVAL_TYPE.CONSENT: return 'type-accent';
    case APPROVAL_TYPE.DELIVERABLE: return 'type-ok';
    case APPROVAL_TYPE.GRANT: return 'type-warn';
    default: return 'type-muted';
  }
}

/**
 * ApprovalQueue — owns the Approvals Queue panel and its API calls.
 *
 * Three tabs:
 *   Pending   — real-time approval cards (tool consent requests, deliverable
 *               approvals, capability grant decisions) with approve/reject.
 *   History   — past approvals with actor, reason and timestamp.
 *   Policies  — standing consent grants (view, grant, revoke).
 *
 * Every approval/grant is real sidecar state; nothing here is simulated.
 */
export class ApprovalQueue {
  constructor({ containerId = 'ui', apiBase = API_BASE, actor = 'owner' } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.actor = actor;
    this.approvals = [];
    this.history = [];
    this.grants = [];
    this._tab = 'pending';

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this._showTab(this._tab);
    this.refresh(); // best effort; failures are surfaced in-panel

    // Real-time: react to consent/grant decisions arriving over SSE.
    bus.on('approval.pending', () => this.refresh());
    bus.on('approval.approved', () => this.refresh());
    bus.on('approval.rejected', () => this.refresh());
    bus.on('grant.updated', () => this.refreshGrants());
  }

  /* ---------------------------------------------------------------- public */

  /** Show/hide the panel. Refreshes when shown. */
  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) {
      this._tab = 'pending';
      this._showTab(this._tab);
      this.refresh();
    }
    return this;
  }

  /** Switch to a tab and refresh its data. */
  showTab(tab) {
    if (!TABS.includes(tab)) return this;
    this._tab = tab;
    this._showTab(tab);
    this.refresh();
    return this;
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'approvals-panel';
    panel.className = 'panel approvals-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">APPROVALS</div>
        <div class="panel-actions">
          <label class="actor-label">actor <input id="approvals-actor" class="actor-input" value="${escapeHtml(this.actor)}"></label>
          <button id="approvals-refresh" class="btn btn-sm" title="Refresh">↻</button>
        </div>
      </div>
      <div id="approvals-msg" class="msg"></div>
      <div class="tab-bar">
        ${TABS.map(t => `<button class="tab-btn${t === this._tab ? ' active' : ''}" data-tab="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
      </div>
      <div id="approvals-pending" class="tab-section${this._tab === 'pending' ? '' : ' hidden'}">
        <div id="approvals-pending-count" class="count"></div>
        <div id="approvals-pending-empty" class="empty" style="display:none">No pending approvals.</div>
        <div id="approvals-pending-list" class="approval-list"></div>
      </div>
      <div id="approvals-history" class="tab-section hidden">
        <div id="approvals-history-count" class="count"></div>
        <div id="approvals-history-empty" class="empty" style="display:none">No past approvals.</div>
        <div id="approvals-history-list" class="approval-list"></div>
      </div>
      <div id="approvals-policies" class="tab-section hidden">
        <div class="filter-bar">
          <div class="filter-row">
            <label>Grant capability</label>
            <input id="approvals-grant-cap" placeholder="e.g. cabinet:write">
          </div>
          <div class="filter-row">
            <label>Scope</label>
            <input id="approvals-grant-scope" placeholder="e.g. write">
          </div>
          <div class="filter-row filter-actions">
            <button id="approvals-grant-btn" class="btn btn-primary btn-sm">Grant</button>
          </div>
        </div>
        <div id="approvals-policies-count" class="count"></div>
        <div id="approvals-policies-empty" class="empty" style="display:none">No standing grants.</div>
        <div id="approvals-policies-list" class="grant-list"></div>
      </div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const el = this.el;
    const refreshBtn = el.querySelector('#approvals-refresh');
    const actorInput = el.querySelector('#approvals-actor');
    refreshBtn.addEventListener('click', () => this.refresh());
    actorInput.addEventListener('change', (e) => { this.actor = e.target.value.trim() || 'owner'; });

    // Tab switching (delegated).
    el.querySelector('.tab-bar').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tab]');
      if (btn) this.showTab(btn.dataset.tab);
    });

    // Pending list actions: approve / reject (delegated).
    el.querySelector('#approvals-pending-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const id = btn.dataset.approvalId;
      const action = btn.dataset.action; // 'approve' | 'reject'
      const row = btn.closest('.approval-row');
      const reasonInput = row && row.querySelector('.approval-reason');
      const reason = reasonInput ? reasonInput.value.trim() : '';
      if (action === 'approve') this.approve(id, reason);
      else if (action === 'reject') this.reject(id, reason);
    });

    // Policies: grant / revoke (delegated).
    el.querySelector('#approvals-policies-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      if (btn.dataset.action === 'revoke') {
        this.revokeGrant(btn.dataset.capability, btn.dataset.scope);
      }
    });
    el.querySelector('#approvals-grant-btn').addEventListener('click', async (e) => {
      e.preventDefault();
      const cap = el.querySelector('#approvals-grant-cap').value.trim();
      const scope = el.querySelector('#approvals-grant-scope').value.trim();
      if (!cap || !scope) { this._notify('capability and scope are required', 'bad'); return; }
      await this.grant(cap, scope);
    });
  }

  /* ---------------------------------------------------------------- data */

  async refresh() {
    await this.fetchApprovals();
    await this.fetchGrants();
  }

  async refreshGrants() {
    await this.fetchGrants();
  }

  /** Fetch pending approvals + history and render the active tab. */
  async fetchApprovals() {
    const pendingList = this.el.querySelector('#approvals-pending-list');
    const pendingEmpty = this.el.querySelector('#approvals-pending-empty');
    const pendingCount = this.el.querySelector('#approvals-pending-count');
    const historyList = this.el.querySelector('#approvals-history-list');
    const historyEmpty = this.el.querySelector('#approvals-history-empty');
    const historyCount = this.el.querySelector('#approvals-history-count');
    pendingList.innerHTML = '';
    historyList.innerHTML = '';
    pendingEmpty.style.display = 'none';
    historyEmpty.style.display = 'none';

    try {
      const res = await fetch(`${this.apiBase}/api/approvals?status=pending`);
      if (!res.ok) throw new Error(`Approval list failed (${res.status})`);
      const data = await res.json();
      this.approvals = Array.isArray(data.approvals) ? data.approvals : [];
      pendingCount.textContent = `${this.approvals.length} pending approval${this.approvals.length === 1 ? '' : 's'}`;
      this._renderPending();
      if (this.approvals.length === 0) pendingEmpty.style.display = 'block';
      bus.emit('approval.list.fetched', { approvals: this.approvals });
    } catch (e) {
      this._notify(`Sidecar unreachable at ${this.apiBase}`, 'bad');
      pendingList.innerHTML = '';
      pendingEmpty.style.display = 'block';
      pendingCount.textContent = '0 pending approvals';
      console.warn('[NEBULA STATION] ApprovalQueue: failed to list approvals', e);
      bus.emit('approval.list.fetched', { approvals: [], error: e.message });
    }

    try {
      const res = await fetch(`${this.apiBase}/api/approvals`);
      if (!res.ok) throw new Error(`Approval history failed (${res.status})`);
      const data = await res.json();
      const all = Array.isArray(data.approvals) ? data.approvals : [];
      this.history = all.filter((a) => a.status !== APPROVAL_STATUS.PENDING);
      historyCount.textContent = `${this.history.length} past approval${this.history.length === 1 ? '' : 's'}`;
      this._renderHistory();
      if (this.history.length === 0) historyEmpty.style.display = 'block';
      if (this._tab === 'history') bus.emit('approval.history.fetched', { approvals: this.history });
    } catch (e) {
      historyList.innerHTML = '';
      historyEmpty.style.display = 'block';
      historyCount.textContent = '0 past approvals';
      console.warn('[NEBULA STATION] ApprovalQueue: failed to load history', e);
    }
  }

  /** Fetch standing grants and render the policies tab. */
  async fetchGrants() {
    const listEl = this.el.querySelector('#approvals-policies-list');
    const empty = this.el.querySelector('#approvals-policies-empty');
    const count = this.el.querySelector('#approvals-policies-count');
    listEl.innerHTML = '';
    empty.style.display = 'none';

    try {
      const res = await fetch(`${this.apiBase}/api/grants`);
      if (!res.ok) throw new Error(`Grants list failed (${res.status})`);
      const data = await res.json();
      this.grants = Array.isArray(data.grants) ? data.grants : [];
      count.textContent = `${this.grants.length} standing grant${this.grants.length === 1 ? '' : 's'}`;
      this._renderGrants();
      if (this.grants.length === 0) empty.style.display = 'block';
      bus.emit('grant.list.fetched', { grants: this.grants });
    } catch (e) {
      this._notify(`Sidecar unreachable at ${this.apiBase}`, 'bad');
      listEl.innerHTML = '';
      empty.style.display = 'block';
      count.textContent = '0 standing grants';
      console.warn('[NEBULA STATION] ApprovalQueue: failed to list grants', e);
      bus.emit('grant.list.fetched', { grants: [], error: e.message });
    }
  }

  /* ---------------------------------------------------------------- actions */

  /** Approve a pending approval (POST /api/approvals/:id/approve). */
  async approve(id, reason = '') {
    const actor = this._actor();
    try {
      const res = await fetch(`${this.apiBase}/api/approvals/${id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor, reason })
      });
      if (!res.ok) throw new Error(`Approve failed (${res.status})`);
      const data = await res.json();
      this._notify(`Approved ${escapeHtml(data.approval?.capability || id)}:${escapeHtml(data.approval?.scope || '')}`, 'ok');
      bus.emit('approval.approved', { approval: data.approval, actor, reason });
      await this.refresh();
      return data.approval;
    } catch (e) {
      this._notify(`Approve failed: ${e.message}`, 'bad');
      bus.emit('approval.error', { id, action: 'approve', error: e.message });
      console.warn('[NEBULA STATION] ApprovalQueue: approve failed', e);
      throw e;
    }
  }

  /** Reject a pending approval (POST /api/approvals/:id/reject). */
  async reject(id, reason = '') {
    const actor = this._actor();
    try {
      const res = await fetch(`${this.apiBase}/api/approvals/${id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor, reason })
      });
      if (!res.ok) throw new Error(`Reject failed (${res.status})`);
      const data = await res.json();
      this._notify(`Rejected ${escapeHtml(data.approval?.capability || id)}:${escapeHtml(data.approval?.scope || '')}`, 'ok');
      bus.emit('approval.rejected', { approval: data.approval, actor, reason });
      await this.refresh();
      return data.approval;
    } catch (e) {
      this._notify(`Reject failed: ${e.message}`, 'bad');
      bus.emit('approval.error', { id, action: 'reject', error: e.message });
      console.warn('[NEBULA STATION] ApprovalQueue: reject failed', e);
      throw e;
    }
  }

  /** Create a standing consent grant (POST /api/grants/grant). */
  async grant(capability, scope, provenance = 'commander') {
    try {
      const res = await fetch(`${this.apiBase}/api/grants/grant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capability, scope, provenance: this._actor() })
      });
      if (!res.ok) throw new Error(`Grant failed (${res.status})`);
      const data = await res.json();
      this._notify(`Granted ${escapeHtml(capability)}:${escapeHtml(scope)}`, 'ok');
      bus.emit('grant.updated', { action: 'grant', capability, scope, provenance });
      await this.fetchGrants();
      return data;
    } catch (e) {
      this._notify(`Grant failed: ${e.message}`, 'bad');
      bus.emit('grant.error', { capability, scope, error: e.message });
      console.warn('[NEBULA STATION] ApprovalQueue: grant failed', e);
      throw e;
    }
  }

  /** Revoke a standing consent grant (POST /api/grants/revoke). */
  async revokeGrant(capability, scope) {
    try {
      const res = await fetch(`${this.apiBase}/api/grants/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capability, scope })
      });
      if (!res.ok) throw new Error(`Revoke failed (${res.status})`);
      await res.json();
      this._notify(`Revoked ${escapeHtml(capability)}:${escapeHtml(scope)}`, 'ok');
      bus.emit('grant.updated', { action: 'revoke', capability, scope });
      await this.fetchGrants();
      return true;
    } catch (e) {
      this._notify(`Revoke failed: ${e.message}`, 'bad');
      bus.emit('grant.error', { capability, scope, error: e.message });
      console.warn('[NEBULA STATION] ApprovalQueue: revoke failed', e);
      throw e;
    }
  }

  /* ---------------------------------------------------------------- rendering */

  _showTab(tab) {
    TABS.forEach((t) => {
      const section = this.el.querySelector(`#approvals-${t}`);
      const btn = this.el.querySelector(`.tab-btn[data-tab="${t}"]`);
      if (section) section.style.display = t === tab ? '' : 'none';
      if (btn) btn.className = `tab-btn${t === tab ? ' active' : ''}`;
    });
    if (tab === 'pending') this._renderPending();
    else if (tab === 'history') this._renderHistory();
    else if (tab === 'policies') this._renderGrants();
  }

  _renderPending() {
    const list = this.el.querySelector('#approvals-pending-list');
    list.innerHTML = '';
    for (const a of this.approvals) {
      const row = document.createElement('div');
      row.className = 'approval-row';
      row.dataset.approvalId = a.id;
      row.innerHTML = `
        <div class="approval-info">
          <div class="approval-meta">
            <span class="badge ${typeClass(a.type)}">${escapeHtml(a.type)}</span>
            <span class="badge ${statusClass(a.status)}">${escapeHtml(a.status)}</span>
          </div>
          <div class="approval-title">${escapeHtml(a.capability)}:${escapeHtml(a.scope)}</div>
          <div class="approval-meta">
            <span class="meta-item"><strong>agent:</strong> ${escapeHtml(a.agentId)}</span>
            <span class="meta-item"><strong>created:</strong> ${formatTime(a.createdAt)}</span>
            ${a.args ? `<span class="meta-item"><strong>args:</strong> ${escapeHtml(JSON.stringify(a.args)).slice(0, 120)}</span>` : ''}
          </div>
        </div>
        <div class="approval-actions">
          <input type="text" class="approval-reason" placeholder="reason…">
          <div class="approval-actions-group">
            <button class="btn btn-sm btn-primary" data-action="approve" data-approval-id="${escapeHtml(a.id)}">Approve</button>
            <button class="btn btn-sm btn-danger" data-action="reject" data-approval-id="${escapeHtml(a.id)}">Reject</button>
          </div>
        </div>
      `;
      list.appendChild(row);
    }
  }

  _renderHistory() {
    const list = this.el.querySelector('#approvals-history-list');
    list.innerHTML = '';
    for (const a of this.history) {
      const row = document.createElement('div');
      row.className = 'approval-row';
      row.innerHTML = `
        <div class="approval-info">
          <div class="approval-meta">
            <span class="badge ${typeClass(a.type)}">${escapeHtml(a.type)}</span>
            <span class="badge ${statusClass(a.status)}">${escapeHtml(a.status)}</span>
          </div>
          <div class="approval-title">${escapeHtml(a.capability)}:${escapeHtml(a.scope)}</div>
          <div class="approval-meta">
            <span class="meta-item"><strong>agent:</strong> ${escapeHtml(a.agentId)}</span>
            <span class="meta-item"><strong>actor:</strong> ${escapeHtml(a.actor || '—')}</span>
            <span class="meta-item"><strong>decided:</strong> ${formatTime(a.decidedAt)}</span>
            ${a.reason ? `<span class="meta-item"><strong>reason:</strong> ${escapeHtml(a.reason)}</span>` : ''}
          </div>
        </div>
        <div class="approval-actions">
          <div class="approval-actions-group">
            <span class="decision">${a.status === APPROVAL_STATUS.APPROVED ? 'approved' : 'rejected'}</span>
          </div>
        </div>
      `;
      list.appendChild(row);
    }
  }

  _renderGrants() {
    const list = this.el.querySelector('#approvals-policies-list');
    list.innerHTML = '';
    for (const g of this.grants) {
      const row = document.createElement('div');
      row.className = 'grant-row';
      row.innerHTML = `
        <div class="grant-info">
          <div class="grant-title">${escapeHtml(g.dangerKey || g.capability)}:${escapeHtml(g.scope || '')}</div>
          <div class="grant-meta">
            <span class="meta-item"><strong>provenance:</strong> ${escapeHtml(g.provenance || '—')}</span>
            <span class="meta-item"><strong>permanent:</strong> ${g.permanent ? 'yes' : 'no'}</span>
            <span class="meta-item"><strong>granted:</strong> ${formatTime(g.grantedAt)}</span>
          </div>
        </div>
        <div class="grant-actions">
          <button class="btn btn-sm btn-danger" data-action="revoke" data-capability="${escapeHtml(g.dangerKey || g.capability)}" data-scope="${escapeHtml(g.scope || '')}">Revoke</button>
        </div>
      `;
      list.appendChild(row);
    }
  }

  /* ---------------------------------------------------------------- helpers */

  _actor() {
    return this.actor || 'owner';
  }

  _notify(message, kind = 'ok') {
    const msg = this.el.querySelector('#approvals-msg');
    if (!msg) return;
    msg.textContent = message;
    msg.className = `msg ${kind === 'bad' ? 'bad' : 'ok'}`;
    msg.style.display = 'block';
    setTimeout(() => { msg.style.display = 'none'; }, 2500);
  }
}
