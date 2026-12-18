/*
 * NEBULA STATION — app/deliverables.js
 * OUTBOX — Business deliverable browser: list, proposal, code and design
 * deliverables produced by agents across the station.
 * Talks to the sidecar deliverable API (GET /api/deliverables, GET /api/deliverables/:id)
 * and publishes deliverable.* events on U.bus.
 *
 * Renders a DOM panel over the CRT canvas, following the existing UI overlay
 * pattern (dark NEBULA palette, monospace, type/status badges, health dots)
 * used by Provider Management (app/providers.js) and Memory Explorer (app/memory.js).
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

/** Business deliverable types the OUTBOX surfaces (acceptance criteria: listing, proposal, code, design). */
export const OUTBOX_TYPES = ['listing', 'proposal', 'code', 'design'];

/** Deliverable lifecycle statuses (mirrors sidecar/deliverables/index.js DELIVERABLE_STATUS). */
export const OUTBOX_STATUS = {
  KEPT: 'kept',
  IMPLEMENTED: 'implemented',
  DISCARDED: 'discarded',
  FAILED: 'failed',
  PENDING: 'pending'
};

/**
 * DeliverableManager — owns the OUTBOX panel and its API calls.
 * Browse deliverables (list), filter by type (listing/proposal/code/design),
 * status and agent, and open a detail view of a single deliverable.
 */
