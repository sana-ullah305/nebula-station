/*
 * NEBULA STATION — app/agents.js
 * Agent sprite rendering and movement animation driven by real runtime
 * events (SSE). No fake state: agents only move when the sidecar emits.
 *
 * Agent state machine (driven by U.bus events):
 *   IDLE -> WALKING -> AT_DESK -> RUNNING -> COMPLETING -> IDLE
 *                  |-> WAITING (permission.prompt) -> RUNNING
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

/** Tool -> object the agent faces when calling that tool. */
export const TOOL_OBJECT = {
  web: 'dish',
  fs: 'cabinet',
  image: 'studio',
  voice: 'studio',
  resolve: 'studio',
  shell: 'workbench',
  terminal: 'workbench',
  code: 'workbench',
  compute: 'computer',
  memory: 'notebook',
  todo: 'notebook',
  spotify: 'jukebox',
};

/** Agent color by specialty (original NEBULA palette). */
export const AGENT_COLORS = {
  chief: '#38bdf8', strategist: '#38bdf8',
  researcher: '#a78bfa',
  engineer: '#22d3ee',
  publisher: '#f472b6',
  writer: '#fbbf24',
  marketer: '#ef4444',
  default: '#8b5cf6',
};

/**
 * Agents — owns agent render state and animates agents in response to
 * U.bus events. Collab­orates with World (renderer) and WorldModel (logic).
 */
export class Agents {
  constructor({ bus, world, model, ui }) {
    this.bus = bus;
    this.world = world;
    this.model = model;
    this.ui = ui;

    this._desks = new Map(); // agentId -> {roomId, x, y} assigned desk

    this._bind();
  }

  _bind() {
    const b = this.bus;
    b.on('agent.run.start', (e) => this.onRunStart(e.detail));
    b.on('agent.run.end', (e) => this.onRunEnd(e.detail));
    b.on('agent.tool_call', (e) => this.onToolCall(e.detail));
    b.on('agent.waiting', (e) => this.onWaiting(e.detail));
    b.on('permission.prompt', (e) => this.onPermissionPrompt(e.detail));
    b.on('permission.ask', (e) => this.onPermissionPrompt(e.detail));
    b.on('agent.reasoning', (e) => this.onReasoning(e.detail));
    b.on('team.dispatch', (e) => this.onTeamDispatch(e.detail));
    b.on('sse.connected', (e) => this._refreshCounts());
  }

  /* ---------------------------------------------------------------- desk assignment */

  /** Assign each known agent a desk in their department room (from model). */
  assignDesks() {
    for (const [agentId, agent] of this.model.agents) {
      const room = this.model.getRoom(agent.roomId);
      if (!room) continue;
      // Desk = centre of room, nudged away from walls.
      const desk = { x: Math.floor(room.w / 2) + 1, y: Math.floor(room.h / 2) + 1 };
      this._desks.set(agentId, { roomId: agent.roomId, ...desk });
      this.world.setAgent(agentId, {
        x: agent.x, y: agent.y, room: agent.roomId,
        state: 'idle', facing: 'down', color: AGENT_COLORS.default,
      });
    }
    if (this.ui) this.ui.setAgentCount(this.model.agents.size);
  }

  /** Assign a specific agent a desk in a room. */
  assignDesk(agentId, { roomId, x, y } = {}) {
    const room = this.model.getRoom(roomId);
    const desk = { roomId, x: x !== undefined ? x : Math.floor((room && room.w) / 2) + 1,
                      y: y !== undefined ? y : Math.floor((room && room.h) / 2) + 1 };
    this._desks.set(agentId, desk);
    this.model.setAgent(agentId, { roomId, x: desk.x, y: desk.y, state: 'idle' });
    this.world.setAgent(agentId, { x: desk.x, y: desk.y, room: roomId, state: 'idle', facing: 'down' });
    if (this.ui) this.ui.setAgentCount(this.model.agents.size);
    return desk;
  }

  getDesk(agentId) { return this._desks.get(agentId); }

  /* ---------------------------------------------------------------- event handlers */

  onRunStart(detail) {
    const agentId = detail && (detail.agentId || detail.id);
    if (!agentId) return;
    const desk = this._desks.get(agentId);
    if (!desk) {
      // Agent not yet known: place in Command Center by default.
      this.assignDesk(agentId, { roomId: 'bridge' });
    }
    this.model.moveAgent(agentId, { state: 'awakening' });
    this.world.setAgent(agentId, { state: 'awakening' });
    // Walk to assigned desk after a brief beat.
    setTimeout(() => {
      const d = this._desks.get(agentId);
      if (!d) return;
      const worldPos = this._roomToWorld(d.roomId, d.x, d.y);
      this.world.moveAgentTo(agentId, worldPos.x, worldPos.y);
      this.model.moveAgent(agentId, { roomId: d.roomId, state: 'walking' });
      if (this.ui) { uiSetStatus(this.ui, 'agent active'); }
    }, 300);
  }

