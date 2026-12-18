/*
 * NEBULA STATION — app/agent-management.js
 * Agent Management UI: full CRUD for runtime agent configs (create, configure,
 * inspect, delete) with validation, plus agent.* events on the shared bus.
 * Talks to the sidecar agent API (GET/POST/GET/PUT/DELETE /api/agents) and
 * renders a DOM panel over the CRT canvas, following the existing UI overlay
 * pattern (dark NEBULA palette, monospace) used by Provider Management
 * (app/providers.js), Memory Explorer (app/memory.js) and OUTBOX
 * (app/deliverables.js).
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
 * OUT OF OR IN CONNECTION WITH THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

import { bus } from './bus.js';

const API_BASE = 'http://localhost:8787';

/** Specialties accepted for agent configuration (from the T010 agent roster). */
export const AGENT_SPECIALTIES = ['owner', 'chief', 'researcher', 'engineer', 'writer', 'marketer'];

/** Departments used by agent configs (from the T010 agent roster). */
export const AGENT_DEPARTMENTS = ['command', 'research', 'factory', 'creative', 'comms'];

/** Model providers accepted for agent configuration. */
export const AGENT_PROVIDERS = [
  'openrouter', 'anthropic', 'openai-compatible', 'gemini', 'ollama', 'codex', 'claude-cli'
];

export const AGENT_TIERS = ['reasoning', 'balanced'];
export const REASONING_EFFORTS = ['none', 'low', 'medium', 'high'];
export const APPROVAL_MODES = ['full', 'ask'];
export const EXECUTION_PROFILES = ['station-gear', 'trusted-project'];

/** Human-readable role descriptions per specialty (personality / role section). */
export const AGENT_ROLE_DESCRIPTIONS = {
  owner: 'Station owner — ultimate authority; full tool consent, cross-department access.',
  chief: 'Chief of staff — dispatch, planning, negotiation, budget oversight.',
  researcher: 'Research — web/arxiv/market analysis, source triangulation, lead scouting.',
  engineer: 'Engineering — code execution, debugging, refactoring, test writing, verification.',
  writer: 'Writing & design — image generation, branding, pitch decks, ghostwriting.',
  marketer: 'Marketing — email classification/drafting, announcements, translation.'
};

/** Default budget caps for a newly created agent. */
const DEFAULT_BUDGET = { runCapUsd: 5, agentDailyCapUsd: 25, globalDailyCapUsd: 100 };

/**
 * AgentManager — owns the Agent Management panel and its API calls.
 * List agents (name, specialty, department, model, status, budget), create
 * agents, configure (edit) agents, inspect a single agent's details and
 * delete agents. Validated on the frontend before each API call.
 */
