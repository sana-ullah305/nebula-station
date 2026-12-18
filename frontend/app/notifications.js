/*
 * NEBULA STATION — app/notifications.js
 * Notifications Center: system + channel notifications, dismissible.
 *
 * Reads real notifications from the sidecar (GET /api/notifications) and
 * dismisses them via POST /api/notifications/:id/dismiss. Every notification
 * represents real application state produced by the sidecar; no simulated
 * notifications are shown.
 *
 * Publishes notification.* events on the shared U.bus and reacts to the same
 * events arriving over the SSE sidecar stream for real-time updates.
 *
 * Renders a DOM panel over the CRT canvas, following the existing UI overlay
 * pattern (dark NEBULA palette, monospace, type/status badges) used by
 * Approval Queue (app/approvals.js), OUTBOX (app/deliverables.js) and Task
 * Management (app/tasks.js).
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

export const NOTIFICATION_TYPE = {
  SYSTEM: 'system',
  APPROVAL: 'approval',
  TASK: 'task',
  CHANNEL: 'channel'
};

const TYPE_LABELS = {
  system: 'SYSTEM',
  approval: 'APPROVAL',
  task: 'TASK',
  channel: 'CHANNEL'
};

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

function typeClass(type) {
  switch (type) {
    case NOTIFICATION_TYPE.SYSTEM: return 'badge-bad';
    case NOTIFICATION_TYPE.APPROVAL: return 'badge-warn';
    case NOTIFICATION_TYPE.TASK: return 'badge-ok';
    case NOTIFICATION_TYPE.CHANNEL: return 'badge-accent';
    default: return 'badge-muted';
  }
}

/**
 * NotificationsCenter — owns the Notifications Center panel and its API calls.
 *
 * Lists system + channel notifications (approval pending, task events, system
 * errors, channel messages) fetched from the sidecar. Each row shows a dismiss
 * button that calls POST /api/notifications/:id/dismiss. Unread notifications
 * are highlighted. Publishes notification.dismissed and notification.list.fetched
 * on the shared U.bus; reacts to notification.created arriving over SSE.
 *
 * Every notification is real sidecar state; nothing here is simulated.
 */
export class NotificationsCenter {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.notifications = [];
    this.unread = 0;

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();

    // Real-time: react to new notifications arriving over SSE.
    bus.on('notification.created', (e) => {
      const n = e?.detail?.notification;
      if (n) {
        this.notifications.unshift(n);
        if (!n.read) this.unread += 1;
        this._render();
        this._updateUnreadBadge();
        bus.emit('notification.list.fetched', { notifications: this.notifications, unread: this.unread });
      }
    });