  onToolCall(detail) {
    const agentId = detail && (detail.agentId || detail.id);
    const tool = detail && (detail.tool || detail.toolName || detail.type);
    if (!agentId) return;
    const objectType = TOOL_OBJECT[tool];
    const agent = this.model.getAgent(agentId);
    if (!agent) return;

    this.world.setAgent(agentId, { state: 'running' });
    this.model.moveAgent(agentId, { state: 'running' });

    // Face the object that grants this tool, if one exists in the room.
    if (objectType && agent.roomId) {
      const object = this.model.objects.find((o) => o.roomId === agent.roomId && o.objectType === objectType);
      if (object) {
        const worldPos = this._roomToWorld(agent.roomId, object.x, object.y);
        this._faceToward(agentId, worldPos.x, worldPos.y);
      }
    }
  }

  onRunEnd(detail) {
    const agentId = detail && (detail.agentId || detail.id);
    if (!agentId) return;
    const agent = this.model.getAgent(agentId);
    const desk = this._desks.get(agentId);
    const target = desk || (agent ? { roomId: agent.roomId, x: agent.x, y: agent.y } : null);
    if (!target) return;

    this.world.setAgent(agentId, { state: 'completing' });
    this.model.moveAgent(agentId, { state: 'completing' });

    // Return to desk.
    setTimeout(() => {
      const worldPos = this._roomToWorld(target.roomId, target.x, target.y);
      this.world.moveAgentTo(agentId, worldPos.x, worldPos.y);
      this.model.moveAgent(agentId, { roomId: target.roomId, state: 'walking' });
    }, 400);

    // Deliverable crate appears on conveyor from agent room -> workshop bay.
    if (this._conveyors) {
      const bayRoom = this.model.getRoom('workshop') || this.model.rooms[0];
      const fromWorld = this._roomToWorld(target.roomId, target.x, target.y);
      const toWorld = this._roomToWorld(bayRoom.id, Math.floor(bayRoom.w / 2) + 1, Math.floor(bayRoom.h / 2) + 1);
      const path = this.world.findPath(this.world.layout, target.roomId, fromWorld, bayRoom.id, toWorld);
      if (path) this._conveyors.spawnDeliverable(path);
    }

    setTimeout(() => {
      this.world.setAgent(agentId, { state: 'idle' });
      this.model.moveAgent(agentId, { state: 'idle' });
      if (this.ui) { uiSetStatus(this.ui, 'idle'); }
    }, 900);
  }

  onWaiting(detail) {
    const agentId = detail && (detail.agentId || detail.id);
    if (!agentId) return;
    this.world.setAgent(agentId, { state: 'waiting' });
    this.model.moveAgent(agentId, { state: 'waiting' });
  }

  onPermissionPrompt(detail) {
    const agentId = detail && (detail.agentId || detail.id);
    if (!agentId) return;
    // Agent raises hand (waiting state) until resolved.
    this.world.setAgent(agentId, { state: 'waiting' });
    this.model.moveAgent(agentId, { state: 'waiting' });
    if (this.ui) { uiSetStatus(this.ui, 'permission prompt'); }
  }

  onReasoning(detail) {
    const agentId = detail && (detail.agentId || detail.id);
    if (!agentId) return;
    this.world.setAgent(agentId, { state: 'running' });
  }

  onTeamDispatch(detail) {
    const agentId = detail && (detail.agentId || detail.id);
    if (!agentId) return;
    this.world.setAgent(agentId, { state: 'walking' });
    this.model.moveAgent(agentId, { state: 'walking' });
  }

  /* ---------------------------------------------------------------- helpers */

  _faceToward(agentId, tx, ty) {
    const a = this.model.getAgent(agentId);
    if (!a) return;
    const ax = a.x, ay = a.y;
    const dx = tx - ax; const dy = ty - ay;
    let facing = 'down';
    if (Math.abs(dx) > Math.abs(dy)) facing = dx > 0 ? 'right' : 'left';
    else facing = dy > 0 ? 'down' : 'up';
    this.world.setAgent(agentId, { facing });
  }

  /** Convert room-relative tile to world tile (needs layout room position). */
  _roomToWorld(roomId, rx, ry) {
    const room = this.model.getRoom(roomId);
    if (!room) return { x: rx, y: ry };
    // WorldModel stores room-relative; the layout applies the spatial offset.
    // Use layout rooms for world coords when available.
    const layoutRoom = this.world.layout && this.world.layout.rooms.find((r) => r.id === roomId);
    const ox = layoutRoom ? layoutRoom.x : (room.x || 0);
    const oy = layoutRoom ? layoutRoom.y : (room.y || 0);
    return { x: ox + rx, y: oy + ry };
  }

  _refreshCounts() {
    if (this.ui) this.ui.setAgentCount(this.model.agents.size);
  }
}

/** Small UI status helper (avoids a circular import). */
function uiSetStatus(ui, status) {
  if (ui && ui.setStatus) ui.setStatus(status);
}
