/*
 * NEBULA STATION — app/departments.js
 * Department Management (rooms, objects, capabilities).
 *
 * Owns the Department Management panel: lists departments (rooms) with their
 * placed objects and derived capability grants, lets the owner place new
 * objects into a room (each placed object is a real capability grant), and
 * revoke grants by removing objects. All mutations happen on the shared
 * WorldModel (the station map from T011) and are announced on the bus as
 * department.selected / object.placed / grant.updated.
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
import { CAP_REGISTRY, ROOM_NAMES } from './worldmodel.js';

const API_BASE = 'http://localhost:8787';

/** Object types that can be placed (keys of the capability registry). */
const OBJECT_TYPES = Object.keys(CAP_REGISTRY);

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
 * DepartmentManager — owns the Department Management panel.
 *
 * Reads the station map from the WorldModel (rooms, objects, doors, agents,
 * capabilities derived from placed objects) and exposes three actions:
 *   - browse departments / rooms with objects and grants
 *   - place an object into a room (creates a capability grant)
 *   - revoke a grant by removing a placed object
 *
 * Every state change is reflected on the shared WorldModel and announced on
 * bus (department.selected, object.placed, grant.updated).
 */
export class DepartmentManager {
  constructor({ model, containerId = 'ui', apiBase = API_BASE } = {}) {
    if (!model) throw new Error('DepartmentManager: a WorldModel is required');
    this.model = model;
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.selectedId = null;

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this._render();
  }

  /* ---------------------------------------------------------------- public */

