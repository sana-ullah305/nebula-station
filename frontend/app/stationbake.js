/*
 * NEBULA STATION — app/stationbake.js
 * Procedural station generator: WorldModel -> rooms + objects layout.
 *
 * Places the 7 station rooms on a tile grid, carves hallways between
 * adjacent rooms, hangs doors on shared walls, lays conveyor belts in
 * the hallways, and resolves every object to a world tile position.
 * Deterministic: same model => same layout every time.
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

import { ROOM_OBJECTS, createDefaultWorldModel } from './worldmodel.js';

/** Default grid geometry (tiles). */
const DEFAULTS = {
  roomW: 12,
  roomH: 10,
  hallwayW: 4,
  tileSize: 16,
  columns: 3,
};

/** Tile types. */
export const TILE = {
  FLOOR: 'floor',
  WALL: 'wall',
  DOOR: 'door',
  CONVEYOR: 'conveyor',
};

/** Desired grid cell (col, row) for each room type. */
const GRID_CELLS = {
  bridge: { col: 0, row: 0 },
  research: { col: 1, row: 0 },
  engineering: { col: 2, row: 0 },
  studio: { col: 0, row: 1 },
  mess: { col: 1, row: 1 },
  quarters: { col: 2, row: 1 },
  workshop: { col: 1, row: 2 },
};

/**
 * StationBake — generates a renderable station layout from a WorldModel.
 */
export class StationBake {
  constructor(worldModel, {
    roomW = DEFAULTS.roomW,
    roomH = DEFAULTS.roomH,
    hallwayW = DEFAULTS.hallwayW,
    tileSize = DEFAULTS.tileSize,
    columns = DEFAULTS.columns,
  } = {}) {
    this.model = worldModel;
    this.roomW = roomW;
    this.roomH = roomH;
    this.hallwayW = hallwayW;
    this.tileSize = tileSize;
    this.columns = columns;
  }

  /* ---------------------------------------------------------------- bake */

  /**
   * Generate the full station layout.
   * @returns {{
   *   tileSize:number, gridW:number, gridH:number,
   *   tiles:string[][], rooms:object[], objects:object[],
   *   doors:object[], conveyors:object[], props:object[]
   * }}
   */
  bake() {
    const rooms = this._placeRooms();
    const gridW = this._gridWidth();
    const gridH = this._gridHeight();

    // Tile grid, default empty space.
    const tiles = Array.from({ length: gridH }, () =>
      Array.from({ length: gridW }, () => null)
    );

    // Walls + floors inside rooms.
    for (const room of rooms) {
      this._carveRoom(tiles, room);
    }

    // Doors + hallways between adjacent rooms.
    const doors = [];
    const conveyors = [];
    const adjacency = this._adjacentRoomPairs(rooms);
    for (const { a, b } of adjacency) {
      const door = this._carveDoor(tiles, rooms, a, b);
      if (door) doors.push(door);
      const conveyor = this._carveConveyor(tiles, door);
      if (conveyor) conveyors.push(conveyor);
    }

    // Resolve objects to world tile positions.
    const objects = [];
    for (const room of rooms) {
      for (const object of room.objects) {
        objects.push({
          instanceId: object.instanceId,
          objectType: object.objectType,
          roomId: room.id,
          x: room.x + (object.x || 0),
          y: room.y + (object.y || 0),
          rotation: object.rotation || 0,
        });
      }
    }

    // Props are the renderable form of objects.
    const props = objects.map((o) => ({
      objectType: o.objectType,
      x: o.x,
      y: o.y,
      spriteKey: spriteKeyFor(o.objectType),
    }));

    return {
      tileSize: this.tileSize,
      gridW,
      gridH,
      tiles,
      rooms,
      objects,
      doors,
      conveyors,
      props,
    };
  }

  /* ------------------------------------------- room placement & grid sizing */

  _placeRooms() {
    const placed = [];
    for (const room of this.model.rooms) {
      const cell = GRID_CELLS[room.type] || this._fallbackCell(placed.length);
      const x = cell.col * (this.roomW + this.hallwayW);
      const y = cell.row * (this.roomH + this.hallwayW);
      placed.push({
        ...room,
        x, y,
        worldX: x, worldY: y,
      });
    }
    return placed;
  }

  _fallbackCell(index) {
    const col = index % this.columns;
    const row = Math.floor(index / this.columns);
    return { col, row };
  }

  _gridWidth() {
    let maxCol = 0;
    for (const room of this.model.rooms) {
      const cell = GRID_CELLS[room.type] || { col: 0 };
      maxCol = Math.max(maxCol, cell.col);
    }
    return (maxCol + 1) * this.roomW + maxCol * this.hallwayW;
  }

  _gridHeight() {
    let maxRow = 0;
    for (const room of this.model.rooms) {
      const cell = GRID_CELLS[room.type] || { row: 0 };
      maxRow = Math.max(maxRow, cell.row);
    }
    return (maxRow + 1) * this.roomH + maxRow * this.hallwayW;
  }

  /* ---------------------------------------------------------------- carving */

