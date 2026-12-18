/*
 * NEBULA STATION — app/settings.js
 * System Settings panel: security (consent mode, E-STOP, budget caps),
 * autonomy (night shift, scheduled execution, autonomous mode) and
 * backup/restore.
 *
 * Reads real settings from the sidecar (GET /api/settings) and mutates them
 * via PUT /api/settings and POST /api/settings/backup|restore. Every setting
 * represents real, persisted system state (sidecar/settings.json plus the
 * night shift / cron state files); nothing here is simulated.
 *
 * Publishes settings.updated, backup.started, backup.completed,
 * restore.started, restore.completed and settings.error on the shared U.bus
 * and reacts to the same events arriving over the SSE sidecar stream for
 * real-time updates.
 *
 * Renders a DOM panel over the CRT canvas, following the existing UI overlay
 * pattern (dark NEBULA palette, monospace) used by Approval Queue
 * (app/approvals.js), Notifications Center (app/notifications.js) and the
 * other panels.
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

const CONSENT_MODES = [
  { value: 'interactive', label: 'INTERACTIVE (consent ladder)' },
  { value: 'autonomous', label: 'AUTONOMOUS (deny by default)' },
  { value: 'full-access', label: 'FULL-ACCESS (bypass tier)' }
];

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

function usd(value) {
  return '$' + Number(value || 0).toFixed(2);
}

/**
 * SettingsManager — owns the System Settings panel and its API calls.
 *
 * Holds the live settings object (security + autonomy + backup) fetched from
 * the sidecar. Consent mode, E-STOP and budget caps are edited in the
 * Security panel; night shift, scheduled execution and autonomous mode in the
 * Autonomy panel. Backup / Restore trigger real sidecar backups of the
 * settings + state files.
 *
 * Every mutation is persisted by the sidecar; the panel only reflects real
 * state. Publishes settings.* and backup.* / restore.* events on U.bus.
 */
export class SettingsManager {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.settings = {
      version: 1,
      updatedAt: 0,
      security: { consentMode: 'interactive', estop: false, budgetCaps: { perRunUsd: 10, perDayUsd: 100, perAgentUsd: 10 } },
      autonomy: { nightShift: { enabled: false }, scheduledExecution: false, autonomousMode: false },
      backup: { lastBackupAt: null, lastRestoreAt: null, backupCount: 0 }
    };
    this.loading = false;
    this.backupBusy = false;
    this.restoreBusy = false;

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();

