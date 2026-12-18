/**
 * @fileoverview Unit tests for NEBULA STATION WorldModel.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  WorldModel, CAP_REGISTRY, ROOM_OBJECTS, createDefaultWorldModel,
} from '../app/worldmodel.js';

describe('WorldModel', () => {
  it('CAP_REGISTRY maps objects to capabilities', () => {
    assert.ok(Array.isArray(CAP_REGISTRY.computer));
    assert.ok(CAP_REGISTRY.computer.includes('compute'));
    assert.ok(CAP_REGISTRY.orchestrator.includes('team.dispatch'));
  });

  it('createDefaultWorldModel builds 7 rooms', () => {
    const model = createDefaultWorldModel();
    assert.strictEqual(model.rooms.length, 7);
    const ids = model.rooms.map((r) => r.id);
    for (const id of ['bridge', 'research', 'engineering', 'studio', 'mess', 'quarters', 'workshop']) {
      assert.ok(ids.includes(id), `missing room ${id}`);
    }
  });

  it('each room holds its key objects per the mapping table', () => {
    const model = createDefaultWorldModel();
    const report = model.validateKeyObjects();
    for (const [roomId, info] of Object.entries(report)) {
      assert.strictEqual(info.missing.length, 0, `room ${roomId} missing ${info.missing.join(',')}`);
      assert.ok(info.satisfied, `room ${roomId} not satisfied`);
    }
  });

  it('capabilities are derived from room objects (CAP_REGISTRY)', () => {
    const model = createDefaultWorldModel();
    const bridgeCaps = model.roomCapabilities('bridge');
    assert.ok(bridgeCaps.includes('compute'), 'bridge grants compute');
    assert.ok(bridgeCaps.includes('team.dispatch'), 'bridge grants team.dispatch');
    assert.ok(bridgeCaps.includes('station.*'), 'bridge grants station.*');
    assert.ok(bridgeCaps.includes('memory'), 'bridge computer grants memory');

    const researchCaps = model.roomCapabilities('research');
    assert.ok(researchCaps.includes('web'), 'research grants web');
    assert.ok(researchCaps.includes('fs'), 'research grants fs');
    assert.ok(researchCaps.includes('memory'), 'research grants memory');
  });

  it('adding and removing objects changes capabilities', () => {
    const model = new WorldModel();
    model.addRoom({ id: 'r1', type: 'bridge', w: 6, h: 6 });
    assert.deepStrictEqual(model.roomCapabilities('r1'), []);

    model.addObject('r1', { instanceId: 'o1', objectType: 'computer', x: 1, y: 1 });
    assert.ok(model.roomCapabilities('r1').includes('compute'));

    model.removeObject('o1');
    assert.deepStrictEqual(model.roomCapabilities('r1'), []);
  });

  it('agent capabilities reflect the current room', () => {
    const model = createDefaultWorldModel();
    model.setAgent('a1', { roomId: 'engineering', x: 4, y: 4 });
    const caps = model.agentCapabilities('a1');
    assert.ok(caps.includes('shell'), 'engineering grants shell');
    assert.ok(caps.includes('code'), 'engineering grants code');
    assert.deepStrictEqual(model.agentCapabilities('ghost'), [], 'unknown agent has no caps');
    assert.deepStrictEqual(model.agentCapabilities('no-such-agent'), []);
  });

  it('allCapabilities aggregates across rooms', () => {
    const model = createDefaultWorldModel();
    const all = model.allCapabilities();
    assert.ok(all.includes('web'), 'web somewhere on station');
    assert.ok(all.includes('image'), 'studio image somewhere');
    assert.ok(all.includes('spotify'), 'mess spotify somewhere');
  });

  it('doors connect rooms', () => {
    const model = new WorldModel();
    model.addRoom({ id: 'a', type: 'bridge', w: 4, h: 4 });
    model.addRoom({ id: 'b', type: 'mess', w: 4, h: 4 });
    model.addDoor('a', 'b', { x: 4, y: 2 });
    assert.strictEqual(model.doors.length, 1);
    assert.deepStrictEqual(model.doorsForRoom('a').length, 1);
    assert.deepStrictEqual(model.doorsForRoom('b').length, 1);
  });
});
