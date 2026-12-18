/*
 * NEBULA STATION — app/worldmodel.js
 * WorldModel: rooms, objects, doors, agents and capability grants.
 *
 * Capabilities are derived from the objects placed in each room via the
 * CAP_REGISTRY mapping — a placed object is a real capability grant;
 * reclaiming it revokes the tool access. No config drift.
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

/**
 * CAP_REGISTRY maps station object types to the capability grants they
 * provide. Placing an object in a room grants those capabilities to the
 * room; removing the object revokes them next turn.
 * @type {Record<string, string[]>}
 */
export const CAP_REGISTRY = {
  computer: ['compute', 'memory'],
  orchestrator: ['team.dispatch', 'station.*'],
  dish: ['web'],
  cabinet: ['fs'],
  notebook: ['memory', 'todo'],
  workbench: ['shell', 'terminal', 'code'],
  studio: ['image', 'voice', 'resolve'],
  jukebox: ['spotify', 'web'],
};

/**
 * Room type -> key objects that must be present in the room. Drives the
 * station layout and the capability grants each room confers.
 * @type {Record<string, string[]>}
 */
export const ROOM_OBJECTS = {
  bridge: ['computer', 'orchestrator'],
  research: ['dish', 'cabinet', 'notebook'],
  engineering: ['workbench', 'cabinet', 'notebook'],
  studio: ['studio', 'cabinet', 'notebook'],
  mess: ['dish', 'cabinet', 'notebook'],
  quarters: ['computer', 'cabinet', 'notebook'],
  workshop: ['cabinet', 'notebook'],
};

/** Human-readable room names keyed by room type. */
export const ROOM_NAMES = {
  bridge: 'Command Center',
  research: 'Research Laboratory',
  engineering: 'Factory Bay',
  studio: 'Creative Studio',
  mess: 'Comms Department',
  quarters: 'Finance/Dev Lab',
  workshop: 'Storage/OUTBOX',
};

/** Agent lifecycle states driven by real runtime events only. */
export const AGENT_STATES = {
  IDLE: 'idle',
  WALKING: 'walking',
  AT_DESK: 'at-desk',
  RUNNING: 'running',
  WAITING: 'waiting',
  COMPLETING: 'completing',
};

/**
 * WorldModel — the in-memory station model. Pure data + derived
 * capabilities; holds no spatial layout (that is stationbake's job).
 */
export class WorldModel {
  constructor() {
    this.rooms = [];
    this.objects = [];
    this.doors = [];
    this.agents = new Map(); // agentId -> {agentId, roomId, x, y, state, updatedAt}
    this.capRegistry = Object.assign({}, CAP_REGISTRY);
  }

  /* ---------- rooms ---------- */

  /**
   * Add a room to the model.
   * @param {{id:string, type:string, name?:string, x:number, y:number, w:number, h:number}} room
   * @returns {object} the room record
   */
  addRoom({ id, type, name, x, y, w, h } = {}) {
    if (!id || !type) throw new Error('WorldModel.addRoom: id and type are required');
    if (this.getRoom(id)) throw new Error(`WorldModel: duplicate room id ${id}`);
    const room = {
      id,
      type,
      name: name || ROOM_NAMES[type] || type,
      x: x || 0, y: y || 0, w: w || 0, h: h || 0,
      objects: [], doors: [], capabilities: [],
    };
    this.rooms.push(room);
    return room;
  }

  getRoom(id) { return this.rooms.find((r) => r.id === id); }

  /** Remove a room and its objects/doors. */
  removeRoom(id) {
    const idx = this.rooms.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    const room = this.rooms.splice(idx, 1)[0];
    for (const object of room.objects) this.removeObject(object.instanceId);
    this.doors = this.doors.filter((d) => d.from !== id && d.to !== id);
    return true;
  }

  /* ---------- objects ---------- */

