/*
 * NEBULA STATION — app/tasks.js
 * Task Management (queue, history, drill-down).
 *
 * Task list / filter / detail panel backed by real sidecar task state
 * (workflow runs produced by running factory workflows). Clicking a task
 * opens its detail view with the per-run transcript from
 * GET /api/tasks/:id/transcript. Publishes task.* events on the shared U.bus.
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

/** Task lifecycle statuses (mirrors workflow run statuses). */
export const TASK_STATUS = ['running', 'completed', 'failed', 'paused'];

function escapeHtml(text) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return String(text).replace(/[&<>"']/g, (m) => map[m]);
}

function formatTime(timestamp) {
  if (!timestamp) return '—';
  return new Date(Number(timestamp)).toLocaleString([], {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}

/**
 * TaskManager — owns the Task Management panel.
 *
 * Lists tasks (workflow runs) from the sidecar, filters by status / agent /
 * factory / search, and opens a task to show its detail plus transcript.
 * Every task represents real application state produced by the sidecar; no
 * simulated tasks are shown.
 */
export class TaskManager {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.tasks = [];
    this.task = null;
    this.transcript = [];
    this.filters = { status: '', agentId: '', factoryId: '', q: '' };
    this._viewingId = null;

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this.fetchTasks(); // best effort; failures are surfaced in-panel
  }

  /* ---------------------------------------------------------------- public */

  /** Show/hide the panel. Refreshes the list when shown. */
  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) {
      this._viewingId = null;
      this.task = null;
      this.transcript = [];
      this.fetchTasks();
    }
    return this;
  }

  /** Return the task record with the given id, or undefined. */
  getTask(id) {
    return this.tasks.find((t) => t.id === id);
  }

  /** Fetch tasks from the sidecar and render the list view. */
  async fetchTasks() {
    const list = this.el.querySelector('#tasks-list');
    const empty = this.el.querySelector('#tasks-empty');
    const count = this.el.querySelector('#tasks-count');
    if (!list) return;
    list.innerHTML = '';
    empty.style.display = 'none';

    const params = new URLSearchParams();
    if (this.filters.status) params.set('status', this.filters.status);
    if (this.filters.agentId) params.set('agentId', this.filters.agentId);
    if (this.filters.factoryId) params.set('factoryId', this.filters.factoryId);
    if (this.filters.q) params.set('q', this.filters.q);

    try {
      const res = await fetch(`${this.apiBase}/api/tasks?${params}`);
      if (!res.ok) throw new Error(`Task list failed (${res.status})`);
      const data = await res.json();
      this.tasks = Array.isArray(data.tasks) ? data.tasks : [];
      count.textContent = `${this.tasks.length} task${this.tasks.length === 1 ? '' : 's'}`;
      this._renderList();
      this._notify(`Loaded ${this.tasks.length} task${this.tasks.length === 1 ? '' : 's'}`, 'ok');
      bus.emit('task.list.fetched', { tasks: this.tasks, count: this.tasks.length, filters: { ...this.filters } });
    } catch (e) {
      this._notify(`Sidecar unreachable at ${this.apiBase}`, 'bad');
      empty.style.display = 'block';
      console.warn('[NEBULA STATION] TaskManager: failed to list tasks', e);
      bus.emit('task.error', { error: e.message, filters: { ...this.filters } });
    }
  }

  /** Open a task: fetch its detail and transcript, then show the drill-down view. */
  async openTask(id) {
    const task = this.getTask(id);
    if (!task) return;
    this._viewingId = id;
    this.task = task;
    this.transcript = [];

    try {
      const res = await fetch(`${this.apiBase}/api/tasks/${encodeURIComponent(id)}`);
      if (!res.ok) {
        if (res.status === 404) throw new Error('Task not found');
        throw new Error(`Task read failed (${res.status})`);
      }
      const data = await res.json();
      this.task = data.task || task;
    } catch (e) {
      this._notify(`Failed to load task detail: ${e.message}`, 'bad');
      console.warn('[NEBULA STATION] TaskManager: failed to load task', e);
    }

    try {
      const res = await fetch(`${this.apiBase}/api/tasks/${encodeURIComponent(id)}/transcript?limit=200`);
      if (!res.ok) throw new Error(`Transcript failed (${res.status})`);
      const data = await res.json();
      this.transcript = Array.isArray(data.rows) ? data.rows : [];
    } catch (e) {
      this.transcript = [];
      this._notify(`Failed to load transcript: ${e.message}`, 'bad');
      console.warn('[NEBULA STATION] TaskManager: failed to load transcript', e);
    }

    this._renderDetail();
    bus.emit('task.selected', { task: this.task });
  }

  /** Close the detail view and return to the list. */
  _closeDetail() {
    this.el.querySelector('#tasks-detail').style.display = 'none';
    this._viewingId = null;
    this.task = null;
    this.transcript = [];
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'tasks-panel';
    panel.className = 'panel tasks-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">TASKS</div>
        <div class="panel-actions">
          <button id="tasks-refresh" class="btn btn-sm" title="Refresh list">↻</button>
        </div>
      </div>
      <div id="tasks-msg" class="msg"></div>
      <div class="filter-bar">
        <div class="filter-row">
          <label>Status</label>
          <select id="tasks-status">
            <option value="">all</option>
            ${TASK_STATUS.map((s) => `<option value="${s}">${s}</option>`).join('')}
          </select>
        </div>
        <div class="filter-row">
          <label>Agent (agentId)</label>
          <input id="tasks-agent" placeholder="e.g. agent-nova">
        </div>
        <div class="filter-row">
          <label>Factory (factoryId)</label>
          <input id="tasks-factory" placeholder="e.g. factory-1">
        </div>
        <div class="filter-row">
          <label>Search (q)</label>
          <input id="tasks-q" placeholder="id, factory, workflow…">
        </div>
        <div class="filter-row filter-actions">
          <button id="tasks-search" class="btn btn-primary">Search</button>
        </div>
      </div>
      <div id="tasks-count" class="count"></div>
      <div id="tasks-empty" class="empty" style="display:none">No tasks match the current filters.</div>
      <div id="tasks-list" class="task-list"></div>
      <div id="tasks-detail" class="detail" style="display:none"></div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const el = this.el;
    const searchBtn = el.querySelector('#tasks-search');
    const refreshBtn = el.querySelector('#tasks-refresh');

    const readFilters = () => {
      this.filters = {
        status: el.querySelector('#tasks-status').value,
        agentId: el.querySelector('#tasks-agent').value.trim(),
        factoryId: el.querySelector('#tasks-factory').value.trim(),
        q: el.querySelector('#tasks-q').value.trim()
      };
    };

    const doSearch = (e) => { if (e) e.preventDefault(); readFilters(); this.fetchTasks(); };

    searchBtn.addEventListener('click', doSearch);
    refreshBtn.addEventListener('click', doSearch);

    el.querySelectorAll('#tasks-agent, #tasks-factory, #tasks-q').forEach((input) => {
      input.addEventListener('keypress', (e) => { if (e.key === 'Enter') doSearch(e); });
    });

    el.querySelector('#tasks-status').addEventListener('change', doSearch);

    // Delegated row actions: View / close detail.
    el.querySelector('#tasks-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const id = btn.dataset.taskId;
      if (btn.dataset.action === 'view') this.openTask(id);
      else if (btn.dataset.action === 'close-detail') this._closeDetail();
    });

    el.querySelector('#tasks-detail').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn && btn.dataset.action === 'close-detail') this._closeDetail();
    });
  }

  /* ---------------------------------------------------------------- rendering */

  _render() {
    if (this._viewingId) this._renderDetail();
    else this._renderList();
  }

  _renderList() {
    const list = this.el.querySelector('#tasks-list');
    const empty = this.el.querySelector('#tasks-empty');
    if (!list) return;
    list.innerHTML = '';
    empty.style.display = 'none';

    if (this.tasks.length === 0) {
      empty.style.display = 'block';
      return;
    }

    list.innerHTML = this.tasks.map((t) => this._rowHtml(t)).join('');
  }

  _rowHtml(t) {
    const idShort = (t.id || '').slice(-6);
    const started = t.startedAt ? formatTime(t.startedAt) : '—';
    const factory = this._escapeHtml(String(t.factoryId || '—'));
    const agent = t.agentIds && t.agentIds.length
      ? t.agentIds.map((a) => this._escapeHtml(String(a))).join(', ')
      : this._escapeHtml(String(t.agentId || '—'));
    const title = this._escapeHtml(String(t.workflowName || t.workflowId || '(untitled)'));
    const status = t.status || 'running';
    return `
      <div class="task-row">
        <div class="task-info">
          ${this._statusBadgeHtml(status)}
          <div class="task-title">${title}</div>
          <div class="task-meta">
            <span class="meta-item">factory: ${factory}</span>
            <span class="meta-item">agent: ${agent}</span>
            <span class="meta-item">id …${idShort}</span>
            <span class="meta-item">started ${started}</span>
            ${t.turns !== undefined ? `<span class="meta-item">turns: ${t.turns}</span>` : ''}
            ${t.cost !== undefined ? `<span class="meta-item">cost: $${Number(t.cost).toFixed(2)}</span>` : ''}
          </div>
        </div>
        <div class="task-actions">
          <button class="btn btn-sm" data-action="view" data-task-id="${this._escapeHtml(String(t.id))}" title="Open task detail">View</button>
        </div>
      </div>
    `;
  }

  _statusBadgeHtml(status) {
    const cls = `status-${this._statusClass(status)}`;
    return `<span class="badge ${cls}">${this._escapeHtml(String(status))}</span>`;
  }

  _statusClass(status) {
    const map = { running: 'accent', completed: 'ok', failed: 'bad', paused: 'warn' };
    return map[status] || 'muted';
  }

  _renderDetail() {
    const listView = this.el.querySelector('#tasks-list');
    const detail = this.el.querySelector('#tasks-detail');
    const task = this.task;
    if (!task || !listView || !detail) return;

    listView.style.display = 'none';
    detail.style.display = 'block';

    const factory = this._escapeHtml(String(task.factoryName || task.factoryId || '—'));
    const workflow = this._escapeHtml(String(task.workflowName || task.workflowId || '—'));
    const agents = task.agentIds && task.agentIds.length
      ? task.agentIds.map((a) => this._escapeHtml(String(a))).join(', ')
      : this._escapeHtml(String(task.agentId || '—'));
    const started = task.startedAt ? formatTime(task.startedAt) : '—';
    const completed = task.completedAt ? formatTime(task.completedAt) : '—';
    const status = task.status || 'running';
    const turns = task.turns !== undefined ? task.turns : '—';
    const cost = task.cost !== undefined ? `$${Number(task.cost).toFixed(2)}` : '—';

    detail.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">Task ${this._escapeHtml(String(task.id))}</div>
        <div class="panel-actions">
          <button class="btn btn-sm" data-action="close-detail">Close</button>
        </div>
      </div>
      <div class="task-detail-body">
        <div class="task-detail-field"><strong>Status:</strong> ${this._statusBadgeHtml(status)}</div>
        <div class="task-detail-field"><strong>Factory:</strong> ${factory}</div>
        <div class="task-detail-field"><strong>Workflow:</strong> ${workflow}</div>
        <div class="task-detail-field"><strong>Agents:</strong> ${agents}</div>
        <div class="task-detail-field"><strong>Current stage:</strong> ${this._escapeHtml(String(task.currentStage || '—'))}</div>
        <div class="task-detail-field"><strong>Started:</strong> ${started}</div>
        <div class="task-detail-field"><strong>Completed:</strong> ${completed}</div>
        <div class="task-detail-field"><strong>Turns:</strong> ${turns}</div>
        <div class="task-detail-field"><strong>Cost:</strong> ${cost}</div>
        <div class="task-detail-divider"></div>
        <div class="task-detail-field"><strong>Transcript</strong> <span class="count">(${this.transcript.length} rows)</span></div>
        <div id="tasks-transcript" class="transcript-list">${this._renderTranscriptHtml()}</div>
      </div>
    `;
  }

  _renderTranscriptHtml() {
    if (!this.transcript || this.transcript.length === 0) {
      return '<div class="empty">No transcript rows for this task.</div>';
    }
    return this.transcript.map((row) => this._transcriptRowHtml(row)).join('');
  }

  _transcriptRowHtml(row) {
    const kind = row.kind || 'system';
    const time = formatTime(row.timestamp);
    const content = row.content || {};
    let body = '';
    if (typeof content.text === 'string' && content.text.length) {
      body = this._escapeHtml(content.text);
    } else if (content.event) {
      body = `<span class="transcript-event">event: ${this._escapeHtml(String(content.event))}</span>`;
    } else if (content.toolCall) {
      body = `<span class="transcript-event">tool: ${this._escapeHtml(String(content.toolCall.name || content.toolCall))}</span>`;
    } else {
      body = `<pre>${this._escapeHtml(JSON.stringify(content))}</pre>`;
    }
    return `
      <div class="transcript-row">
        <div class="transcript-meta">
          <span class="badge kind-${kind}">${this._escapeHtml(String(kind))}</span>
          <span class="transcript-time">${time}</span>
        </div>
        <div class="transcript-body">${body}</div>
      </div>
    `;
  }

  _escapeHtml(text) {
    return escapeHtml(text);
  }

  /* ---------------------------------------------------------------- notifications */

  _notify(message, kind = 'ok') {
    const msg = this.el.querySelector('#tasks-msg');
    msg.textContent = message;
    msg.className = `msg ${kind}`;
    msg.style.display = 'block';
    setTimeout(() => { msg.style.display = 'none'; }, 4000);
  }
}

/** Expose for console debugging. */
if (typeof window !== 'undefined') {
  window.__NEBULA_TASKS__ = window.__NEBULA_TASKS__ || {};
  window.__NEBULA_TASKS__.manager = null;
}