export class AgentManager {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.agents = [];
    this.filters = { specialty: '', department: '', status: '', q: '' };
    this._editingId = null;   // agent being created/edited in the form
    this._viewingId = null;   // agent being inspected in the detail view
    this._profileId = null;   // agent being profiled in the deep-dive view
    this._providers = [];     // provider configs (cached health + models)
    this._costSummary = null; // per-model cost summary

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this.fetchAgents();
  }

  /* ---------------------------------------------------------------- public */

  /** Show/hide the panel. Refreshes the list when shown. */
  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) {
      this._editingId = null;
      this._viewingId = null;
      this._profileId = null;
      this.el.querySelector('#agents-profile').style.display = 'none';
      this.fetchAgents();
    }
    return this;
  }

  /** Return the agent record with the given id, or undefined. */
  getAgent(id) {
    return this.agents.find((a) => a.id === id);
  }

  /** Fetch the agent roster from the sidecar and render the list view. */
  async fetchAgents() {
    const list = this.el.querySelector('#agents-list');
    const empty = this.el.querySelector('#agents-empty');
    const count = this.el.querySelector('#agents-count');
    list.innerHTML = '';
    empty.style.display = 'none';

    const params = new URLSearchParams();
    if (this.filters.q) params.set('q', this.filters.q);

    try {
      const res = await fetch(`${this.apiBase}/api/agents?${params}`);
      if (!res.ok) throw new Error(`Agent list failed (${res.status})`);
      const data = await res.json();
      this.agents = Array.isArray(data.agents) ? data.agents : [];
      const filtered = this._filter(this.agents);
      count.textContent = `${filtered.length} agent${filtered.length === 1 ? '' : 's'}`;
      this._renderList(filtered);
      if (filtered.length === 0) empty.style.display = 'block';
      this._notify(`Loaded ${filtered.length} agent${filtered.length === 1 ? '' : 's'}`, 'ok');
      bus.emit('agent.list.fetched', { agents: filtered, filters: this.filters });
    } catch (e) {
      this._notify(`Sidecar unreachable at ${this.apiBase}`, 'bad');
      this.el.querySelector('#agents-list').innerHTML = '';
      this.el.querySelector('#agents-empty').style.display = 'block';
      count.textContent = '0 agents';
      console.warn('[NEBULA STATION] AgentManager: failed to list agents', e);
      bus.emit('agent.list.fetched', { agents: [], filters: this.filters, error: e.message });
    }
  }

  /** Create a new agent (POST /api/agents). Returns the created agent. */
  async createAgent(data) {
    const errors = this.validate(data, true);
    if (errors.length > 0) throw new Error(errors.join('; '));
    const res = await fetch(`${this.apiBase}/api/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Create failed (${res.status})`);
    }
    const created = await res.json();
    this._notify(`Agent created: ${created.name}`, 'ok');
    bus.emit('agent.created', { agent: created });
    await this.fetchAgents();
    return created;
  }

  /** Update (configure) an existing agent (PUT /api/agents/:id). */
  async updateAgent(id, data) {
    const agent = this.getAgent(id);
    if (!agent) throw new Error('Agent not found');
    const errors = this.validate(data, false);
    if (errors.length > 0) throw new Error(errors.join('; '));
    const res = await fetch(`${this.apiBase}/api/agents/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Update failed (${res.status})`);
    }
    const updated = await res.json();
    this._notify(`Agent configured: ${updated.agent.name}`, 'ok');
    bus.emit('agent.updated', { agent: updated.agent });
    await this.fetchAgents();
    return updated.agent;
  }

  /** Delete an agent (DELETE /api/agents/:id). */
  async deleteAgent(id) {
    const agent = this.getAgent(id);
    if (!agent) throw new Error('Agent not found');
    const confirmed = typeof window !== 'undefined'
      ? window.confirm(`Delete agent "${agent.name}"?`)
      : !!(globalThis.confirm && globalThis.confirm(`Delete agent "${agent.name}"?`));
    if (!confirmed) return false;
    const res = await fetch(`${this.apiBase}/api/agents/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Delete failed (${res.status})`);
    }
    this._notify(`Agent deleted: ${agent.name}`, 'ok');
    bus.emit('agent.deleted', { agent, id });
    if (this._viewingId === id) this._viewingId = null;
    if (this._editingId === id) this._editingId = null;
    await this.fetchAgents();
    return true;
  }

  /** Validate agent input. isCreate enforces required name/specialty/model. */
  validate(data, isCreate = false) {
    const errors = [];
    const name = data.name !== undefined ? String(data.name).trim() : '';
    if (isCreate || data.name !== undefined) {
      if (!name) errors.push('Name is required');
    }
    if (isCreate || data.specialty !== undefined) {
      if (!data.specialty || !AGENT_SPECIALTIES.includes(data.specialty)) {
        errors.push(`Specialty must be one of: ${AGENT_SPECIALTIES.join(', ')}`);
      }
    }
    if (data.model !== undefined) {
      const m = data.model || {};
      if (m.provider !== undefined && !AGENT_PROVIDERS.includes(m.provider)) {
        errors.push(`Model provider must be one of: ${AGENT_PROVIDERS.join(', ')}`);
      }
      if ((isCreate || m.modelId !== undefined) && !String(m.modelId || '').trim()) {
        errors.push('Model ID is required');
      }
    }
    if (data.budget !== undefined) {
      const b = data.budget;
      for (const key of ['runCapUsd', 'agentDailyCapUsd', 'globalDailyCapUsd']) {
        if (b[key] !== undefined && (typeof b[key] !== 'number' || !Number.isFinite(b[key]) || b[key] < 0)) {
          errors.push(`Budget ${key} must be a non-negative number`);
        }
      }
      if (b.agentDailyCapUsd !== undefined && b.globalDailyCapUsd !== undefined && b.agentDailyCapUsd > b.globalDailyCapUsd) {
        errors.push('Agent daily cap must not exceed global daily cap');
      }
    }
    return errors;
  }

  /* ---------------------------------------------------------------- provider health + cost (T014/T015 wiring) */

  /** Fetch provider configs (with cached health from POST /api/providers/:id/test) and the per-model cost summary. Best effort. */
  async fetchProviderHealth() {
    try {
      const res = await fetch(`${this.apiBase}/api/providers`);
      if (!res.ok) throw new Error(`Providers list failed (${res.status})`);
      const data = await res.json();
      this._providers = Array.isArray(data.providers) ? data.providers : [];
      await this.fetchCosts();
      return this._providers;
    } catch (e) {
      this._providers = [];
      this._costSummary = null;
      console.warn('[NEBULA STATION] AgentManager: failed to fetch provider health', e);
      return this._providers;
    }
  }

  async fetchCosts() {
    try {
      const res = await fetch(`${this.apiBase}/api/providers/cost`);
      if (!res.ok) throw new Error(`Cost summary failed (${res.status})`);
      const data = await res.json();
      this._costSummary = data || {};
      return this._costSummary;
    } catch (e) {
      this._costSummary = null;
      console.warn('[NEBULA STATION] AgentManager: failed to fetch cost summary', e);
      return null;
    }
  }

  /**
   * Cached health for the provider backing the agent's model choice.
   * Exact provider+model match wins, otherwise any configured provider of the same type.
   */
  _providerHealthFor(provider, modelId) {
    if (!provider) return null;
    const exact = this._providers.find((p) => p.provider === provider && p.modelId === modelId);
    const byType = this._providers.find((p) => p.provider === provider);
    const cfg = exact || byType;
    if (!cfg) return null;
    return {
      ok: !!cfg.health,
      latencyMs: Number(cfg.latencyMs || 0),
      checkedAt: cfg.healthCheckedAt,
      error: cfg.healthError
    };
  }

  _costForModel(modelId) {
    if (!modelId) return null;
    const byModel = (this._costSummary && this._costSummary.byModel) || {};
    return byModel[modelId] !== undefined ? byModel[modelId] : null;
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'agent-panel';
    panel.className = 'panel agent-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">Agent Management</div>
        <div class="panel-actions">
          <button id="agents-refresh" class="btn btn-sm" title="Refresh list">↻</button>
          <button id="agents-add" class="btn btn-primary">+ Agent</button>
        </div>
      </div>
      <div id="agents-msg" class="msg"></div>
      <div class="filter-bar">
        <div class="filter-row">
          <label>Specialty</label>
          <select id="agents-specialty">
            <option value="">all</option>
            ${AGENT_SPECIALTIES.map((s) => `<option value="${s}">${s}</option>`).join('')}
          </select>
        </div>
        <div class="filter-row">
          <label>Department</label>
          <select id="agents-department">
            <option value="">all</option>
            ${AGENT_DEPARTMENTS.map((d) => `<option value="${d}">${d}</option>`).join('')}
          </select>
        </div>
        <div class="filter-row">
          <label>Status</label>
          <select id="agents-status">
            <option value="">all</option>
            <option value="idle">idle</option>
            <option value="running">running</option>
          </select>
        </div>
        <div class="filter-row">
          <label>Search</label>
          <input id="agents-q" placeholder="name contains…">
        </div>
        <div class="filter-row filter-actions">
          <button id="agents-search" class="btn btn-primary">Search</button>
        </div>
      </div>
      <div id="agents-count" class="count"></div>
      <div id="agents-empty" class="empty" style="display:none">No agents match the current filters.</div>
      <div id="agents-list" class="agent-list"></div>
      <form id="agents-form" class="agent-form" style="display:none">
        <div class="form-title" id="agents-form-title">Create Agent</div>
        <input type="hidden" name="id">
        <div class="agent-field">
          <label>Name <span style="color:var(--bad)">*</span></label>
          <input name="name" placeholder="e.g. ULTROD">
        </div>
        <div class="agent-field">
          <label>Specialty <span style="color:var(--bad)">*</span></label>
          <select name="specialty">${AGENT_SPECIALTIES.map((s) => `<option value="${s}">${s}</option>`).join('')}</select>
        </div>
        <div class="agent-field">
          <label>Department</label>
          <select name="departmentId">${AGENT_DEPARTMENTS.map((d) => `<option value="${d}">${d}</option>`).join('')}</select>
        </div>
        <div class="agent-field">
          <label>Persona</label>
          <input name="persona" placeholder="e.g. professional">
        </div>
        <div class="agent-field">
          <label>Skin</label>
          <input name="skin" placeholder="e.g. ultrod">
        </div>
        <div class="agent-field">
          <label>Model Provider <span style="color:var(--bad)">*</span></label>
          <select name="model.provider">${AGENT_PROVIDERS.map((p) => `<option value="${p}">${p}</option>`).join('')}</select>
        </div>
        <div class="agent-field">
          <label>Model ID <span style="color:var(--bad)">*</span></label>
          <input name="model.modelId" placeholder="e.g. anthropic/claude-3.5-sonnet">
        </div>
        <div class="agent-field">
          <label>Tier</label>
          <select name="model.tier">${AGENT_TIERS.map((t) => `<option value="${t}">${t}</option>`).join('')}</select>
        </div>
        <div class="agent-field">
          <label>Reasoning Effort</label>
          <select name="model.reasoningEffort">${REASONING_EFFORTS.map((e) => `<option value="${e}">${e}</option>`).join('')}</select>
        </div>
        <div class="agent-field">
          <label>Approval Mode</label>
          <select name="approvalMode">${APPROVAL_MODES.map((m) => `<option value="${m}">${m}</option>`).join('')}</select>
        </div>
        <div class="agent-field">
          <label>Execution Profile</label>
          <select name="executionProfile">${EXECUTION_PROFILES.map((p) => `<option value="${p}">${p}</option>`).join('')}</select>
        </div>
        <div class="agent-field">
          <label>Skills (comma separated)</label>
          <input name="skills" placeholder="e.g. plan, decision-1-3-1">
        </div>
        <div class="agent-field">
          <label>Budget — Run Cap (USD)</label>
          <input name="budget.runCapUsd" type="number" min="0" step="0.01" placeholder="0">
        </div>
        <div class="agent-field">
          <label>Budget — Agent Daily Cap (USD)</label>
          <input name="budget.agentDailyCapUsd" type="number" min="0" step="0.01" placeholder="0">
        </div>
        <div class="agent-field">
          <label>Budget — Global Daily Cap (USD)</label>
          <input name="budget.globalDailyCapUsd" type="number" min="0" step="0.01" placeholder="0">
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Save Agent</button>
          <button type="button" id="agents-form-cancel" class="btn btn-ghost">Cancel</button>
          <div id="agents-form-msg" class="msg"></div>
        </div>
      </form>
      <div id="agents-profile" class="profile-view" style="display:none">
        <div class="panel-header">
          <div class="panel-title">Agent Profile</div>
          <div class="panel-actions">
            <button id="profile-back" class="btn btn-ghost">← Back</button>
          </div>
        </div>
        <form id="agents-profile-form" class="profile-form">
          <input type="hidden" name="id">
          <section class="profile-section">
            <div class="profile-section-title">Identity</div>
            <div class="profile-field">
              <label>Name <span style="color:var(--bad)">*</span></label>
              <input name="name" placeholder="e.g. ULTROD">
            </div>
            <div class="profile-field">
              <label>Role / Specialty <span style="color:var(--bad)">*</span></label>
              <select name="specialty">${AGENT_SPECIALTIES.map((s) => `<option value="${s}">${s}</option>`).join('')}</select>
            </div>
            <div class="profile-field">
              <label>Department</label>
              <select name="departmentId"><option value="">none</option>${AGENT_DEPARTMENTS.map((d) => `<option value="${d}">${d}</option>`).join('')}</select>
            </div>
            <div class="profile-field">
              <label>Skin</label>
              <input name="skin" placeholder="e.g. ultrod">
            </div>
            <div class="profile-field">
              <label>Workspace</label>
              <span class="profile-readonly" id="profile-workspace">—</span>
            </div>
          </section>
          <section class="profile-section">
            <div class="profile-section-title">Personality</div>
            <div class="profile-field">
              <label>Persona</label>
              <input name="persona" placeholder="e.g. professional">
            </div>
            <div class="profile-field">
              <label>Role description</label>
              <span class="profile-readonly" id="profile-role">—</span>
            </div>
            <div class="profile-hint">Persona drives the agent's voice and behavior; role/specialty determines its desk and capabilities in the station.</div>
          </section>
          <section class="profile-section">
            <div class="profile-section-title">Model</div>
            <div class="profile-field profile-model-row">
              <label>Provider <span style="color:var(--bad)">*</span></label>
              <select name="model.provider">${AGENT_PROVIDERS.map((p) => `<option value="${p}">${p}</option>`).join('')}</select>
              <span id="profile-model-health" class="profile-health"><span class="dot"></span><span>not tested</span></span>
            </div>
            <div class="profile-field">
              <label>Model ID <span style="color:var(--bad)">*</span></label>
              <input name="model.modelId" placeholder="e.g. anthropic/claude-3.5-sonnet">
              <span id="profile-model-cost" class="profile-cost">tracked spend: —</span>
            </div>
            <div class="profile-field">
              <label>Tier</label>
              <select name="model.tier">${AGENT_TIERS.map((t) => `<option value="${t}">${t}</option>`).join('')}</select>
            </div>
            <div class="profile-field">
              <label>Reasoning Effort</label>
              <select name="model.reasoningEffort">${REASONING_EFFORTS.map((e) => `<option value="${e}">${e}</option>`).join('')}</select>
            </div>
            <div class="profile-field profile-health-row">
              <button type="button" id="profile-health-refresh" class="btn btn-sm">Refresh health</button>
              <span class="profile-hint">Health comes from Provider Management (POST /api/providers/:id/test); cost is tracked per model (GET /api/providers/cost).</span>
            </div>
          </section>
          <section class="profile-section">
            <div class="profile-section-title">Tools &amp; Consent</div>
            <div class="profile-field">
              <label>Skills / tools (comma separated)</label>
              <input name="skills" placeholder="e.g. plan, decision-1-3-1, shell.exec">
              <span class="profile-hint">Which tools the agent may invoke. Consent gate applies at runtime (T016/T020).</span>
            </div>
            <div class="profile-field">
              <label>Approval Mode</label>
              <select name="approvalMode">${APPROVAL_MODES.map((m) => `<option value="${m}">${m}</option>`).join('')}</select>
              <span class="profile-hint">full = every tool call needs approval; ask = consent per call.</span>
            </div>
            <div class="profile-field">
              <label>Execution Profile</label>
              <select name="executionProfile">${EXECUTION_PROFILES.map((p) => `<option value="${p}">${p}</option>`).join('')}</select>
            </div>
          </section>
          <section class="profile-section">
            <div class="profile-section-title">Budget</div>
            <div class="profile-field">
              <label>Run Cap (USD)</label>
              <input name="budget.runCapUsd" type="number" min="0" step="0.01" placeholder="0">
            </div>
            <div class="profile-field">
              <label>Agent Daily Cap (USD)</label>
              <input name="budget.agentDailyCapUsd" type="number" min="0" step="0.01" placeholder="0">
            </div>
            <div class="profile-field">
              <label>Global Daily Cap (USD)</label>
              <input name="budget.globalDailyCapUsd" type="number" min="0" step="0.01" placeholder="0">
            </div>
            <div class="profile-hint">Caps enforced by the sidecar cost tracker (T014). Agent daily cap must not exceed the global daily cap.</div>
          </section>
          <section class="profile-section">
            <div class="profile-section-title">Memory &amp; Scopes</div>
            <div class="profile-field">
              <label>Memory scope</label>
              <span class="profile-readonly" id="profile-memory-scope">org-scoped</span>
              <span class="profile-hint">Department-scoped memory requires a department id. Agents read org-scoped memories and their own department-scoped memories; scopes (T033): org / department / project / stream.</span>
            </div>
            <div class="profile-field">
              <label>Memory department</label>
              <span class="profile-hint">The Department above is this agent's memory-scoping department (T033 department scope).</span>
            </div>
          </section>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">Save Profile</button>
            <button type="button" id="profile-cancel" class="btn btn-ghost">Cancel</button>
            <div id="profile-form-msg" class="msg"></div>
          </div>
        </form>
      </div>
      <div id="agents-detail" class="detail" style="display:none"></div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const el = this.el;
    const addBtn = el.querySelector('#agents-add');
    const cancel = el.querySelector('#agents-form-cancel');
    const form = el.querySelector('#agents-form');
    const refresh = el.querySelector('#agents-refresh');
    const search = el.querySelector('#agents-search');

    addBtn.addEventListener('click', () => this._openForm());
    cancel.addEventListener('click', (e) => { e.preventDefault(); this._closeForm(); });
    refresh.addEventListener('click', () => this.fetchAgents());
    search.addEventListener('click', (e) => { e.preventDefault(); this._readFilters(); this.fetchAgents(); });

    el.querySelectorAll('#agents-specialty, #agents-department, #agents-status').forEach((sel) => {
      sel.addEventListener('change', () => { this._readFilters(); this.fetchAgents(); });
    });

    // Profile deep-dive view bindings.
    const profileBack = el.querySelector('#profile-back');
    const profileCancel = el.querySelector('#profile-cancel');
    const profileForm = el.querySelector('#agents-profile-form');
    const healthRefresh = el.querySelector('#profile-health-refresh');
    if (profileBack) profileBack.addEventListener('click', () => this._closeProfile());
    if (profileCancel) profileCancel.addEventListener('click', (e) => { e.preventDefault(); this._closeProfile(); });
    if (healthRefresh) healthRefresh.addEventListener('click', (e) => { e.preventDefault(); this.fetchProviderHealth(); });
    if (profileForm) profileForm.addEventListener('submit', (e) => this._saveProfile(e));
    el.querySelector('#agents-q').addEventListener('keypress', (e) => { if (e.key === 'Enter') { e.preventDefault(); this._readFilters(); this.fetchAgents(); } });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this._save();
    });

    // Delegated row actions: Inspect / Edit / Delete
    el.querySelector('#agents-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const id = btn.dataset.agentId;
      if (btn.dataset.action === 'inspect') this._select(id);
      else if (btn.dataset.action === 'edit') this._openForm(id);
      else if (btn.dataset.action === 'delete') this._delete(id);
    });

    el.querySelector('#agents-detail').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn && btn.dataset.action === 'close-detail') this._closeDetail();
      if (btn && btn.dataset.action === 'edit-agent') this._openForm(btn.dataset.agentId);
      if (btn && btn.dataset.action === 'profile-agent') this._openProfile(btn.dataset.agentId);
      if (btn && btn.dataset.action === 'delete-agent') this._delete(btn.dataset.agentId);
    });
  }

  /* ---------------------------------------------------------------- data */

  _readFilters() {
    const el = this.el;
    this.filters = {
      specialty: el.querySelector('#agents-specialty').value,
      department: el.querySelector('#agents-department').value,
      status: el.querySelector('#agents-status').value,
      q: el.querySelector('#agents-q').value.trim()
    };
  }

  _filter(agents) {
    const f = this.filters;
    return agents.filter((a) => {
      if (f.specialty && a.specialty !== f.specialty) return false;
      if (f.department && a.departmentId !== f.department) return false;
      if (f.q && !String(a.name || '').toLowerCase().includes(f.q.toLowerCase())) return false;
      return true;
    });
  }

  /* ---------------------------------------------------------------- rendering */

  _renderList(agents) {
    const list = this.el.querySelector('#agents-list');
    list.innerHTML = agents.map((a) => {
      const statusDot = a.state === 'running' ? 'status-running' : 'status-idle';
      return `
        <div class="agent-row">
          <div class="agent-info">
            <span class="badge specialty-${this._classKey(a.specialty)}">${this._escapeHtml(a.specialty)}</span>
            <div class="agent-name">${this._escapeHtml(a.name)}</div>
            <div class="agent-meta">${this._escapeHtml(a.departmentId)} • ${this._modelLabel(a)}</div>
          </div>
          <div class="agent-status">
            <span class="dot ${statusDot}"></span>
            <div class="agent-status-text">${a.state || 'idle'}</div>
          </div>
          <div class="agent-budget">${this._budgetLabel(a.budget)}</div>
          <div class="agent-actions">
            <button data-agent-id="${a.id}" data-action="inspect" class="btn btn-sm">Inspect</button>
            <button data-agent-id="${a.id}" data-action="edit" class="btn btn-sm btn-ghost">Edit</button>
            <button data-agent-id="${a.id}" data-action="delete" class="btn btn-sm btn-danger">Delete</button>
          </div>
        </div>
      `;
    }).join('');
  }

  _modelLabel(a) {
    const m = a.model || {};
    return `${m.provider || '—'}:${m.modelId || '—'}`;
  }

  _budgetLabel(b) {
    if (!b) return '—';
    return `$${Number(b.runCapUsd || 0)} / $${Number(b.agentDailyCapUsd || 0)} / $${Number(b.globalDailyCapUsd || 0)}`;
  }

  _classKey(value) {
    if (!value) return 'muted';
    const k = String(value).toLowerCase();
    if (AGENT_SPECIALTIES.includes(k)) return k;
    return 'muted';
  }

  _openForm(id) {
    const form = this.el.querySelector('#agents-form');
    const title = this.el.querySelector('#agents-form-title');
    const msg = this.el.querySelector('#agents-form-msg');
    msg.textContent = '';
    msg.className = 'msg';
    this._editingId = id || null;
    this._viewingId = null;
    this.el.querySelector('#agents-detail').style.display = 'none';
    if (id) {
      const agent = this.getAgent(id);
      title.textContent = 'Configure Agent';
      if (agent) this._fillForm(agent);
    } else {
      title.textContent = 'Create Agent';
      form.reset();
      this.el.querySelector('select[name="model.provider"]').value = 'openrouter';
      this.el.querySelector('select[name="model.tier"]').value = 'balanced';
      this.el.querySelector('select[name="model.reasoningEffort"]').value = 'medium';
      this.el.querySelector('select[name="approvalMode"]').value = 'ask';
      this.el.querySelector('select[name="executionProfile"]').value = 'trusted-project';
    }
    form.style.display = 'flex';
  }

  _closeForm() {
    this._editingId = null;
    this.el.querySelector('#agents-form').style.display = 'none';
  }

  _fillForm(agent) {
    const form = this.el.querySelector('#agents-form');
    form.elements['id'].value = agent.id || '';
    form.elements['name'].value = agent.name || '';
    form.elements['specialty'].value = agent.specialty || '';
    form.elements['departmentId'].value = agent.departmentId || '';
    form.elements['persona'].value = agent.persona || '';
    form.elements['skin'].value = agent.skin || '';
    if (agent.model) {
      form.elements['model.provider'].value = agent.model.provider || '';
      form.elements['model.modelId'].value = agent.model.modelId || '';
      form.elements['model.tier'].value = agent.model.tier || '';
      form.elements['model.reasoningEffort'].value = agent.model.reasoningEffort || '';
    }
    form.elements['approvalMode'].value = agent.approvalMode || '';
    form.elements['executionProfile'].value = agent.executionProfile || '';
    form.elements['skills'].value = Array.isArray(agent.skills) ? agent.skills.join(', ') : '';
    if (agent.budget) {
      form.elements['budget.runCapUsd'].value = agent.budget.runCapUsd ?? '';
      form.elements['budget.agentDailyCapUsd'].value = agent.budget.agentDailyCapUsd ?? '';
      form.elements['budget.globalDailyCapUsd'].value = agent.budget.globalDailyCapUsd ?? '';
    }
  }

  async _save() {
    const form = this.el.querySelector('#agents-form');
    const msg = this.el.querySelector('#agents-form-msg');
    const data = {
      name: form.elements['name'].value,
      specialty: form.elements['specialty'].value,
      departmentId: form.elements['departmentId'].value,
      persona: form.elements['persona'].value,
      skin: form.elements['skin'].value,
      model: {
        provider: form.elements['model.provider'].value,
        modelId: form.elements['model.modelId'].value,
        tier: form.elements['model.tier'].value,
        reasoningEffort: form.elements['model.reasoningEffort'].value
      },
      approvalMode: form.elements['approvalMode'].value,
      executionProfile: form.elements['executionProfile'].value,
      skills: form.elements['skills'].value.split(',').map((s) => s.trim()).filter(Boolean),
      budget: {
        runCapUsd: Number(form.elements['budget.runCapUsd'].value) || 0,
        agentDailyCapUsd: Number(form.elements['budget.agentDailyCapUsd'].value) || 0,
        globalDailyCapUsd: Number(form.elements['budget.globalDailyCapUsd'].value) || 0
      }
    };
    msg.textContent = '';
    msg.className = 'msg';
    try {
      if (this._editingId) {
        await this.updateAgent(this._editingId, data);
      } else {
        await this.createAgent(data);
      }
      this._closeForm();
    } catch (e) {
      msg.className = 'msg bad';
      msg.textContent = e.message || 'Save failed';
      console.warn('[NEBULA STATION] AgentManager: save failed', e);
    }
  }

  /* ---------------------------------------------------------------- profile deep-dive view */

  /** Open the profile deep-dive view for the given agent. */
  _openProfile(id) {
    this._editingId = null;
    this._viewingId = null;
    this._profileId = id;
    this.el.querySelector('#agents-list').style.display = 'none';
    this.el.querySelector('#agents-detail').style.display = 'none';
    this.el.querySelector('#agents-form').style.display = 'none';
    this.el.querySelector('#agents-profile').style.display = 'flex';
    this._renderProfile(id);
    this.fetchProviderHealth(); // best effort: populates health chip + tracked cost
  }

  /** Close the profile view and return to the agent list. */
  _closeProfile() {
    this._profileId = null;
    this.el.querySelector('#agents-profile').style.display = 'none';
    this.el.querySelector('#agents-list').style.display = '';
  }

  /** Render the agent's full config into the profile form (all fields editable). */
  _renderProfile(id) {
    const agent = this.getAgent(id);
    const form = this.el.querySelector('#agents-profile-form');
    const msg = this.el.querySelector('#profile-form-msg');
    msg.textContent = '';
    msg.className = 'msg';
    form.elements['id'].value = agent.id || '';
    form.elements['name'].value = agent.name || '';
    form.elements['specialty'].value = agent.specialty || '';
    form.elements['departmentId'].value = agent.departmentId || '';
    form.elements['persona'].value = agent.persona || '';
    form.elements['skin'].value = agent.skin || '';
    if (agent.model) {
      form.elements['model.provider'].value = agent.model.provider || '';
      form.elements['model.modelId'].value = agent.model.modelId || '';
      form.elements['model.tier'].value = agent.model.tier || '';
      form.elements['model.reasoningEffort'].value = agent.model.reasoningEffort || '';
    }
    form.elements['approvalMode'].value = agent.approvalMode || '';
    form.elements['executionProfile'].value = agent.executionProfile || '';
    form.elements['skills'].value = Array.isArray(agent.skills) ? agent.skills.join(', ') : '';
    if (agent.budget) {
      form.elements['budget.runCapUsd'].value = agent.budget.runCapUsd ?? '';
      form.elements['budget.agentDailyCapUsd'].value = agent.budget.agentDailyCapUsd ?? '';
      form.elements['budget.globalDailyCapUsd'].value = agent.budget.globalDailyCapUsd ?? '';
    }
    this.el.querySelector('#profile-workspace').textContent = agent.workspaceId || '—';
    this.el.querySelector('#profile-role').textContent = AGENT_ROLE_DESCRIPTIONS[agent.specialty] || '—';
    const scope = agent.departmentId
      ? `department-scoped (${this._escapeHtml(agent.departmentId)})`
      : 'org-scoped (all agents)';
    this.el.querySelector('#profile-memory-scope').textContent = scope;
    this._renderHealthChip(agent.model);
    const cost = agent.model ? this._costForModel(agent.model.modelId) : null;
    this.el.querySelector('#profile-model-cost').textContent = cost !== null
      ? `tracked spend: $${Number(cost).toFixed(4)}`
      : 'tracked spend: —';
  }

  _renderHealthChip(model) {
    const chip = this.el.querySelector('#profile-model-health');
    const dot = chip.querySelector('.dot');
    const label = chip.querySelector('span');
    const health = model ? this._providerHealthFor(model.provider, model.modelId) : null;
    if (!health) {
      dot.className = 'dot';
      label.textContent = 'no provider configured';
      return;
    }
    dot.className = `dot ${health.ok ? 'online' : ''}`;
    label.textContent = health.ok
      ? `healthy (${health.latencyMs}ms)`
      : health.checkedAt ? 'unhealthy' : 'not tested';
  }

  /** Read every editable profile field from the form into a PUT-able patch. */
  _readProfileForm(form) {
    return {
      name: form.elements['name'].value,
      specialty: form.elements['specialty'].value,
      departmentId: form.elements['departmentId'].value,
      persona: form.elements['persona'].value,
      skin: form.elements['skin'].value,
      model: {
        provider: form.elements['model.provider'].value,
        modelId: form.elements['model.modelId'].value,
        tier: form.elements['model.tier'].value,
        reasoningEffort: form.elements['model.reasoningEffort'].value
      },
      approvalMode: form.elements['approvalMode'].value,
      executionProfile: form.elements['executionProfile'].value,
      skills: form.elements['skills'].value.split(',').map((s) => s.trim()).filter(Boolean),
      budget: {
        runCapUsd: Number(form.elements['budget.runCapUsd'].value) || 0,
        agentDailyCapUsd: Number(form.elements['budget.agentDailyCapUsd'].value) || 0,
        globalDailyCapUsd: Number(form.elements['budget.globalDailyCapUsd'].value) || 0
      }
    };
  }

  async _saveProfile(e) {
    e.preventDefault();
    const form = this.el.querySelector('#agents-profile-form');
    const msg = this.el.querySelector('#profile-form-msg');
    const id = (form.elements['id'].value || this._profileId || '').trim();
    msg.textContent = '';
    msg.className = 'msg';
    if (!id) {
      msg.className = 'msg bad';
      msg.textContent = 'No agent id to save';
      return;
    }
    const data = this._readProfileForm(form);
    try {
      await this.saveProfile(id, data);
      this._closeProfile();
    } catch (err) {
      msg.className = 'msg bad';
      msg.textContent = err.message || 'Save failed';
      console.warn('[NEBULA STATION] AgentManager: profile save failed', err);
    }
  }

  /**
   * Save an agent profile via PUT /api/agents/:id.
   * Emits profile.saved on acceptance, profile.updated after the list refresh,
   * profile.error on validation or transport failure.
   */
  async saveProfile(id, data) {
    const errors = this.validate(data, false);
    if (errors.length > 0) {
      const err = new Error(errors.join('; '));
      bus.emit('profile.error', { id, error: err.message });
      throw err;
    }
    const agent = this.getAgent(id);
    if (!agent) {
      const err = new Error('Agent not found');
      bus.emit('profile.error', { id, error: err.message });
      throw err;
    }
    try {
      const res = await fetch(`${this.apiBase}/api/agents/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `Update failed (${res.status})`);
      }
      const updated = await res.json();
      this._notify(`Profile saved: ${updated.agent.name}`, 'ok');
      bus.emit('profile.saved', { agent: updated.agent, id });
      await this.fetchAgents();
      bus.emit('profile.updated', { agent: updated.agent });
      return updated.agent;
    } catch (e) {
      bus.emit('profile.error', { id, error: e.message });
      console.warn('[NEBULA STATION] AgentManager: profile save failed', e);
      throw e;
    }
  }

  async _delete(id) {
    try {
      await this.deleteAgent(id);
    } catch (e) {
      this._notify(e.message || 'Delete failed', 'bad');
      console.warn('[NEBULA STATION] AgentManager: delete failed', e);
    }
  }

  _select(id) {
    this._editingId = null;
    this._viewingId = id;
    this.el.querySelector('#agents-form').style.display = 'none';
    this.el.querySelector('#agents-detail').style.display = 'block';
    this._renderDetail(id);
    bus.emit('agent.selected', { agent: this.getAgent(id) });
  }

  _closeDetail() {
    this._viewingId = null;
    this.el.querySelector('#agents-detail').style.display = 'none';
  }

  _renderDetail(id) {
    const detail = this.el.querySelector('#agents-detail');
    const agent = this.getAgent(id);
    if (!agent) {
      detail.innerHTML = '<div class="detail-header"><div class="detail-title">Agent</div></div><div class="detail-body">Agent not found.</div>';
      return;
    }
    const m = agent.model || {};
    const b = agent.budget || {};
    detail.innerHTML = `
      <div class="detail-header">
        <div class="detail-title">${this._escapeHtml(agent.name)}</div>
        <button data-agent-id="${agent.id}" data-action="close-detail" class="btn btn-sm btn-ghost">Close</button>
      </div>
      <div class="detail-body">
        <div class="detail-field"><strong>ID</strong><div>${this._escapeHtml(agent.id)}</div></div>
        <div class="detail-field"><strong>Name</strong><div>${this._escapeHtml(agent.name)}</div></div>
        <div class="detail-field"><strong>Specialty</strong><div class="badge specialty-${this._classKey(agent.specialty)}">${this._escapeHtml(agent.specialty)}</div></div>
        <div class="detail-field"><strong>Department</strong><div>${this._escapeHtml(agent.departmentId)}</div></div>
        <div class="detail-field"><strong>Persona</strong><div>${this._escapeHtml(agent.persona)}</div></div>
        <div class="detail-field"><strong>Skin</strong><div>${this._escapeHtml(agent.skin)}</div></div>
        <div class="detail-field"><strong>Model</strong><div><span class="meta-item">${this._escapeHtml(m.provider)}</span> <span class="meta-item">${this._escapeHtml(m.modelId)}</span> <span class="meta-item">${this._escapeHtml(m.tier)}</span> <span class="meta-item">${this._escapeHtml(m.reasoningEffort)}</span></div></div>
        <div class="detail-field"><strong>Approval Mode</strong><div>${this._escapeHtml(agent.approvalMode)}</div></div>
        <div class="detail-field"><strong>Execution Profile</strong><div>${this._escapeHtml(agent.executionProfile)}</div></div>
        <div class="detail-field"><strong>Skills</strong><div>${this._escapeHtml(Array.isArray(agent.skills) ? agent.skills.join(', ') : '')}</div></div>
        <div class="detail-field"><strong>Workspace</strong><div>${this._escapeHtml(agent.workspaceId)}</div></div>
        <div class="detail-field"><strong>Budget (run / agent-daily / global)</strong><div>$${Number(b.runCapUsd || 0)} / $${Number(b.agentDailyCapUsd || 0)} / $${Number(b.globalDailyCapUsd || 0)}</div></div>
        <div class="detail-field"><strong>Created</strong><div>${new Date(agent.createdAt || 0).toISOString()}</div></div>
        <div class="detail-field"><strong>Updated</strong><div>${new Date(agent.updatedAt || 0).toISOString()}</div></div>
      </div>
      <div class="form-actions" style="margin-top:6px">
        <button data-agent-id="${agent.id}" data-action="edit-agent" class="btn btn-primary">Configure</button>
        <button data-agent-id="${agent.id}" data-action="profile-agent" class="btn btn-sm">Profile</button>
        <button data-agent-id="${agent.id}" data-action="delete-agent" class="btn btn-sm btn-danger">Delete</button>
      </div>
    `;
  }

  _notify(message, kind) {
    const prev = this.el.querySelector('#agents-msg');
    if (!prev) return;
    prev.textContent = message;
    prev.className = `msg ${kind || ''}`;
    if (kind === 'ok') {
      setTimeout(() => { prev.textContent = ''; prev.className = 'msg'; }, 2000);
    }
  }

  _escapeHtml(text) {
    if (text == null) return '';
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
}