export class DeliverableManager {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.deliverables = [];
    this.filters = { type: '', status: '', agentId: '', q: '' };
    this._viewingId = null;

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this.fetchDeliverables();
  }

  /* ---------------------------------------------------------------- public */

  /** Show/hide the panel. Refreshes the list when shown. */
  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) this.fetchDeliverables();
    return this;
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'outbox-panel';
    panel.className = 'panel outbox-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">OUTBOX</div>
        <div class="panel-actions">
          <button id="outbox-refresh" class="btn btn-sm" title="Refresh list">↻</button>
        </div>
      </div>
      <div id="outbox-msg" class="msg"></div>
      <div class="filter-bar">
        <div class="filter-row">
          <label>Type</label>
          <select id="outbox-type">
            <option value="">all</option>
            ${OUTBOX_TYPES.map(t => `<option value="${t}">${t}</option>`).join('')}
          </select>
        </div>
        <div class="filter-row">
          <label>Status</label>
          <select id="outbox-status">
            <option value="">all</option>
            <option value="kept">kept</option>
            <option value="implemented">implemented</option>
            <option value="pending">pending</option>
            <option value="failed">failed</option>
            <option value="discarded">discarded</option>
          </select>
        </div>
        <div class="filter-row">
          <label>Agent (agentId)</label>
          <input id="outbox-agent" placeholder="e.g. agent-1">
        </div>
        <div class="filter-row">
          <label>Search (q)</label>
          <input id="outbox-q" placeholder="title contains…">
        </div>
        <div class="filter-row filter-actions">
          <button id="outbox-search" class="btn btn-primary">Search</button>
        </div>
      </div>
      <div id="outbox-count" class="count"></div>
      <div id="outbox-empty" class="empty" style="display:none">No deliverables match the current filters.</div>
      <div id="outbox-list" class="outbox-list"></div>
      <div id="outbox-detail" class="detail" style="display:none"></div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const el = this.el;
    const searchBtn = el.querySelector('#outbox-search');
    const refreshBtn = el.querySelector('#outbox-refresh');

    const readFilters = () => {
      this.filters = {
        type: el.querySelector('#outbox-type').value,
        status: el.querySelector('#outbox-status').value,
        agentId: el.querySelector('#outbox-agent').value.trim(),
        q: el.querySelector('#outbox-q').value.trim()
      };
    };

    const doSearch = (e) => { if (e) e.preventDefault(); readFilters(); this.fetchDeliverables(); };

    searchBtn.addEventListener('click', doSearch);
    refreshBtn.addEventListener('click', doSearch);

    el.querySelectorAll('#outbox-agent, #outbox-q').forEach((input) => {
      input.addEventListener('keypress', (e) => { if (e.key === 'Enter') doSearch(e); });
    });

    el.querySelector('#outbox-type').addEventListener('change', doSearch);
    el.querySelector('#outbox-status').addEventListener('change', doSearch);

    // Delegated row actions: View / close detail.
    el.querySelector('#outbox-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const id = btn.dataset.deliverableId;
      if (btn.dataset.action === 'view') this._viewDeliverable(id);
      else if (btn.dataset.action === 'close-detail') this._closeDetail();
    });

    el.querySelector('#outbox-detail').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn && btn.dataset.action === 'close-detail') this._closeDetail();
    });
  }

  /* ---------------------------------------------------------------- data */

  async fetchDeliverables() {
    const list = this.el.querySelector('#outbox-list');
    const empty = this.el.querySelector('#outbox-empty');
    const count = this.el.querySelector('#outbox-count');
    list.innerHTML = '';
    empty.style.display = 'none';

    const params = new URLSearchParams();
    if (this.filters.type) params.set('type', this.filters.type);
    if (this.filters.status) params.set('status', this.filters.status);
    if (this.filters.agentId) params.set('agentId', this.filters.agentId);
    if (this.filters.q) params.set('q', this.filters.q);

    try {
      const res = await fetch(`${this.apiBase}/api/deliverables?${params}`);
      if (!res.ok) throw new Error(`Deliverable list failed (${res.status})`);
      const data = await res.json();
      this.deliverables = Array.isArray(data.deliverables) ? data.deliverables : [];
      count.textContent = `${this.deliverables.length} deliverable${this.deliverables.length === 1 ? '' : 's'}`;
      this._renderList();
      this._notify(`Loaded ${this.deliverables.length} deliverable${this.deliverables.length === 1 ? '' : 's'}`, 'ok');
      bus.emit('deliverable.list.fetched', {
        deliverables: this.deliverables,
        count: this.deliverables.length,
        filters: { ...this.filters }
      });
    } catch (e) {
      this._notify(`Sidecar unreachable at ${this.apiBase}`, 'bad');
      empty.style.display = 'block';
      console.warn('[NEBULA STATION] DeliverableManager: failed to list deliverables', e);
      bus.emit('deliverable.error', { error: e.message, filters: { ...this.filters } });
    }
  }

  async _viewDeliverable(id) {
    try {
      const res = await fetch(`${this.apiBase}/api/deliverables/${encodeURIComponent(id)}`);
      if (!res.ok) {
        if (res.status === 404) throw new Error('Deliverable not found');
        throw new Error(`Deliverable read failed (${res.status})`);
      }
      const data = await res.json();
      const record = data.deliverable;
      this._viewingId = id;
      const detail = this.el.querySelector('#outbox-detail');
      const typeBadge = this._typeBadgeHtml(record.type);
      const statusBadge = this._statusBadgeHtml(record.status);
      const created = record.createdAt ? new Date(record.createdAt).toISOString().slice(0, 16).replace('T', ' ') : '—';
      detail.innerHTML = `
        <div class="detail-header">
          <div class="detail-title">Deliverable ${this._escapeHtml(record.id)}</div>
          <button class="btn btn-sm" data-action="close-detail">Close</button>
        </div>
        <div class="detail-body">
          <div class="detail-field">${typeBadge} ${statusBadge}</div>
          <div class="detail-field"><strong>Title:</strong> ${this._escapeHtml(record.title)}</div>
          <div class="detail-field"><strong>Type:</strong> ${this._escapeHtml(record.type)}</div>
          <div class="detail-field"><strong>Status:</strong> ${this._escapeHtml(record.status)}</div>
          <div class="detail-field"><strong>Agent:</strong> ${this._escapeHtml(record.agentId || '—')}</div>
          ${record.runId ? `<div class="detail-field"><strong>Run:</strong> ${this._escapeHtml(record.runId)}</div>` : ''}
          <div class="detail-field"><strong>Created:</strong> ${created}</div>
          ${record.filePath ? `<div class="detail-field"><strong>Path:</strong> ${this._escapeHtml(record.filePath)}</div>` : ''}
          <div class="detail-field"><strong>Content:</strong> <pre>${this._escapeHtml(String(record.content || ''))}</pre></div>
        </div>
      `;
      detail.style.display = 'block';
      detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      bus.emit('deliverable.viewed', { deliverable: record });
    } catch (e) {
      this._notify(`View failed: ${e.message}`, 'bad');
      bus.emit('deliverable.error', { error: e.message, id });
    }
  }

  _closeDetail() {
    this.el.querySelector('#outbox-detail').style.display = 'none';
    this._viewingId = null;
  }

  /* ---------------------------------------------------------------- rendering */

  _renderList() {
    const list = this.el.querySelector('#outbox-list');
    const empty = this.el.querySelector('#outbox-empty');
    const count = this.el.querySelector('#outbox-count');
    count.textContent = `${this.deliverables.length} deliverable${this.deliverables.length === 1 ? '' : 's'}`;
    if (!this.deliverables || this.deliverables.length === 0) {
      list.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';
    list.innerHTML = this.deliverables.map((d) => this._rowHtml(d)).join('');
  }

  _rowHtml(d) {
    const idShort = (d.id || '').slice(-6);
    const created = d.createdAt ? new Date(d.createdAt).toISOString().slice(0, 16).replace('T', ' ') : '—';
    const title = this._escapeHtml(String(d.title || '(untitled)'));
    const type = d.type || 'document';
    const status = d.status || 'pending';
    const agent = this._escapeHtml(String(d.agentId || '—'));
    return `
      <div class="outbox-row">
        <div class="outbox-info">
          ${this._typeBadgeHtml(type)}
          ${this._statusBadgeHtml(status)}
          <div class="outbox-title">${title}</div>
          <div class="outbox-meta">
            <span class="meta-item">type: ${this._escapeHtml(String(type))}</span>
            <span class="meta-item">agent: ${agent}</span>
            <span class="meta-item">id …${idShort}</span>
            <span class="meta-item">created ${created}</span>
          </div>
        </div>
        <div class="outbox-actions">
          <button class="btn btn-sm" data-action="view" data-deliverable-id="${this._escapeHtml(String(d.id))}" title="View deliverable">View</button>
        </div>
      </div>
    `;
  }

  _typeBadgeHtml(type) {
    const cls = `type-${this._typeClass(type)}`;
    return `<span class="badge ${cls}">${this._escapeHtml(String(type))}</span>`;
  }

  _statusBadgeHtml(status) {
    const cls = `status-${this._statusClass(status)}`;
    return `<span class="badge ${cls}">${this._escapeHtml(String(status))}</span>`;
  }

  _typeClass(type) {
    const map = { listing: 'accent', proposal: 'warn', code: 'ok', design: 'muted', document: 'muted', report: 'muted', artifact: 'muted' };
    return map[type] || 'muted';
  }

  _statusClass(status) {
    const map = { kept: 'ok', implemented: 'accent', pending: 'warn', failed: 'bad', discarded: 'muted' };
    return map[status] || 'muted';
  }

  /* ---------------------------------------------------------------- notifications */

  _escapeHtml(text) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return String(text).replace(/[&<>"']/g, (m) => map[m]);
  }

  _notify(message, kind = 'ok') {
    const msg = this.el.querySelector('#outbox-msg');
    msg.textContent = message;
    msg.className = `msg ${kind}`;
    msg.style.display = 'block';
    setTimeout(() => { msg.style.display = 'none'; }, 4000);
  }
}

/** Expose for console debugging. */
if (typeof window !== 'undefined') {
  window.__NEBULA_OUTBOX__ = window.__NEBULA_OUTBOX__ || {};
  window.__NEBULA_OUTBOX__.manager = null;
}
