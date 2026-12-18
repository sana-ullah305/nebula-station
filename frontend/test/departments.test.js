/**
 * @fileoverview Unit tests for NEBULA STATION DepartmentManager.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { bus } from '../app/bus.js';

/* ---------------------------------------------------------------- minimal DOM mock */

function createEl(doc) {
  let _html = '';
  let _text = '';
  const el = {
    _children: [], _className: '', _style: {}, _attrs: {}, _listeners: new Map(),
    tagName: 'DIV', id: '', className: '', style: {}, value: '', dataset: {},
    appendChild(child) { this._children.push(child); return child; },
    querySelector(sel) {
      if (doc && sel && sel.startsWith('#')) return doc.get(sel.slice(1));
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    },
    setAttribute(k, v) { this._attrs[k] = v; },
    scrollIntoView() {},
    get innerHTML() { return _html; },
    set innerHTML(v) { _html = String(v); },
    get textContent() { return _text; },
    set textContent(v) { _text = String(v); }
  };
  el.style = el;
  el.style.display = el.style.display || '';
  return el;
}

function createMockDocument() {
  const els = {};
  function get(id) {
    if (!els[id]) els[id] = createEl(null);
    els[id].id = id;
    return els[id];
  }
  const doc = {
    getElementById(id) { return id === 'ui' ? get('ui') : null; },
    createElement(tag) { return createEl(doc); },
    get
  };
  doc.body = createEl(doc);
  return { doc, get };
}

/* ---------------------------------------------------------------- tests */

describe('DepartmentManager', () => {
  let realDocument;
  let dom;

  beforeEach(async () => {
    realDocument = globalThis.document;
    dom = createMockDocument();
    globalThis.document = dom.doc;
  });

  afterEach(() => {
    globalThis.document = realDocument;
    bus.removeAllListeners();
  });

  async function makeManager(model) {
    const { DepartmentManager } = await import('../app/departments.js');
    return new DepartmentManager({ model, containerId: 'ui' });
  }

  it('constructs and appends the department panel', async () => {
    const { createDefaultWorldModel } = await import('../app/worldmodel.js');
    const model = createDefaultWorldModel();
    const mgr = await makeManager(model);
    assert.ok(mgr.el);
    assert.strictEqual(mgr.el.id, 'departments-panel');
    assert.ok(mgr.container);
    assert.strictEqual(mgr.getModel(), model);
    assert.strictEqual(mgr.getSelectedDepartment(), null);
  });

  it('lists all departments with objects and grants', async () => {
    const { createDefaultWorldModel } = await import('../app/worldmodel.js');
    const model = createDefaultWorldModel();
    const mgr = await makeManager(model);
    mgr._render();
    const list = dom.get('departments-list');
    const html = list.innerHTML;
    assert.ok(html.includes('Command Center'), 'missing Command Center');
    assert.ok(html.includes('Research Laboratory'), 'missing Research Laboratory');
    assert.ok(html.includes('Factory Bay'), 'missing Factory Bay');
    assert.ok(html.includes('Creative Studio'), 'missing Creative Studio');
    assert.ok(html.includes('Comms Department'), 'missing Comms Department');
    assert.ok(html.includes('Finance/Dev Lab'), 'missing Finance/Dev Lab');
    assert.ok(html.includes('Storage/OUTBOX'), 'missing Storage/OUTBOX');
  });

  it('selecting a department emits department.selected', async () => {
    const { createDefaultWorldModel } = await import('../app/worldmodel.js');
    const model = createDefaultWorldModel();
    const mgr = await makeManager(model);
    let emitted = null;
    bus.on('department.selected', (e) => { emitted = e; });

    mgr.selectDepartment('bridge');

    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'department.selected');
    assert.strictEqual(emitted.detail.department.id, 'bridge');
    assert.strictEqual(emitted.detail.department.name, 'Command Center');
    assert.strictEqual(mgr.getSelectedDepartment().id, 'bridge');
  });

  it('placeObject adds an object, updates capabilities and emits object.placed', async () => {
    const { createDefaultWorldModel } = await import('../app/worldmodel.js');
    const model = createDefaultWorldModel();
    const mgr = await makeManager(model);
    let emitted = null;
    bus.on('object.placed', (e) => { emitted = e; });

    const before = model.roomCapabilities('bridge');
    assert.ok(before.includes('compute'), 'bridge starts with compute');

    const object = await mgr.placeObject('bridge', { objectType: 'notebook', x: 1, y: 1 });

    assert.ok(object);
    assert.strictEqual(object.objectType, 'notebook');
    assert.strictEqual(object.roomId, 'bridge');
    assert.strictEqual(object.x, 1);
    assert.strictEqual(object.y, 1);
    assert.ok(model.objects.find((o) => o.instanceId === object.instanceId), 'object stored in model');

    const after = model.roomCapabilities('bridge');
    assert.ok(after.includes('memory'), 'bridge now grants memory from notebook');
    assert.ok(after.includes('todo'), 'bridge now grants todo from notebook');

    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'object.placed');
    assert.strictEqual(emitted.detail.departmentId, 'bridge');
    assert.strictEqual(emitted.detail.objectType, 'notebook');
    assert.ok(emitted.detail.capabilities.includes('memory'));
  });

  it('removeObject revokes a grant and emits grant.updated', async () => {
    const { createDefaultWorldModel } = await import('../app/worldmodel.js');
    const model = createDefaultWorldModel();
    const mgr = await makeManager(model);
    let emitted = null;
    bus.on('grant.updated', (e) => { emitted = e; });

    const object = await mgr.placeObject('research', { objectType: 'cabinet', x: 2, y: 2 });
    assert.ok(model.objects.find((o) => o.instanceId === object.instanceId));
    assert.ok(model.roomCapabilities('research').includes('fs'), 'research grants fs from cabinet');

    const ok = mgr.removeObject(object.instanceId);
    assert.ok(ok);
    assert.ok(!model.objects.find((o) => o.instanceId === object.instanceId), 'object removed from model');

    assert.ok(emitted);
    assert.strictEqual(emitted.type, 'grant.updated');
    assert.strictEqual(emitted.detail.action, 'removed');
    assert.strictEqual(emitted.detail.objectType, 'cabinet');
    assert.strictEqual(emitted.detail.departmentId, 'research');
    assert.strictEqual(emitted.detail.instanceId, object.instanceId);
  });

  it('removeObject returns false for unknown instanceId', async () => {
    const { createDefaultWorldModel } = await import('../app/worldmodel.js');
    const model = createDefaultWorldModel();
    const mgr = await makeManager(model);
    assert.strictEqual(mgr.removeObject('no-such-instance'), false);
  });

  it('placeObject throws on unknown room or object type', async () => {
    const { createDefaultWorldModel } = await import('../app/worldmodel.js');
    const model = createDefaultWorldModel();
    const mgr = await makeManager(model);

    await assert.rejects(() => mgr.placeObject('no-such-room', { objectType: 'computer' }), /unknown room/);
    await assert.rejects(() => mgr.placeObject('bridge', { objectType: 'no-such-type' }), /unknown object type/);
  });
});
