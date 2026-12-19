/*
 * NEBULA STATION — app/providers.js
 * Provider Management UI: lists configured providers, their model catalog
 * and health status, and allows add / edit / test of provider config.
 * Talks to the sidecar provider factory via HTTP (selectProvider,
 * healthCheck, getModels, catalog-cache).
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

const PROVIDER_TYPES = [
  { value: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { value: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com' },
  { value: 'openai-compatible', label: 'OpenAI-compatible', baseUrl: 'https://api.openai.com/v1' },
  { value: 'gemini', label: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
  { value: 'codex', label: 'Codex CLI', baseUrl: '' },
  { value: 'claude-cli', label: 'Claude CLI', baseUrl: '' },
  { value: 'ollama', label: 'Ollama', baseUrl: 'http://localhost:11434' }
];

const REASONING_EFFORTS = ['none', 'low', 'medium', 'high'];

/**
 * ProviderManager — owns the provider management panel and its API calls.
 * Renders a DOM panel over the CRT canvas, following the existing UI overlay
 * pattern (dark NEBULA palette, monospace, pointer-events: auto on controls).
 */
export class ProviderManager {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.providers = [];
    this.costSummary = null;
    this._editingId = null;

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this.fetchProviders();
  }

  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'flex' : 'none';
    if (hidden) this.fetchProviders();
    return this;
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'providers-panel';
    panel.className = 'panel providers-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">Provider Management</div>
        <button id="providers-add" class="btn btn-primary">+ Add Provider</button>
      </div>
      <div id="providers-empty" class="empty" style="display:none">No providers configured. Add one to connect a model gateway.</div>
      <div id="providers-list" class="provider-list"></div>
      <form id="providers-form" class="provider-form" style="display:none">
        <div class="form-title">Provider Configuration</div>
        <input type="hidden" name="id">
        <div class="form-row">
          <label>Type</label>
          <select name="provider">${PROVIDER_TYPES.map(p => `<option value="${p.value}">${p.label}</option>`).join('')}</select>
        </div>
        <div class="form-row">
          <label>API Key</label>
          <input name="key" type="password" placeholder="sk-…">
        </div>
        <div class="form-row">
          <label>Base URL</label>
          <input name="baseUrl" placeholder="https://api.example.com/v1">
        </div>
        <div class="form-row">
          <label>Model ID</label>
          <input name="modelId" placeholder="e.g. claude-3-5-sonnet-20241022">
        </div>
        <div class="form-row">
          <label>Reasoning Effort</label>
          <select name="reasoningEffort">${REASONING_EFFORTS.map(e => `<option value="${e}">${e}</option>`).join('')}</select>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">Save Provider</button>
          <button type="button" id="providers-form-cancel" class="btn btn-ghost">Cancel</button>
          <div id="providers-form-msg" class="msg"></div>
        </div>
      </form>
      <div id="providers-msg" class="msg"></div>
      <div id="providers-cost" class="cost-card">
        <div class="cost-title">Cost Tracking (per model)</div>
        <div class="cost-total">Total: <span id="cost-total">$0.0000</span></div>
        <div id="cost-list" class="cost-list"></div>
      </div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const add = this.el.querySelector('#providers-add');
    const cancel = this.el.querySelector('#providers-form-cancel');
    const form = this.el.querySelector('#providers-form');
    const list = this.el.querySelector('#providers-list');

    add.addEventListener('click', () => this._openForm());
    cancel.addEventListener('click', (e) => { e.preventDefault(); this._closeForm(); });
    form.addEventListener('submit', (e) => this._save(e));

    // Delegated row actions: Test / Models / Edit / Delete
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const id = btn.dataset.providerId;
      if (btn.dataset.action === 'test') this._test(id);
      else if (btn.dataset.action === 'models') this._fetchModels(id);
      else if (btn.dataset.action === 'edit') this._openForm(id);
      else if (btn.dataset.action === 'delete') this._delete(id);
    });
  }

  /* ---------------------------------------------------------------- data */

  async fetchProviders() {
    try {
      const res = await fetch(`${this.apiBase}/api/providers`);
      if (!res.ok) throw new Error(`Providers list failed (${res.status})`);
      const data = await res.json();
      this.providers = Array.isArray(data.providers) ? data.providers : [];
      this._renderList();
      this._notify('Providers loaded', 'ok');
      bus.emit('provider.list.changed', { providers: this.providers });
    } catch (e) {
      this._notify(`Sidecar unreachable at ${this.apiBase}`, 'bad');
      this.el.querySelector('#providers-list').innerHTML = '';
      this.el.querySelector('#providers-empty').style.display = 'block';
      console.warn('[NEBULA STATION] ProviderManager: failed to list providers', e);
    }
    await this.fetchCosts();
  }

  /* ---------------------------------------------------------------- cost tracking */

  async fetchCosts() {
    try {
      const res = await fetch(`${this.apiBase}/api/providers/cost`);
      if (!res.ok) throw new Error(`Cost summary failed (${res.status})`);
      const data = await res.json();
      this.costSummary = data || {};
      this._renderCosts();
      bus.emit('provider.cost.fetched', { summary: this.costSummary });
    } catch (e) {
      // Cost tracking is a best-effort overlay; sidecar may be older version.
      console.warn('[NEBULA STATION] ProviderManager: failed to fetch cost summary', e);
    }
  }

  _costForModel(modelId) {
    if (!modelId) return null;
    const byModel = (this.costSummary && this.costSummary.byModel) || {};
    return byModel[modelId] !== undefined ? byModel[modelId] : null;
  }

  _renderCosts() {
    const card = this.el.querySelector('#providers-cost');
    const totalEl = this.el.querySelector('#cost-total');
    const list = this.el.querySelector('#cost-list');
    const summary = this.costSummary || {};
    const byModel = summary.byModel || {};
    const total = summary.totalCost || 0;
    const entries = Object.entries(byModel).sort((a, b) => b[1] - a[1]);

    totalEl.textContent = `$${total.toFixed(4)}`;
    if (entries.length === 0) {
      list.innerHTML = '<div class="cost-empty">No usage tracked yet.</div>';
      card.style.display = 'none';
    } else {
      list.innerHTML = entries.map(([model, cost]) => `
        <div class="cost-row">
          <span class="cost-model">${this._escapeHtml(String(model))}</span>
          <span class="cost-amount">$${Number(cost).toFixed(4)}</span>
        </div>
      `).join('');
      card.style.display = 'block';
    }
  }

  _escapeHtml(text) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return String(text).replace(/[&<>"']/g, (m) => map[m]);
  }

  async _create(provider) {
    const res = await fetch(`${this.apiBase}/api/providers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(provider)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Create failed (${res.status})`);
    return data;
  }

  async _update(id, provider) {
    const res = await fetch(`${this.apiBase}/api/providers/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(provider)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Update failed (${res.status})`);
    return data;
  }

  async _delete(id) {
    if (!confirm('Delete this provider config?')) return;
    const res = await fetch(`${this.apiBase}/api/providers/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error(`Delete failed (${res.status})`);
    this._notify('Provider deleted', 'ok');
    this.fetchProviders();
  }

  async _test(id) {
    const provider = this.providers.find(p => p.id === id);
    if (!provider) return;
    const btn = this.el.querySelector(`button[data-action="test"][data-provider-id="${id}"]`);
    const prev = btn ? btn.textContent : '';
    if (btn) { btn.textContent = 'testing…'; btn.disabled = true; }
    try {
      const res = await fetch(`${this.apiBase}/api/providers/${id}/test`, { method: 'POST' });
      const result = await res.json();
      if (result.ok) {
        this._notify(`Provider "${provider.provider}" healthy (${result.latencyMs}ms)`, 'ok');
        bus.emit('provider.health.checked', { id, ok: true, latencyMs: result.latencyMs });
      } else {
        this._notify(`Provider "${provider.provider}" unhealthy: ${result.error || 'check failed'}`, 'bad');
        bus.emit('provider.health.checked', { id, ok: false, error: result.error });
      }
      this.fetchProviders(); // refresh health dot
    } catch (e) {
      this._notify(`Test failed: ${e.message}`, 'bad');
    } finally {
      if (btn) { btn.textContent = prev; btn.disabled = false; }
    }
  }

  async _fetchModels(id) {
    const provider = this.providers.find(p => p.id === id);
    if (!provider) return;
    const btn = this.el.querySelector(`button[data-action="models"][data-provider-id="${id}"]`);
    const prev = btn ? btn.textContent : '';
    if (btn) { btn.textContent = 'loading…'; btn.disabled = true; }
    try {
      const res = await fetch(`${this.apiBase}/api/providers/${id}/models`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Models failed (${res.status})`);
      this._notify(`Models for "${provider.provider}": ${data.models.length} found`, 'ok');
      bus.emit('provider.models.fetched', { id, models: data.models, error: data.error });
      this.fetchProviders(); // refresh model count
    } catch (e) {
      this._notify(`Models failed: ${e.message}`, 'bad');
    } finally {
      if (btn) { btn.textContent = prev; btn.disabled = false; }
    }
  }

  /* ---------------------------------------------------------------- form */

  _openForm(id = null) {
    this._editingId = id;
    const form = this.el.querySelector('#providers-form');
    const formMsg = this.el.querySelector('#providers-form-msg');
    formMsg.textContent = '';
    formMsg.className = 'msg';

    if (id) {
      const provider = this.providers.find(p => p.id === id);
      if (!provider) return;
      form.querySelector('input[name="id"]').value = provider.id || '';
      form.querySelector('select[name="provider"]').value = provider.provider || 'openrouter';
      form.querySelector('input[name="key"]').value = '';
      form.querySelector('input[name="baseUrl"]').value = provider.baseUrl || '';
      form.querySelector('input[name="modelId"]').value = provider.modelId || '';
      form.querySelector('select[name="reasoningEffort"]').value = provider.reasoningEffort || 'none';
      form.querySelector('.form-title').textContent = 'Edit Provider';
    } else {
      form.reset();
      form.querySelector('input[name="id"]').value = '';
      form.querySelector('select[name="provider"]').value = 'openrouter';
      form.querySelector('input[name="key"]').value = '';
      form.querySelector('input[name="baseUrl"]').value = '';
      form.querySelector('input[name="modelId"]').value = '';
      form.querySelector('select[name="reasoningEffort"]').value = 'none';
      form.querySelector('.form-title').textContent = 'Add Provider';
    }
    form.style.display = 'block';
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  _closeForm() {
    this._editingId = null;
    const form = this.el.querySelector('#providers-form');
    form.style.display = 'none';
    form.querySelector('#providers-form-msg').textContent = '';
  }

  async _save(e) {
    e.preventDefault();
    const form = this.el.querySelector('#providers-form');
    const formMsg = this.el.querySelector('#providers-form-msg');
    const formData = new FormData(form);
    const provider = {
      provider: formData.get('provider'),
      key: formData.get('key'),
      baseUrl: formData.get('baseUrl'),
      modelId: formData.get('modelId'),
      reasoningEffort: formData.get('reasoningEffort') === 'none' ? null : formData.get('reasoningEffort')
    };
    if (!provider.provider) {
      this._showFormMsg('Provider type is required', 'bad');
      return;
    }
    try {
      if (this._editingId) {
        await this._update(this._editingId, provider);
        this._notify('Provider updated', 'ok');
      } else {
        await this._create(provider);
        this._notify('Provider created', 'ok');
      }
      this._closeForm();
      this.fetchProviders();
    } catch (err) {
      this._showFormMsg(err.message, 'bad');
    }
  }

  /* ---------------------------------------------------------------- rendering */

  _renderList() {
    const list = this.el.querySelector('#providers-list');
    const empty = this.el.querySelector('#providers-empty');
    if (!this.providers || this.providers.length === 0) {
      list.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';
    list.innerHTML = this.providers.map(provider => this._rowHtml(provider)).join('');
    this._renderCosts();
  }

  _rowHtml(p) {
    const healthy = !!p.health;
    const latency = p.healthCheckedAt ? ` (${p.latencyMs || 0}ms)` : '';
    const dot = `<span class="dot ${healthy ? 'online' : ''}" title="${healthy ? 'healthy' : 'unchecked/unhealthy'}${latency}"></span>`;
    const healthLabel = healthy ? 'healthy' : p.healthCheckedAt ? 'unhealthy' : 'not tested';
    const modelsHtml = p.modelsCount
      ? `<span class="models">${p.modelsCount} model${p.modelsCount === 1 ? '' : 's'}</span>`
      : `<span class="models" style="opacity:.6">models not fetched</span>`;
    const cost = this._costForModel(p.modelId);
    const costHtml = cost !== null
      ? `<span class="cost">$${Number(cost).toFixed(4)}</span>`
      : `<span class="cost" style="opacity:.6">—</span>`;
    return `
      <div class="provider-row">
        <div class="provider-info">
          <span class="badge badge-${this._badgeClass(p.provider)}">${p.provider}</span>
          <div class="provider-model">${p.modelId || '—'}</div>
          <div class="provider-url">${p.baseUrl || '—'}</div>
        </div>
        <div class="provider-health">
          ${dot} <span class="health-label ${healthy ? 'ok' : 'bad'}">${healthLabel}${latency}</span>
        </div>
        <div class="provider-models">${modelsHtml}</div>
        <div class="provider-cost">${costHtml}</div>
        <div class="provider-actions">
          <button class="btn btn-sm" data-action="test" data-provider-id="${p.id}" title="Run health check">Test</button>
          <button class="btn btn-sm" data-action="models" data-provider-id="${p.id}" title="Fetch model catalog">Models</button>
          <button class="btn btn-sm" data-action="edit" data-provider-id="${p.id}" title="Edit provider config">Edit</button>
          <button class="btn btn-sm btn-danger" data-action="delete" data-provider-id="${p.id}" title="Delete provider">Delete</button>
        </div>
      </div>
    `;
  }

  _badgeClass(provider) {
    const map = {
      openrouter: 'ok',
      anthropic: 'ok',
      'openai-compatible': 'warn',
      gemini: 'warn',
      codex: 'muted',
      'claude-cli': 'muted',
      ollama: 'muted'
    };
    return map[provider] || 'muted';
  }

  /* ---------------------------------------------------------------- notifications */

  _notify(message, kind = 'ok') {
    const msg = this.el.querySelector('#providers-msg');
    msg.textContent = message;
    msg.className = `msg ${kind}`;
    msg.style.display = 'block';
    setTimeout(() => { msg.style.display = 'none'; }, 4000);
    bus.emit('provider.notify', { message, kind });
  }

  _showFormMsg(message, kind) {
    const msg = this.el.querySelector('#providers-form-msg');
    msg.textContent = message;
    msg.className = `msg ${kind}`;
    msg.style.display = 'block';
  }
}

/** Expose for console debugging. */
window.__NEBULA_PROVIDERS__ = window.__NEBULA_PROVIDERS__ || {};
window.__NEBULA_PROVIDERS__.manager = null;