  /** Show/hide the panel. Re-renders when shown. */
  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) this._render();
    return this;
  }

  /** Return the WorldModel this manager edits. */
  getModel() {
    return this.model;
  }

  /** Return the currently selected department record, or null. */
  getSelectedDepartment() {
    return this.selectedId ? this.model.getRoom(this.selectedId) : null;
  }

  /** Select a department and show its grants detail. */
  selectDepartment(roomId) {
    this.selectedId = roomId;
    this._render();
    const dept = this.model.getRoom(roomId);
    if (dept) bus.emit('department.selected', { department: dept });
    return this;
  }

  /* ---------------------------------------------------------------- actions */

  /** Place an object into a room, creating a capability grant. */
  async placeObject(roomId, { instanceId, objectType, x, y } = {}) {
    const room = this.model.getRoom(roomId);
    if (!room) throw new Error(`DepartmentManager: unknown room ${roomId}`);
    if (!objectType || !CAP_REGISTRY[objectType]) {
      throw new Error(`DepartmentManager: unknown object type ${objectType}`);
    }
    const instance = instanceId || `${objectType}-${Date.now()}`;
    const object = this.model.addObject(roomId, {
      instanceId: instance, objectType, x: Number(x) || 0, y: Number(y) || 0
    });
    const capabilities = this.model.roomCapabilities(roomId);
    bus.emit('object.placed', {
      departmentId: roomId, department: room, instance, objectType, x: object.x, y: object.y, capabilities
    });
    this._notify(`Placed ${objectType} in ${room.name}`, 'ok');
    this._render();
    return object;
  }

  /** Remove a placed object, revoking its capability grant. */
  removeObject(instanceId) {
    const object = this.model.objects.find((o) => o.instanceId === instanceId);
    if (!object) return false;
    const room = this.model.getRoom(object.roomId);
    const capabilities = this.model.roomCapabilities(object.roomId);
    const ok = this.model.removeObject(instanceId);
    if (ok) {
      bus.emit('grant.updated', {
        departmentId: object.roomId, department: room, instanceId, objectType: object.objectType,
        action: 'removed', capabilities
      });
      this._notify(`Revoked ${object.objectType} grant in ${room ? room.name : '(unknown)'}`, 'ok');
      this._render();
    }
    return ok;
  }

  /* ---------------------------------------------------------------- event binding */

  _bind() {
    const el = this.el;

    // Place object form.
    el.querySelector('#departments-place').addEventListener('click', (e) => {
      e.preventDefault();
      const roomId = el.querySelector('#departments-place-room').value;
      const objectType = el.querySelector('#departments-object-type').value;
      const x = el.querySelector('#departments-object-x').value;
      const y = el.querySelector('#departments-object-y').value;
      this.placeObject(roomId, { objectType, x, y }).catch((err) => {
        this._notify(`Place failed: ${err.message}`, 'bad');
      });
    });

    el.querySelector('#departments-refresh').addEventListener('click', () => this._render());

    // Delegated row actions: select department / revoke grant / back.
    el.querySelector('#departments-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.action === 'select') this.selectDepartment(btn.dataset.deptId);
    });

    el.querySelector('#departments-detail').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.action === 'revoke') {
        this.removeObject(btn.dataset.instanceId);
      } else if (btn.dataset.action === 'back') {
        this.selectedId = null;
        this._render();
      }
    });
  }

  /* ---------------------------------------------------------------- rendering */

  _render() {
    const list = this.el.querySelector('#departments-list');
    const detail = this.el.querySelector('#departments-detail');
    const empty = this.el.querySelector('#departments-empty');
    if (!list) return;
    list.innerHTML = '';
    empty.style.display = 'none';
    detail.style.display = 'none';

    const departments = this.model.rooms;
    if (departments.length === 0) {
      empty.style.display = 'block';
      empty.textContent = 'No departments on the station map.';
      return;
    }

    list.innerHTML = departments.map((d) => this._departmentRowHtml(d)).join('');
    this._renderRoomSelect(departments);

    if (this.selectedId) {
      const dept = this.model.getRoom(this.selectedId);
      if (dept) {
        list.style.display = 'none';
        detail.style.display = 'block';
        detail.innerHTML = this._detailHtml(dept);
      }
    }
  }

  _departmentRowHtml(d) {
    const objects = d.objects || [];
    const caps = this.model.roomCapabilities(d.id);
    const selected = this.selectedId === d.id ? ' selected' : '';
    return `
      <div class="department-row${selected}">
        <div class="department-info">
          <div class="department-name">${this._escapeHtml(d.name || d.id)}</div>
          <div class="department-meta">
            <span class="meta-item">type: ${this._escapeHtml(d.type)}</span>
            <span class="meta-item">objects: ${objects.length}</span>
            <span class="meta-item">grants: ${caps.length}</span>
          </div>
          <div class="department-objects">
            ${objects.map((o) => `<span class="obj-badge">${this._escapeHtml(o.objectType)}</span>`).join('') || '<span class="empty">no objects</span>'}
          </div>
          <div class="department-caps">
            ${caps.map((c) => `<span class="cap-badge">${this._escapeHtml(c)}</span>`).join('') || '<span class="empty">no grants</span>'}
          </div>
        </div>
        <div class="department-actions">
          <button class="btn btn-sm" data-action="select" data-dept-id="${this._escapeHtml(d.id)}" title="View grants">${this.selectedId === d.id ? 'Viewing' : 'Select'}</button>
        </div>
      </div>
    `;
  }

  _renderRoomSelect(departments) {
    const sel = this.el.querySelector('#departments-place-room');
    if (!sel) return;
    const current = sel.value;
    sel.innerHTML = departments.map((d) => {
      const selected = d.id === current ? ' selected' : '';
      return `<option value="${this._escapeHtml(d.id)}"${selected}>${this._escapeHtml(d.name || d.id)} (${this._escapeHtml(d.type)})</option>`;
    }).join('');
    // Re-apply selection if it was lost (innerHTML reset resets value).
    if (departments.some((d) => d.id === current)) sel.value = current;
  }

  _detailHtml(dept) {
    const objects = dept.objects || [];
    const name = this._escapeHtml(dept.name || dept.id);
    return `
      <div class="panel-header">
        <div class="panel-title">Grants — ${name}</div>
        <div class="panel-actions">
          <button class="btn btn-sm" data-action="back">← Back to departments</button>
        </div>
      </div>
      <div class="detail-meta">
        <div><strong>Department:</strong> ${name}</div>
        <div><strong>Type:</strong> ${this._escapeHtml(dept.type)}</div>
        <div><strong>Placed objects:</strong> ${objects.length}</div>
        <div><strong>Active grants:</strong> ${this.model.roomCapabilities(dept.id).length}</div>
      </div>
      <div class="grant-list">
        ${objects.length === 0
          ? '<div class="empty">No objects placed in this department — no capability grants.</div>'
          : objects.map((o) => {
              const caps = (this.model.capRegistry[o.objectType] || []).map(String);
              return `
                <div class="grant-row">
                  <div class="grant-info">
                    <div class="grant-object">${this._escapeHtml(o.objectType)} <span class="obj-id">(${this._escapeHtml(o.instanceId)})</span></div>
                    <div class="grant-caps">grants: ${caps.join(', ') || 'none'}</div>
                    <div class="grant-meta">at (${o.x}, ${o.y})</div>
                  </div>
                  <div class="grant-actions">
                    <button class="btn btn-danger btn-sm" data-action="revoke" data-instance-id="${this._escapeHtml(o.instanceId)}" title="Revoke grant">Revoke</button>
                  </div>
                </div>
              `;
            }).join('')
        }
      </div>
      <div class="place-note">
        <strong>Place a new object:</strong> use the form above to place an object into
        "${name}"; each placed object is a live capability grant.
      </div>
    `;
  }

  /* ---------------------------------------------------------------- element creation */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'departments-panel';
    panel.className = 'panel departments-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">Department Management</div>
        <div class="panel-actions">
          <button id="departments-refresh" class="btn btn-sm" title="Refresh station map">↻</button>
        </div>
      </div>
      <div id="departments-msg" class="msg"></div>

      <div class="place-form">
        <div class="form-title">Place object → create capability grant</div>
        <div class="form-row">
          <label>Department</label>
          <select id="departments-place-room"></select>
        </div>
        <div class="form-row">
          <label>Object type</label>
          <select id="departments-object-type">
            ${OBJECT_TYPES.map((t) => `<option value="${t}">${t}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <label>X</label>
          <input id="departments-object-x" type="number" value="3">
        </div>
        <div class="form-row">
          <label>Y</label>
          <input id="departments-object-y" type="number" value="3">
        </div>
        <div class="form-actions">
          <button id="departments-place" class="btn btn-primary">Place object</button>
          <div id="departments-place-hint" class="empty">Placed objects grant their room's capabilities.</div>
        </div>
      </div>

      <div id="departments-empty" class="empty" style="display:none">No departments on the station map.</div>
      <div id="departments-list" class="department-list"></div>
      <div id="departments-detail" class="detail" style="display:none"></div>
    `;
    return panel;
  }

  /* ---------------------------------------------------------------- notifications */

  _notify(message, kind = 'ok') {
    const msg = this.el.querySelector('#departments-msg');
    msg.textContent = message;
    msg.className = `msg ${kind}`;
    msg.style.display = 'block';
    setTimeout(() => { msg.style.display = 'none'; }, 4000);
  }

  _escapeHtml(text) {
    return escapeHtml(text);
  }
}

/** Expose for console debugging. */
if (typeof window !== 'undefined') {
  window.__NEBULA_DEPARTMENTS__ = { manager: null };
}
