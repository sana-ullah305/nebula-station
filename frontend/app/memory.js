/*
 * NEBULA STATION — app/memory.js
 * Memory Explorer UI: browse, search and filter agent memories across
 * org/department/project/stream scopes. Talks to the sidecar memory API
 * (GET /api/memory/search, POST /api/memory/write, GET /api/memory/:id)
 * and publishes memory.* events on U.bus.
 *
 * Renders a DOM panel over the CRT canvas, following the existing UI
 * overlay pattern (dark NEBULA palette, monospace, health dots, badges)
 * used by Provider Management (app/providers.js).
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

const MEMORY_SCOPES = ['org', 'department', 'project', 'stream'];
const MEMORY_KINDS = ['fact', 'procedure', 'preference', 'context', 'decision', 'artifact'];

/**
 * MemoryExplorer — owns the memory explorer panel and its API calls.
 * Browse memories (list), search by text (q), filter by agent (agentId /
 * statedBy), scope (org/department/project/stream), kind, min trust and
 * limit. Also supports writing new scope-enforced memories.
 */
export class MemoryExplorer {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.memories = [];
    this.filters = { agentId: '', q: '', scope: '', kind: '', minTrust: '', limit: '50' };
    this._agentsSeen = new Set();
    this._viewingId = null;

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this.fetchMemories();
  }

  /* ---------------------------------------------------------------- public */

  /** Show/hide the panel. Refreshes the list when shown. */
  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) this.fetchMemories();
    return this;
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'memory-panel';
    panel.className = 'panel memory-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">Memory Explorer</div>
        <div class="panel-actions">
          <button id="memory-refresh" class="btn btn-sm" title="Refresh list">↻</button>
        </div>
      </div>
      <div id="memory-msg" class="msg"></div>
      <div class="filter-bar">
        <div class="filter-row">
          <label>Search (q)</label>
          <input id="memory-q" placeholder="title or body contains…">
        </div>
        <div class="filter-row">
          <label>Agent (agentId)</label>
          <input id="memory-agent" placeholder="e.g. agent-1">
        </div>
        <div class="filter-row">
          <label>Scope</label>
          <select id="memory-scope">
            <option value="">all</option>
            ${MEMORY_SCOPES.map(s => `<option value="${s}">${s}</option>`).join('')}
          </select>
        </div>
        <div class="filter-row">
          <label>Kind</label>
          <select id="memory-kind">
            <option value="">all</option>
            ${MEMORY_KINDS.map(k => `<option value="${k}">${k}</option>`).join('')}
          </select>
        </div>
        <div class="filter-row">
          <label>Min trust</label>
          <input id="memory-mintrust" type="number" min="0" max="1" step="0.1" placeholder="0">
        </div>
        <div class="filter-row">
          <label>Limit</label>
          <input id="memory-limit" type="number" min="1" max="200" value="50">
        </div>
        <div class="filter-row filter-actions">
          <button id="memory-search" class="btn btn-primary">Search</button>
          <button id="memory-write" class="btn btn-sm">+ Write memory</button>
        </div>
      </div>
      <form id="memory-write-form" class="write-form" style="display:none">
        <div class="form-title">Write Memory (POST /api/memory/write)</div>
        <div class="form-row">
          <label>Agent (write context)</label>
          <input name="agentId" placeholder="agentId">
        </div>
        <div class="form-row">
          <label>Kind</label>
          <select name="kind">${MEMORY_KINDS.map(k => `<option value="${k}">${k}</option>`).join('')}</select>
        </div>
        <div class="form-row">
          <label>Scope</label>
          <select name="scope">${MEMORY_SCOPES.map(s => `<option value="${s}">${s}</option>`).join('')}</select>
        </div>
        <div class="form-row">
          <label>Title</label>
          <input name="title" placeholder="Memory title">
        </div>
        <div class="form-row">
          <label>Body</label>
          <input name="body" placeholder="Memory body">
        </div>
        <div class="form-row">
          <label>Department id</label>
          <input name="departmentId" placeholder="required for department scope">
        </div>
        <div class="form-row">
          <label>Project id</label>
          <input name="projectId" placeholder="required for project scope">
        </div>
        <div class="form-row">
          <label>Origin</label>
          <select name="origin">
            <option value="api">api</option>
            <option value="commander">commander</option>
            <option value="channel">channel</option>
            <option value="nightshift">nightshift</option>
            <option value="schedule">schedule</option>
          </select>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Write Memory</button>
          <button type="button" id="memory-write-cancel" class="btn btn-ghost">Cancel</button>
          <div id="memory-write-msg" class="msg"></div>
        </div>
      </form>
      <div id="memory-count" class="count"></div>
      <div id="memory-empty" class="empty" style="display:none">No memories match the current filters.</div>
      <div id="memory-list" class="memory-list"></div>
      <div id="memory-detail" class="detail" style="display:none"></div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const el = this.el;
    const searchBtn = el.querySelector('#memory-search');
    const refreshBtn = el.querySelector('#memory-refresh');
    const writeBtn = el.querySelector('#memory-write');
    const cancelBtn = el.querySelector('#memory-write-cancel');
    const form = el.querySelector('#memory-write-form');

    // Read current filter values from inputs on demand.
    const readFilters = () => {
      this.filters = {
        agentId: el.querySelector('#memory-agent').value.trim(),
        q: el.querySelector('#memory-q').value.trim(),
        scope: el.querySelector('#memory-scope').value,
        kind: el.querySelector('#memory-kind').value,
        minTrust: el.querySelector('#memory-mintrust').value.trim(),
        limit: el.querySelector('#memory-limit').value.trim() || '50'
      };
    };

    const doSearch = (e) => { if (e) e.preventDefault(); readFilters(); this.fetchMemories(); };
    searchBtn.addEventListener('click', doSearch);
    refreshBtn.addEventListener('click', doSearch);

    // Enter in any filter input triggers a search.
    el.querySelectorAll('#memory-q, #memory-agent, #memory-mintrust, #memory-limit').forEach((input) => {
      input.addEventListener('keypress', (e) => { if (e.key === 'Enter') doSearch(e); });
    });

    el.querySelector('#memory-scope').addEventListener('change', doSearch);
    el.querySelector('#memory-kind').addEventListener('change', doSearch);

    writeBtn.addEventListener('click', () => {
      const form = el.querySelector('#memory-write-form');
      form.style.display = form.style.display === 'none' ? 'block' : 'none';
      el.querySelector('#memory-write-msg').textContent = '';
    });
    cancelBtn.addEventListener('click', (e) => { e.preventDefault(); this._closeWriteForm(); });
    form.addEventListener('submit', (e) => this._saveWrite(e));

    // Delegated row actions: View / trust feedback / close detail.
    el.querySelector('#memory-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const id = btn.dataset.memoryId;
      if (btn.dataset.action === 'view') this._viewMemory(id);
      else if (btn.dataset.action === 'close-detail') this._closeDetail();
    });

    el.querySelector('#memory-detail').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn && btn.dataset.action === 'close-detail') this._closeDetail();
    });
  }

  /* ---------------------------------------------------------------- data */

  async fetchMemories() {
    const list = this.el.querySelector('#memory-list');
    const empty = this.el.querySelector('#memory-empty');
    list.innerHTML = '';
    empty.style.display = 'none';

    const params = new URLSearchParams();
    if (this.filters.agentId) params.set('agentId', this.filters.agentId);
    if (this.filters.q) params.set('q', this.filters.q);
    if (this.filters.scope) params.set('scope', this.filters.scope);
    if (this.filters.kind) params.set('kind', this.filters.kind);
    if (this.filters.minTrust !== '') params.set('minTrust', this.filters.minTrust);
    params.set('limit', this.filters.limit);

    try {
      const res = await fetch(`${this.apiBase}/api/memory/search?${params}`);
      if (!res.ok) throw new Error(`Memory search failed (${res.status})`);
      const data = await res.json();
      this.memories = Array.isArray(data.memories) ? data.memories : [];
      this.memories.forEach((m) => { if (m.statedBy) this._agentsSeen.add(m.statedBy); });
      this._renderList();
      this._notify(`Loaded ${this.memories.length} memory${this.memories.length === 1 ? '' : 's'}`, 'ok');
      bus.emit('memory.list.changed', { memories: this.memories, count: this.memories.length, filters: { ...this.filters } });
      bus.emit('memory.search', { filters: { ...this.filters }, count: this.memories.length });
    } catch (e) {
      this._notify(`Sidecar unreachable at ${this.apiBase}`, 'bad');
      empty.style.display = 'block';
      console.warn('[NEBULA STATION] MemoryExplorer: failed to list memories', e);
      bus.emit('memory.error', { error: e.message, filters: { ...this.filters } });
    }
  }

  async _viewMemory(id) {
    const agentId = this.el.querySelector('#memory-agent').value.trim() || undefined;
    try {
      const res = await fetch(`${this.apiBase}/api/memory/${encodeURIComponent(id)}?${agentId ? `agentId=${encodeURIComponent(agentId)}` : ''}`);
      if (!res.ok) {
        if (res.status === 404) throw new Error('Memory not found (or out of scope)');
        throw new Error(`Memory read failed (${res.status})`);
      }
      const data = await res.json();
      const record = data.memory;
      this._viewingId = id;
      const detail = this.el.querySelector('#memory-detail');
      detail.innerHTML = `
        <div class="detail-header">
          <div class="detail-title">Memory ${this._escapeHtml(record.id)}</div>
          <button class="btn btn-sm" data-action="close-detail">Close</button>
        </div>
        <div class="detail-body">
          <div class="detail-field"><strong>Kind:</strong> ${this._escapeHtml(record.kind)}</div>
          <div class="detail-field"><strong>Scope:</strong> ${this._escapeHtml(record.scope)} ${record.departmentId ? `• dept ${this._escapeHtml(record.departmentId)}` : ''} ${record.projectId ? `• project ${this._escapeHtml(record.projectId)}` : ''}</div>
          <div class="detail-field"><strong>Title:</strong> ${this._escapeHtml(record.title)}</div>
          <div class="detail-field"><strong>Body:</strong> <pre>${this._escapeHtml(record.body)}</pre></div>
          <div class="detail-field"><strong>Origin:</strong> ${this._escapeHtml(record.origin)}</div>
          <div class="detail-field"><strong>Stated by:</strong> ${this._escapeHtml(record.statedBy)}</div>
          <div class="detail-field"><strong>Trust:</strong> ${Number(record.trust || 0).toFixed(3)} • <strong>Use count:</strong> ${record.useCount} • <strong>Pinned:</strong> ${record.pinned ? 'yes' : 'no'}</div>
          <div class="detail-field"><strong>Created:</strong> ${new Date(record.createdAt || 0).toISOString()} • <strong>Distrust:</strong> ${record.distrust}</div>
        </div>
      `;
      detail.style.display = 'block';
      detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      bus.emit('memory.viewed', { memory: record });
    } catch (e) {
      this._notify(`View failed: ${e.message}`, 'bad');
      bus.emit('memory.error', { error: e.message, id });
    }
  }

  _closeDetail() {
    this.el.querySelector('#memory-detail').style.display = 'none';
    this._viewingId = null;
  }

  async _saveWrite(e) {
    e.preventDefault();
    const form = this.el.querySelector('#memory-write-form');
    const msg = this.el.querySelector('#memory-write-msg');
    const formData = new FormData(form);
    const record = {
      kind: formData.get('kind'),
      scope: formData.get('scope'),
      title: formData.get('title'),
      body: formData.get('body'),
      departmentId: formData.get('departmentId') || undefined,
      projectId: formData.get('projectId') || undefined,
      origin: formData.get('origin') || 'api'
    };
    const agentId = formData.get('agentId') || undefined;
    const body = { agentId, ...record };

    if (!body.title || !body.body) {
      this._showWriteMsg('Title and body are required', 'bad');
      return;
    }

    try {
      this._showWriteMsg('Writing memory…', 'ok');
      bus.emit('memory.write', { record: body });
      const res = await fetch(`${this.apiBase}/api/memory/write`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Write failed (${res.status})`);
      this._showWriteMsg('Memory written', 'ok');
      bus.emit('memory.written', { memory: data.memory });
      this._closeWriteForm();
      this.fetchMemories();
      return data.memory;
    } catch (err) {
      this._showWriteMsg(`Write failed: ${err.message}`, 'bad');
      bus.emit('memory.error', { error: err.message, op: 'write' });
      throw err;
    }
  }

  _closeWriteForm() {
    const form = this.el.querySelector('#memory-write-form');
    form.style.display = 'none';
    form.reset();
    this.el.querySelector('#memory-write-msg').textContent = '';
  }

  /* ---------------------------------------------------------------- rendering */

  _renderList() {
    const list = this.el.querySelector('#memory-list');
    const empty = this.el.querySelector('#memory-empty');
    const count = this.el.querySelector('#memory-count');
    count.textContent = `${this.memories.length} memory${this.memories.length === 1 ? '' : 's'}`;
    if (!this.memories || this.memories.length === 0) {
      list.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';
    list.innerHTML = this.memories.map((m) => this._rowHtml(m)).join('');
  }

  _rowHtml(m) {
    const trust = Number(m.trust || 0);
    const trustClass = trust >= 0.6 ? 'trust-ok' : trust >= 0.3 ? 'trust-warn' : 'trust-bad';
    const scopeClass = `scope-${this._scopeClass(m.scope)}`;
    const idShort = (m.id || '').slice(-6);
    const created = m.createdAt ? new Date(m.createdAt).toISOString().slice(0, 16).replace('T', ' ') : '—';
    const bodyPreview = this._escapeHtml(String(m.body || '')).slice(0, 120);
    const title = this._escapeHtml(String(m.title || '(untitled)'));
    const statedBy = m.statedBy ? this._escapeHtml(String(m.statedBy)) : '—';
    return `
      <div class="memory-row">
        <div class="memory-info">
          <span class="badge ${scopeClass}">${this._escapeHtml(String(m.scope || 'org'))}</span>
          <span class="badge kind-${this._kindClass(m.kind)}">${this._escapeHtml(String(m.kind))}</span>
          <div class="memory-title">${title}</div>
          <div class="memory-body">${bodyPreview}${bodyPreview.length >= 120 ? '&hellip;' : ''}</div>
          <div class="memory-meta">
            <span class="meta-item">agent: ${statedBy}</span>
            ${m.departmentId ? `<span class="meta-item">dept: ${this._escapeHtml(String(m.departmentId))}</span>` : ''}
            ${m.projectId ? `<span class="meta-item">project: ${this._escapeHtml(String(m.projectId))}</span>` : ''}
            <span class="meta-item">id …${idShort}</span>
            <span class="meta-item">created ${created}</span>
          </div>
        </div>
        <div class="memory-stats">
          <div class="trust"><span class="dot ${trustClass}" title="trust ${trust.toFixed(2)}"></span> <span class="trust-value">${trust.toFixed(2)}</span></div>
          <div class="use-count">uses ${m.useCount}</div>
          ${m.pinned ? '<div class="pinned">pinned</div>' : ''}
        </div>
        <div class="memory-actions">
          <button class="btn btn-sm" data-action="view" data-memory-id="${this._escapeHtml(String(m.id))}" title="View full record">View</button>
        </div>
      </div>
    `;
  }

  _scopeClass(scope) {
    const map = { org: 'ok', department: 'accent', project: 'warn', stream: 'muted' };
    return map[scope] || 'muted';
  }

  _kindClass(kind) {
    const map = {
      fact: 'ok', procedure: 'accent', preference: 'muted',
      context: 'muted', decision: 'warn', artifact: 'accent'
    };
    return map[kind] || 'muted';
  }

  /* ---------------------------------------------------------------- notifications */

  _escapeHtml(text) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return String(text).replace(/[&<>"']/g, (m) => map[m]);
  }

  _notify(message, kind = 'ok') {
    const msg = this.el.querySelector('#memory-msg');
    msg.textContent = message;
    msg.className = `msg ${kind}`;
    msg.style.display = 'block';
    setTimeout(() => { msg.style.display = 'none'; }, 4000);
  }

  _showWriteMsg(message, kind) {
    const msg = this.el.querySelector('#memory-write-msg');
    msg.textContent = message;
    msg.className = `msg ${kind}`;
    msg.style.display = 'block';
  }
}

/** Expose for console debugging. */
window.__NEBULA_MEMORY__ = window.__NEBULA_MEMORY__ || {};
window.__NEBULA_MEMORY__.explorer = null;
