/**
 * @fileoverview Unit tests for NEBULA STATION WorldModel.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  WorldModel, CAP_REGISTRY, ROOM_OBJECTS, ROOM_NAMES, createDefaultWorldModel,
} from '../app/worldmodel.js';

describe('WorldModel', () => {
  it('CAP_REGISTRY maps objects to capabilities', () => {
    assert.ok(Array.isArray(CAP_REGISTRY.computer));
    assert.ok(CAP_REGISTRY.computer.includes('compute'));
    assert.ok(CAP_REGISTRY.orchestrator.includes('team.dispatch'));
  });

  it('ROOM_NAMES matches NEBULA STATION department names', () => {
    assert.strictEqual(ROOM_NAMES.bridge, 'Command Center');
    assert.strictEqual(ROOM_NAMES.research, 'Research Laboratory');
    assert.strictEqual(ROOM_NAMES.engineering, 'Factory Bay');
    assert.strictEqual(ROOM_NAMES.studio, 'Creative Studio');
    assert.strictEqual(ROOM_NAMES.mess, 'Comms Department');
    assert.strictEqual(ROOM_NAMES.quarters, 'Finance/Dev Lab');
    assert.strictEqual(ROOM_NAMES.workshop, 'Storage/OUTBOX');
  });

  it('createDefaultWorldModel builds 7 rooms with correct names', () => {
    const model = createDefaultWorldModel();
    assert.strictEqual(model.rooms.length, 7);
    const names = model.rooms.map((r) => r.name);
    assert.ok(names.includes('Command Center'), 'missing Command Center');
    assert.ok(names.includes('Research Laboratory'), 'missing Research Laboratory');
    assert.ok(names.includes('Factory Bay'), 'missing Factory Bay');
    assert.ok(names.includes('Creative Studio'), 'missing Creative Studio');
    assert.ok(names.includes('Comms Department'), 'missing Comms Department');
    assert.ok(names.includes('Finance/Dev Lab'), 'missing Finance/Dev Lab');
    assert.ok(names.includes('Storage/OUTBOX'), 'missing Storage/OUTBOX');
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

    const engineeringCaps = model.roomCapabilities('engineering');
    assert.ok(engineeringCaps.includes('shell'), 'engineering grants shell');
    assert.ok(engineeringCaps.includes('code'), 'engineering grants code');
    assert.ok(engineeringCaps.includes('terminal'), 'engineering grants terminal');

    const studioCaps = model.roomCapabilities('studio');
    assert.ok(studioCaps.includes('image'), 'studio grants image');
    assert.ok(studioCaps.includes('voice'), 'studio grants voice');
    assert.ok(studioCaps.includes('resolve'), 'studio grants resolve');

    const messCaps = model.roomCapabilities('mess');
    assert.ok(messCaps.includes('web'), 'mess grants web');
    assert.ok(messCaps.includes('fs'), 'mess grants fs');
    assert.ok(messCaps.includes('memory'), 'mess grants memory');

    const quartersCaps = model.roomCapabilities('quarters');
    assert.ok(quartersCaps.includes('compute'), 'quarters grants compute');
    assert.ok(quartersCaps.includes('fs'), 'quarters grants fs');
    assert.ok(quartersCaps.includes('memory'), 'quarters grants memory');

    const workshopCaps = model.roomCapabilities('workshop');
    assert.ok(workshopCaps.includes('fs'), 'workshop grants fs');
    assert.ok(workshopCaps.includes('memory'), 'workshop grants memory');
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

    // Test CIPHER at Comms Department (mess)
    const cipherCaps = model.agentCapabilities('agent-cipher');
    assert.ok(cipherCaps.includes('web'), 'CIPHER at Comms grants web');
    assert.ok(cipherCaps.includes('fs'), 'CIPHER at Comms grants fs');
  });

  it('allCapabilities aggregates across rooms', () => {
    const model = createDefaultWorldModel();
    const all = model.allCapabilities();
    assert.ok(all.includes('web'), 'web somewhere on station');
    assert.ok(all.includes('image'), 'studio image somewhere');
    assert.ok(all.includes('compute'), 'compute somewhere');
    assert.ok(all.includes('team.dispatch'), 'team.dispatch somewhere');
    assert.ok(all.includes('shell'), 'shell somewhere');
    assert.ok(all.includes('fs'), 'fs somewhere');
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

  it('agent desk assignments match departments', () => {
    const model = createDefaultWorldModel();
    assert.strictEqual(model.getAgent('agent-ultrod').roomId, 'bridge', 'ULTROD at Command Center');
    assert.strictEqual(model.getAgent('agent-nova').roomId, 'research', 'NOVA at Research Laboratory');
    assert.strictEqual(model.getAgent('agent-forge').roomId, 'engineering', 'FORGE at Factory Bay');
    assert.strictEqual(model.getAgent('agent-pixel').roomId, 'studio', 'PIXEL at Creative Studio');
    assert.strictEqual(model.getAgent('agent-cipher').roomId, 'mess', 'CIPHER at Comms Department');
  });
});