  /**
   * Place an object in a room. Recomputes that room's capabilities.
   * @param {string} roomId
   * @param {{instanceId:string, objectType:string, x:number, y:number, rotation?:number, binding?:any}} object
   * @returns {object} the object record
   */
  addObject(roomId, { instanceId, objectType, x, y, rotation = 0, binding } = {}) {
    const room = this.getRoom(roomId);
    if (!room) throw new Error(`WorldModel.addObject: unknown room ${roomId}`);
    if (this.objects.find((o) => o.instanceId === instanceId)) {
      throw new Error(`WorldModel: duplicate object instanceId ${instanceId}`);
    }
    const object = { instanceId, objectType, roomId, x: x || 0, y: y || 0, rotation, binding };
    this.objects.push(object);
    room.objects.push(object);
    this._recomputeCapabilities(room);
    return object;
  }

  /** Remove an object by instanceId; revokes its capability grant. */
  removeObject(instanceId) {
    const idx = this.objects.findIndex((o) => o.instanceId === instanceId);
    if (idx === -1) return false;
    const object = this.objects.splice(idx, 1)[0];
    const room = this.getRoom(object.roomId);
    if (room) {
      const oIdx = room.objects.findIndex((o) => o.instanceId === instanceId);
      if (oIdx !== -1) room.objects.splice(oIdx, 1);
      this._recomputeCapabilities(room);
    }
    return true;
  }

  /** Objects of a given type across the station. */
  objectsOfType(objectType) {
    return this.objects.filter((o) => o.objectType === objectType);
  }

  /* ---------- doors ---------- */

  /**
   * Register a door connecting two rooms (hand-off lane).
   * @param {string} fromRoomId
   * @param {string} toRoomId
   * @param {{x:number, y:number, label?:string}} [at]
   * @returns {object} the door record
   */
  addDoor(fromRoomId, toRoomId, { x, y, label } = {}) {
    const door = {
      id: `door-${fromRoomId}-${toRoomId}`,
      from: fromRoomId, to: toRoomId, x: x || 0, y: y || 0, label,
    };
    this.doors.push(door);
    const from = this.getRoom(fromRoomId);
    const to = this.getRoom(toRoomId);
    if (from) from.doors.push(door);
    if (to) to.doors.push(door);
    return door;
  }

  /** Doors incident on a room. */
  doorsForRoom(roomId) {
    return this.doors.filter((d) => d.from === roomId || d.to === roomId);
  }

  /* ---------- agents ---------- */

  /** Place or update an agent in the station. */
  setAgent(agentId, { roomId, x, y, state = AGENT_STATES.IDLE } = {}) {
    this.agents.set(agentId, {
      agentId, roomId, x: x || 0, y: y || 0, state, updatedAt: Date.now(),
    });
  }

  getAgent(agentId) { return this.agents.get(agentId); }

  /** Move an agent (runtime-driven). */
  moveAgent(agentId, { roomId, x, y, state } = {}) {
    const agent = this.getAgent(agentId);
    if (!agent) return false;
    if (roomId !== undefined) agent.roomId = roomId;
    if (x !== undefined) agent.x = x;
    if (y !== undefined) agent.y = y;
    if (state !== undefined) agent.state = state;
    agent.updateAt = Date.now();
    return true;
  }

  /** Agents currently in a room. */
  agentsInRoom(roomId) {
    return [...this.agents.values()].filter((a) => a.roomId === roomId);
  }

  /* ---------- capabilities ---------- */

  _recomputeCapabilities(room) {
    const seen = new Set();
    room.capabilities = [];
    for (const object of room.objects) {
      const grants = this.capRegistry[object.objectType] || [];
      for (const cap of grants) {
        if (!seen.has(cap)) {
          seen.add(cap);
          room.capabilities.push(cap);
        }
      }
    }
  }

  /** Capabilities granted by a room (derived from its objects). */
  roomCapabilities(roomId) {
    const room = this.getRoom(roomId);
    return room ? [...room.capabilities] : [];
  }

  /** Capabilities granted to an agent via its current room. */
  agentCapabilities(agentId) {
    const agent = this.getAgent(agentId);
    return agent ? this.roomCapabilities(agent.roomId) : [];
  }

  /** Every capability granted anywhere on the station. */
  allCapabilities() {
    const all = new Set();
    for (const room of this.rooms) {
      for (const cap of room.capabilities) all.add(cap);
    }
    return [...all];
  }