    // React to dismissals coming from elsewhere (e.g. another client).
    bus.on('notification.dismissed', (e) => {
      const n = e?.detail?.notification;
      if (n && n.id) {
        this.notifications = this.notifications.filter((x) => x.id !== n.id);
        this._render();
        this._updateUnreadBadge();
      }
    });
  }

  /* ---------------------------------------------------------------- public */

  /** Show/hide the panel. Refreshes when shown. */
  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) {
      this.fetch();
    }
    return this;
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'notifications-panel';
    panel.className = 'panel notifications-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">NOTIFICATIONS</div>
        <div class="panel-actions">
          <span id="notifications-unread" class="unread-badge">0</span>
          <button id="notifications-refresh" class="btn btn-sm" title="Refresh">↻</button>
        </div>
      </div>
      <div id="notifications-msg" class="msg"></div>
      <div id="notifications-empty" class="empty" style="display:none">No notifications.</div>
      <div id="notifications-list" class="notification-list"></div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const el = this.el;
    el.querySelector('#notifications-refresh').addEventListener('click', () => this.fetch());

    // Dismiss buttons (delegated).
    el.querySelector('#notifications-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action="dismiss"]');
      if (!btn) return;
      const id = btn.dataset.notificationId;
      await this.dismiss(id);
    });
  }

  /* ---------------------------------------------------------------- data */

  /** Fetch notifications from the sidecar and render. */
  async fetch() {
    const listEl = this.el.querySelector('#notifications-list');
    const empty = this.el.querySelector('#notifications-empty');
    const msgEl = this.el.querySelector('#notifications-msg');
    if (!listEl) return;
    listEl.innerHTML = '';
    empty.style.display = 'none';
    msgEl.textContent = '';

    const params = new URLSearchParams();
    params.set('unread', 'false'); // fetch all (dismissed excluded by API)
    params.set('limit', '50');

    try {
      const res = await fetch(`${this.apiBase}/api/notifications?${params}`);
      if (!res.ok) throw new Error(`Notification list failed (${res.status})`);
      const data = await res.json();
      this.notifications = Array.isArray(data.notifications) ? data.notifications : [];
      this.unread = Number(data.unread) || this.notifications.filter((n) => !n.read).length;
      this._render();
      this._updateUnreadBadge();
      if (this.notifications.length === 0) empty.style.display = 'block';
      bus.emit('notification.list.fetched', { notifications: this.notifications, unread: this.unread });
    } catch (e) {
      msgEl.textContent = `Sidecar unreachable at ${this.apiBase}`;
      msgEl.className = 'msg bad';
      listEl.innerHTML = '';
      empty.style.display = 'block';
      console.warn('[NEBULA STATION] NotificationsCenter: failed to list notifications', e);
      bus.emit('notification.list.fetched', { notifications: [], unread: 0, error: e.message });
    }
  }

  /** Dismiss a notification (POST /api/notifications/:id/dismiss). */
  async dismiss(id) {
    try {
      const res = await fetch(`${this.apiBase}/api/notifications/${encodeURIComponent(id)}/dismiss`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (!res.ok) throw new Error(`Dismiss failed (${res.status})`);
      const data = await res.json();
      this.notifications = this.notifications.filter((n) => n.id !== id);
      this._render();
      this._updateUnreadBadge();
      bus.emit('notification.dismissed', { notification: data.notification, id });
      return data.notification;
    } catch (e) {
      const msgEl = this.el.querySelector('#notifications-msg');
      if (msgEl) { msgEl.textContent = `Dismiss failed: ${e.message}`; msgEl.className = 'msg bad'; }
      bus.emit('notification.error', { id, action: 'dismiss', error: e.message });
      console.warn('[NEBULA STATION] NotificationsCenter: dismiss failed', e);
      throw e;
    }
  }

  /* ---------------------------------------------------------------- rendering */

  _render() {
    const listEl = this.el.querySelector('#notifications-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    for (const n of this.notifications) {
      const row = document.createElement('div');
      row.className = `notification-row${n.read ? '' : ' unread'}`;
      row.innerHTML = `
        <div class="notification-info">
          <div class="notification-header">
            <span class="badge ${typeClass(n.type)}">${escapeHtml(TYPE_LABELS[n.type] || n.type)}</span>
            <span class="notification-time">${formatTime(n.createdAt)}</span>
          </div>
          <div class="notification-title">${escapeHtml(n.title)}</div>
          <div class="notification-body">${escapeHtml(n.body)}${n.sourceId ? ` <span class="notification-source">source: ${escapeHtml(n.sourceId)}</span>` : ''}</div>
        </div>
        <div class="notification-actions">
          <button class="btn btn-sm btn-danger" data-action="dismiss" data-notification-id="${escapeHtml(n.id)}" title="Dismiss">✕</button>
        </div>
      `;
      listEl.appendChild(row);
    }
  }

  _updateUnreadBadge() {
    const badge = this.el.querySelector('#notifications-unread');
    if (badge) {
      badge.textContent = String(this.unread);
      badge.style.display = this.unread > 0 ? 'inline-block' : 'none';
    }
  }
}