  _carveRoom(tiles, room) {
    const { x, y, w = this.roomW, h = this.roomH } = room;
    // Border walls.
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const tx = x + dx;
        const ty = y + dy;
        if (dx === 0 || dx === w - 1 || dy === 0 || dy === h - 1) {
          tiles[ty][tx] = TILE.WALL;
        } else {
          tiles[ty][tx] = TILE.FLOOR;
        }
      }
    }
  }

  /**
   * Find the grid cell of a room by id.
   */
  _cellOf(rooms, roomId) {
    const room = rooms.find((r) => r.id === roomId);
    if (!room) return null;
    return {
      col: Math.floor(room.x / (this.roomW + this.hallwayW)),
      row: Math.floor(room.y / (this.roomH + this.hallwayW)),
    };
  }

  /**
   * Adjacent room pairs (share a wall horizontally or vertically).
   */
  _adjacentRoomPairs(rooms) {
    const pairs = [];
    const byCell = new Map();
    for (const room of rooms) {
      const cell = this._cellOf(rooms, room.id);
      byCell.set(`${cell.col},${cell.row}`, room);
    }
    for (const room of rooms) {
      const cell = this._cellOf(rooms, room.id);
      const neighbors = [
        `${cell.col + 1},${cell.row}`,
        `${cell.col},${cell.row + 1}`,
      ];
      for (const key of neighbors) {
        const other = byCell.get(key);
        if (other) pairs.push({ a: room, b: other });
      }
    }
    return pairs;
  }

  /**
   * Carve a door on the shared wall of two adjacent rooms. Door positions
   * are recorded on both sides (fromPos in room a, toPos in room b).
   */
  _carveDoor(tiles, rooms, a, b) {
    const ca = this._cellOf(rooms, a.id);
    const cb = this._cellOf(rooms, b.id);
    const dx = cb.col - ca.col;
    const dy = cb.row - ca.row;

    let ax, ay, bx, by;
    if (dx === 1 && dy === 0) { // b is to the right of a
      ax = a.x + this.roomW;
      ay = a.y + Math.floor(this.roomH / 2);
      bx = b.x - 1;
      by = b.y + Math.floor(this.roomH / 2);
      this._setTile(tiles, ax, ay, TILE.DOOR);
      this._setTile(tiles, bx, by, TILE.DOOR);
    } else if (dx === -1 && dy === 0) { // b is to the left of a
      bx = b.x + this.roomW;
      by = b.y + Math.floor(this.roomH / 2);
      ax = a.x - 1;
      ay = a.y + Math.floor(this.roomH / 2);
      this._setTile(tiles, ax, ay, TILE.DOOR);
      this._setTile(tiles, bx, by, TILE.DOOR);
    } else if (dx === 0 && dy === 1) { // b is below a
      ay = a.y + this.roomH;
      ax = a.x + Math.floor(this.roomW / 2);
      by = b.y - 1;
      bx = b.x + Math.floor(this.roomW / 2);
      this._setTile(tiles, ax, ay, TILE.DOOR);
      this._setTile(tiles, bx, by, TILE.DOOR);
    } else if (dx === 0 && dy === -1) { // b is above a
      by = b.y + this.roomH;
      bx = b.x + Math.floor(this.roomW / 2);
      ay = a.y - 1;
      ax = a.x + Math.floor(this.roomW / 2);
      this._setTile(tiles, ax, ay, TILE.DOOR);
      this._setTile(tiles, bx, by, TILE.DOOR);
    } else {
      return null; // not adjacent
    }

    return {
      id: `door-${a.id}-${b.id}`,
      from: a.id, to: b.id,
      ax, ay, bx, by,
      label: `${a.name} <-> ${b.name}`,
    };
  }

  _setTile(tiles, x, y, value) {
    if (y >= 0 && y < tiles.length && x >= 0 && x < tiles[0].length) {
      tiles[y][x] = value;
    }
  }

  /**
   * Lay a conveyor belt through the hallway between the two door positions.
   */
  _carveConveyor(tiles, door) {
    const points = [];
    const ax = door.ax, ay = door.ay;
    const bx = door.bx, by = door.by;

    // Straight corridor from a-side door to b-side door across the hallway.
    if (ay === by) {
      // Horizontal hallway.
      const step = bx > ax ? 1 : -1;
      const laneY = ay + (ay % 2 === 0 ? 1 : -1); // offset from door row into hallway
      // Door tiles themselves stay 'door'; conveyor runs between them.
      let x = ax + step;
      while (x !== bx) {
        this._setTile(tiles, x, laneY, TILE.CONVEYOR);
        points.push({ x, y: laneY });
        x += step;
      }
      points.push({ x: bx, y: by });
      return {
        id: `conveyor-${door.from}-${door.to}`,
        fromRoom: door.from, toRoom: door.to,
        points, dir: { dx: step, dy: 0 },
      };
    } else if (ax === bx) {
      // Vertical hallway.
      const step = by > ay ? 1 : -1;
      const laneX = ax + (ax % 2 === 0 ? 1 : -1);
      let y = ay + step;
      while (y !== by) {
        this._setTile(tiles, laneX, y, TILE.CONVEYOR);
        points.push({ x: laneX, y });
        y += step;
      }
      points.push({ x: bx, y: by });
      return {
        id: `conveyor-${door.from}-${door.to}`,
        fromRoom: door.from, toRoom: door.to,
        points, dir: { dx: 0, dy: step },
      };
    }
    return null;
  }
}


/* ---------------------------------------------------------------- helpers */

/** Sprite key for an object type (renderer maps to a drawn sprite). */
export function spriteKeyFor(objectType) {
  const map = {
    computer: 'computer',
    orchestrator: 'orchestrator',
    dish: 'dish',
    cabinet: 'cabinet',
    notebook: 'notebook',
    workbench: 'workbench',
    studio: 'studio',
    jukebox: 'jukebox',
  };
  return map[objectType] || 'prop';
}

/**
 * Convenience: bake a default station (7 rooms, key objects, doors,
 * conveyors) from a fresh default model.
 * @returns {object} layout
 */
export function bakeDefaultStation() {
  return new StationBake(createDefaultWorldModel()).bake();
}