    // Real-time: settings changed elsewhere (sidecar SSE or another client).
    bus.on('settings.updated', (e) => {
      const s = e?.detail?.settings;
      if (s) { this.settings = s; this._render(); this._updateStatus(); }
    });
    bus.on('backup.completed', (e) => { this._refreshBackupStatus(); });
    bus.on('restore.completed', (e) => { this._refreshBackupStatus(); });
  }

  /* ---------------------------------------------------------------- public */

  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) this.fetch();
    return this;
  }

  /** Fetch settings from the sidecar and render. */
  async fetch() {
    this._setMsg('', null);
    try {
      const res = await fetch(`${this.apiBase}/api/settings`);
      if (!res.ok) throw new Error(`Settings load failed (${res.status})`);
      const data = await res.json();
      this.settings = data && data.settings ? data.settings : data;
      this.loading = false;
      this._render();
      this._updateStatus();
      bus.emit('settings.updated', { settings: this.settings });
    } catch (e) {
      this.loading = false;
      this._setMsg(`Error loading settings: ${e.message}`, 'bad');
      bus.emit('settings.error', { error: e.message, source: 'load' });
    }
    return this;
  }

  /** Persist the current settings to the sidecar (PUT). */
  async save() {
    this._setMsg('', null);
    try {
      const res = await fetch(`${this.apiBase}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.settings)
      });
      if (!res.ok) throw new Error(`Settings save failed (${res.status})`);
      const data = await res.json();
      if (data && data.settings) this.settings = data.settings;
      this._render();
      this._updateStatus();
      bus.emit('settings.updated', { settings: this.settings });
      this._setMsg('Settings saved.', 'ok');
    } catch (e) {
      this._setMsg(`Error saving settings: ${e.message}`, 'bad');
      bus.emit('settings.error', { error: e.message, source: 'save' });
    }
    return this;
  }

  /** Trigger a real backup via the sidecar (POST /api/settings/backup). */
  async backup() {
    if (this.backupBusy) return this;
    this.backupBusy = true;
    this._setBusy(this.el.querySelector('#settings-btn-backup'), true);
    this._setMsg('', null);
    bus.emit('backup.started', { timestamp: Date.now() });
    try {
      const res = await fetch(`${this.apiBase}/api/settings/backup`, { method: 'POST' });
      if (!res.ok) throw new Error(`Backup failed (${res.status})`);
      const data = await res.json();
      if (data && data.settings) this.settings = data.settings;
      this._render();
      this._updateStatus();
      bus.emit('backup.completed', {
        backupDir: data && data.backupDir,
        at: data && data.at,
        count: data && data.count
      });
      this._setMsg(data && data.ok ? 'Backup completed.' : 'Backup finished.', 'ok');
    } catch (e) {
      this._setMsg(`Backup error: ${e.message}`, 'bad');
      bus.emit('settings.error', { error: e.message, source: 'backup' });
    } finally {
      this.backupBusy = false;
      this._setBusy(this.el.querySelector('#settings-btn-backup'), false);
    }
    return this;
  }

  /** Trigger a restore from the latest backup (POST /api/settings/restore). */
  async restore() {
    if (this.restoreBusy) return this;
    this.restoreBusy = true;
    this._setBusy(this.el.querySelector('#settings-btn-restore'), true);
    this._setMsg('', null);
    bus.emit('restore.started', { timestamp: Date.now() });
    try {
      const res = await fetch(`${this.apiBase}/api/settings/restore`, { method: 'POST' });
      if (!res.ok) throw new Error(`Restore failed (${res.status})`);
      const data = await res.json();
      if (data && data.settings) this.settings = data.settings;
      this._render();
      this._updateStatus();
      bus.emit('restore.completed', {
        backupDir: data && data.restoredFrom,
        at: data && data.at
      });
      this._setMsg(data && data.ok ? 'Restore completed.' : 'Restore finished.', 'ok');
    } catch (e) {
      this._setMsg(`Restore error: ${e.message}`, 'bad');
      bus.emit('settings.error', { error: e.message, source: 'restore' });
    } finally {
      this.restoreBusy = false;
      this._setBusy(this.el.querySelector('#settings-btn-restore'), false);
    }
    return this;
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'settings-panel';
    panel.className = 'panel settings-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">SYSTEM SETTINGS</div>
        <div class="panel-actions">
          <span id="settings-version" class="settings-badge">v${this.settings.version}</span>
          <button id="settings-refresh" class="btn btn-sm" title="Refresh">↻</button>
        </div>
      </div>
      <div id="settings-msg" class="msg"></div>

      <div class="settings-section">
        <div class="settings-section-title">SECURITY</div>
        <div class="settings-field">
          <label class="settings-field-label">Consent mode</label>
          <select id="settings-consent-mode">
            ${CONSENT_MODES.map((m) => `<option value="${escapeHtml(m.value)}">${escapeHtml(m.label)}</option>`).join('')}
          </select>
        </div>
        <div class="settings-field">
          <label class="settings-field-label">E-STOP (halt autonomy)</label>
          <button id="settings-estop" class="btn btn-danger btn-sm" type="button">ARMED</button>
          <span class="settings-field-hint">Durable halt — stops night shift / scheduled runs until cleared.</span>
        </div>
        <div class="settings-field">
          <label class="settings-field-label">Budget caps</label>
          <div class="settings-caps">
            <div class="settings-cap">
              <span class="settings-cap-label">Per run</span>
              <input id="settings-cap-per-run" type="number" step="0.01" min="0" />
            </div>
            <div class="settings-cap">
              <span class="settings-cap-label">Per day</span>
              <input id="settings-cap-per-day" type="number" step="0.01" min="0" />
            </div>
            <div class="settings-cap">
              <span class="settings-cap-label">Per agent</span>
              <input id="settings-cap-per-agent" type="number" step="0.01" min="0" />
            </div>
          </div>
        </div>
      </div>

      <div class="settings-section">
        <div class="settings-section-title">AUTONOMY</div>
        <div class="settings-field settings-field-toggle">
          <label class="settings-field-label">Night shift</label>
          <button id="settings-nightshift" class="btn btn-sm settings-toggle" type="button">OFF</button>
          <span class="settings-field-hint">Scheduled night watch runs (beats-per-day leash).</span>
        </div>
        <div class="settings-field settings-field-toggle">
          <label class="settings-field-label">Scheduled execution</label>
          <button id="settings-cron" class="btn btn-sm settings-toggle" type="button">OFF</button>
          <span class="settings-field-hint">Cron-driven scheduled agent runs.</span>
        </div>
        <div class="settings-field settings-field-toggle">
          <label class="settings-field-label">Autonomous mode</label>
          <button id="settings-autonomous" class="btn btn-sm settings-toggle" type="button">OFF</button>
          <span class="settings-field-hint">Agent-initiated runs without commander approval.</span>
        </div>
      </div>

      <div class="settings-section">
        <div class="settings-section-title">BACKUP / RESTORE</div>
        <div class="settings-actions">
          <button id="settings-btn-backup" class="btn btn-primary" type="button">Backup now</button>
          <button id="settings-btn-restore" class="btn btn-sm" type="button">Restore latest</button>
        </div>
        <div class="settings-field">
          <label class="settings-field-label">Backup status</label>
          <div class="settings-backup-status">
            <span class="settings-meta-item">Last backup: <span id="settings-last-backup">—</span></span>
            <span class="settings-meta-item">Last restore: <span id="settings-last-restore">—</span></span>
            <span class="settings-meta-item">Backups: <span id="settings-backup-count">0</span></span>
          </div>
        </div>
      </div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const el = this.el;

    el.querySelector('#settings-refresh').addEventListener('click', () => this.fetch());

    // Consent mode select.
    const consent = el.querySelector('#settings-consent-mode');
    consent.addEventListener('change', () => {
      this.settings.security.consentMode = consent.value;
      this.save();
    });

    // E-STOP toggle.
    const estopBtn = el.querySelector('#settings-estop');
    estopBtn.addEventListener('click', () => {
      this.settings.security.estop = !this.settings.security.estop;
      this._renderToggle(estopBtn, this.settings.security.estop, 'ARMED', 'SAFE');
      this.save();
    });

    // Budget caps inputs (debounced-ish: save on change).
    const capIds = ['settings-cap-per-run', 'settings-cap-per-day', 'settings-cap-per-agent'];
    const capKeys = ['perRunUsd', 'perDayUsd', 'perAgentUsd'];
    capIds.forEach((id, i) => {
      const input = el.querySelector('#' + id);
      input.addEventListener('change', () => {
        const v = Number(input.value);
        if (!Number.isFinite(v) || v < 0) return;
        this.settings.security.budgetCaps[capKeys[i]] = v;
        this.save();
      });
    });

    // Autonomy toggles.
    const toggles = [
      { id: 'settings-nightshift', path: ['autonomy', 'nightShift', 'enabled'] },
      { id: 'settings-cron', path: ['autonomy', 'scheduledExecution'] },
      { id: 'settings-autonomous', path: ['autonomy', 'autonomousMode'] }
    ];
    toggles.forEach(({ id, path }) => {
      const btn = el.querySelector('#' + id);
      const get = () => path.reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), this.settings);
      btn.addEventListener('click', () => {
        const next = !get();
        let obj = this.settings;
        for (let j = 0; j < path.length - 1; j++) obj = obj[path[j]];
        obj[path[path.length - 1]] = next;
        this._renderToggle(btn, next, 'ON', 'OFF');
        this.save();
      });
    });

    // Backup / restore.
    el.querySelector('#settings-btn-backup').addEventListener('click', () => this.backup());
    el.querySelector('#settings-btn-restore').addEventListener('click', () => this.restore());
  }

  /* ---------------------------------------------------------------- rendering */

  _render() {
    const el = this.el;
    const s = this.settings;

    // Consent mode select.
    const consent = el.querySelector('#settings-consent-mode');
    consent.value = s.security.consentMode || 'interactive';

    // E-STOP button.
    const estopBtn = el.querySelector('#settings-estop');
    this._renderToggle(estopBtn, !!s.security.estop, 'ARMED', 'SAFE');

    // Budget caps.
    const caps = s.security.budgetCaps || {};
    el.querySelector('#settings-cap-per-run').value = caps.perRunUsd ?? '';
    el.querySelector('#settings-cap-per-day').value = caps.perDayUsd ?? '';
    el.querySelector('#settings-cap-per-agent').value = caps.perAgentUsd ?? '';

    // Version badge.
    const version = el.querySelector('#settings-version');
    if (version) version.textContent = `v${s.version || 1}`;

    this._updateStatus();
  }

  _updateStatus() {
    const s = this.settings;
    const el = this.el;
    if (el.querySelector('#settings-last-backup'))
      el.querySelector('#settings-last-backup').textContent = formatTime(s.backup.lastBackupAt);
    if (el.querySelector('#settings-last-restore'))
      el.querySelector('#settings-last-restore').textContent = formatTime(s.backup.lastRestoreAt);
    if (el.querySelector('#settings-backup-count'))
      el.querySelector('#settings-backup-count').textContent = Number(s.backup.backupCount) || 0;
  }

  _refreshBackupStatus() {
    // Re-fetch so backup status reflects the sidecar's persisted bookkeeping.
    this.fetch();
  }

  _renderToggle(btn, on, onLabel, offLabel) {
    if (on) {
      btn.textContent = onLabel;
      btn.classList.add('settings-toggle-on');
      btn.classList.remove('settings-toggle-off');
    } else {
      btn.textContent = offLabel;
      btn.classList.add('settings-toggle-off');
      btn.classList.remove('settings-toggle-on');
    }
    btn.setAttribute('aria-pressed', String(on));
  }

  _setBusy(btn, busy) {
    if (!btn) return;
    btn.disabled = busy;
    if (busy) btn.classList.add('settings-busy');
    else btn.classList.remove('settings-busy');
  }

  _setMsg(text, kind) {
    const el = this.el.querySelector('#settings-msg');
    if (!el) return;
    el.textContent = text;
    el.className = 'msg';
    if (text) {
      if (kind === 'ok') el.classList.add('ok');
      else if (kind === 'bad') el.classList.add('bad');
    }
  }
}
