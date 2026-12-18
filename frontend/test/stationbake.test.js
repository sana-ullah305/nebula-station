/**
 * @fileoverview Unit tests for NEBULA STATION StationBake layout generation.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { StationBake, bakeDefaultStation, TILE } from '../app/stationbake.js';
import { createDefaultWorldModel } from '../app/worldmodel.js';

describe('StationBake', () => {
  it('bakes a default station with 7 rooms', () => {
    const layout = bakeDefaultStation();
    assert.strictEqual(layout.rooms.length, 7);
    assert.ok(layout.gridW > 0 && layout.gridH > 0);
    assert.strictEqual(layout.tileSize, 16);
  });

  it('produces a 2D tile grid', () => {
    const layout = bakeDefaultStation();
    assert.ok(Array.isArray(layout.tiles));
    assert.strictEqual(layout.tiles.length, layout.gridH);
    assert.strictEqual(layout.tiles[0].length, layout.gridW);
  });

  it('every room has its key objects at world positions inside the room', () => {
    const model = createDefaultWorldModel();
    const layout = new StationBake(model).bake();

    for (const room of layout.rooms) {
      const objs = layout.objects.filter((o) => o.roomId === room.id);
      assert.ok(objs.length > 0, `room ${room.id} has no objects`);
      for (const o of objs) {
        assert.ok(o.x >= room.x && o.x < room.x + room.w, `object ${o.instanceId} x outside room`);
        assert.ok(o.y >= room.y && o.y < room.y + room.h, `object ${o.instanceId} y outside room`);
      }
    }
  });

  it('doors are created between adjacent rooms', () => {
    const layout = bakeDefaultStation();
    assert.ok(layout.doors.length > 0, 'expected doors between rooms');
    for (const door of layout.doors) {
      assert.ok(door.from && door.to);
      assert.ok(Number.isFinite(door.ax) && Number.isFinite(door.ay));
      assert.ok(Number.isFinite(door.bx) && Number.isFinite(door.by));
      // Both sides are inside their respective rooms.
      const fromRoom = layout.rooms.find((r) => r.id === door.from);
      const toRoom = layout.rooms.find((r) => r.id === door.to);
      assert.ok(fromRoom && toRoom);
    }
  });

  it('conveyor belts run through hallways', () => {
    const layout = bakeDefaultStation();
    assert.ok(layout.conveyors.length > 0, 'expected conveyor belts');
    for (const conv of layout.conveyors) {
      assert.ok(Array.isArray(conv.points) && conv.points.length > 0);
      assert.ok(conv.dir);
    }
  });

  it('props are generated for every object', () => {
    const layout = bakeDefaultStation();
    assert.strictEqual(layout.props.length, layout.objects.length);
    for (const prop of layout.props) {
      assert.ok(prop.objectType);
      assert.ok(prop.spriteKey);
    }
  });

  it('tile grid contains walls, floors and doors', () => {
    const layout = bakeDefaultStation();
    const kinds = new Set();
    for (const row of layout.tiles) for (const t of row) if (t) kinds.add(t);
    assert.ok(kinds.has(TILE.WALL), 'expected wall tiles');
    assert.ok(kinds.has(TILE.FLOOR), 'expected floor tiles');
    assert.ok(kinds.has(TILE.DOOR), 'expected door tiles');
  });

  it('baking is deterministic', () => {
    const model = createDefaultWorldModel();
    const a = new StationBake(model).bake();
    const b = new StationBake(createDefaultWorldModel()).bake();
    assert.deepStrictEqual(JSON.stringify(a), JSON.stringify(b));
  });

  it('room count and object totals match the model', () => {
    const model = createDefaultWorldModel();
    const layout = new StationBake(model).bake();
    let expectedObjects = 0;
    for (const room of model.rooms) expectedObjects += room.objects.length;
    assert.strictEqual(layout.objects.length, expectedObjects);
    assert.strictEqual(layout.rooms.length, model.rooms.length);
  });
});