  /** Validate that each room holds its key objects (per ROOM_OBJECTS). */
  validateKeyObjects() {
    const report = {};
    for (const room of this.rooms) {
      const present = new Set(room.objects.map((o) => o.objectType));
      const required = ROOM_OBJECTS[room.type] || [];
      report[room.id] = {
        type: room.type,
        required,
        missing: required.filter((t) => !present.has(t)),
        satisfied: required.every((t) => present.has(t)),
      };
    }
    return report;
  }
}

/**
 * Build the default NEBULA STATION: 7 rooms with the key objects from the
 * room->capability mapping table. Logical model only (no spatial layout).
 * @returns {WorldModel}
 */
export function createDefaultWorldModel() {
  const model = new WorldModel();

  const rooms = [
    { id: 'bridge', type: 'bridge', name: 'Command Center', w: 12, h: 10 },
    { id: 'research', type: 'research', name: 'Research Laboratory', w: 12, h: 10 },
    { id: 'engineering', type: 'engineering', name: 'Factory Bay', w: 12, h: 10 },
    { id: 'studio', type: 'studio', name: 'Creative Studio', w: 12, h: 10 },
    { id: 'mess', type: 'mess', name: 'Comms Department', w: 12, h: 10 },
    { id: 'quarters', type: 'quarters', name: 'Finance/Dev Lab', w: 12, h: 10 },
    { id: 'workshop', type: 'workshop', name: 'Storage/OUTBOX', w: 12, h: 10 },
  ];
  for (const room of rooms) model.addRoom(room);

  // Place key objects per room per the mapping table.
  const placement = {
    bridge: [
      { instanceId: 'bridge-computer', objectType: 'computer', x: 3, y: 3 },
      { instanceId: 'bridge-orchestrator', objectType: 'orchestrator', x: 8, y: 3 },
    ],
    research: [
      { instanceId: 'research-dish', objectType: 'dish', x: 3, y: 3 },
      { instanceId: 'research-cabinet', objectType: 'cabinet', x: 6, y: 3 },
      { instanceId: 'research-notebook', objectType: 'notebook', x: 9, y: 3 },
    ],
    engineering: [
      { instanceId: 'engineering-workbench', objectType: 'workbench', x: 3, y: 3 },
      { instanceId: 'engineering-cabinet', objectType: 'cabinet', x: 6, y: 3 },
      { instanceId: 'engineering-notebook', objectType: 'notebook', x: 9, y: 3 },
    ],
    studio: [
      { instanceId: 'studio-studio', objectType: 'studio', x: 3, y: 3 },
      { instanceId: 'studio-cabinet', objectType: 'cabinet', x: 6, y: 3 },
      { instanceId: 'studio-notebook', objectType: 'notebook', x: 9, y: 3 },
    ],
    mess: [
      { instanceId: 'mess-dish', objectType: 'dish', x: 3, y: 3 },
      { instanceId: 'mess-cabinet', objectType: 'cabinet', x: 6, y: 3 },
      { instanceId: 'mess-notebook', objectType: 'notebook', x: 9, y: 3 },
    ],
    quarters: [
      { instanceId: 'quarters-computer', objectType: 'computer', x: 3, y: 3 },
      { instanceId: 'quarters-cabinet', objectType: 'cabinet', x: 6, y: 3 },
      { instanceId: 'quarters-notebook', objectType: 'notebook', x: 9, y: 3 },
    ],
    workshop: [
      { instanceId: 'workshop-cabinet', objectType: 'cabinet', x: 4, y: 3 },
      { instanceId: 'workshop-notebook', objectType: 'notebook', x: 8, y: 3 },
    ],
  };

  for (const room of rooms) {
    const objs = placement[room.type] || [];
    for (const object of objs) model.addObject(room.id, object);
  }

  // Core crew at their department desks (idle until runtime events move them).
  const crew = [
    { id: 'agent-ultrod', room: 'bridge', x: 6, y: 6 },
    { id: 'agent-nova', room: 'research', x: 6, y: 6 },
    { id: 'agent-forge', room: 'engineering', x: 6, y: 6 },
    { id: 'agent-pixel', room: 'studio', x: 6, y: 6 },
    { id: 'agent-cipher', room: 'mess', x: 6, y: 6 },
  ];
  for (const member of crew) model.setAgent(member.id, {
    roomId: member.room, x: member.x, y: member.y,
  });

  return model;
}
