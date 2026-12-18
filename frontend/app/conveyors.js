/*
 * NEBULA STATION — app/conveyors.js
 * Conveyor belt system: work items (boxes) move source -> belt -> bay,
 * driven by real runtime events (agent.run.end produces a deliverable).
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

/**
 * Conveyors — lays conveyor segments across station hallways and simulates
 * box transport along them. Boxes are spawned by runtime events (a completed
 * run drops a deliverable crate on the belt to the workshop bay).
 */
export class Conveyors {
  constructor({ bus, world, model, ui }) {
    this.bus = bus;
    this.world = world;
    this.model = model;
    this.ui = ui;

    // Give agents a reference to spawn deliverables.
    if (world) world._conveyors = this;

    this._bind();
  }

  _bind() {
    const b = this.bus;
    b.on('agent.run.end', (e) => this.onRunEnd(e.detail));
    b.on('station.build', (e) => this.rebuild(e.detail));
  }

  /* ---------------------------------------------------------------- layout */

  /** Rebuild conveyor geometry from the station layout. */
  rebuild(layout) {
    this._segments = [];
    for (const conveyor of (layout && layout.conveyors || [])) {
      this._segments.push({
        id: conveyor.id,
        points: conveyor.points.slice(),
        dir: conveyor.dir,
        fromRoom: conveyor.fromRoom,
        toRoom: conveyor.toRoom,
      });
    }
    if (this.ui) this.ui.setConveyorCount(this._segments.length);
  }

  /** Find a conveyor path from a source room/tile to a target room/tile,
   *  using the world's BFS pathfinder through doors. */
  pathBetween(world, layout, fromRoom, fromPos, toRoom, toPos) {
    return world.findPath(layout, fromRoom, fromPos, toRoom, toPos);
  }

  /* ---------------------------------------------------------------- events */

  onRunEnd(detail) {
    const agentId = detail && (detail.agentId || detail.id);
    if (!agentId || !this.world || !this.model) return;
    const agent = this.model.getAgent(agentId);
    if (!agent) return;

    // Deliverable crate travels from the agent's desk to the workshop bay.
    const bay = this.model.getRoom('workshop') || this.model.rooms[0];
    const fromPos = { x: agent.x, y: agent.y };
    const toPos = { x: Math.floor((bay.w || 12) / 2) + 1, y: Math.floor((bay.h || 10) / 2) + 1 };

    const path = this.pathBetween(this.world, this.world.layout, agent.roomId, fromPos, bay.id, toPos);
    if (!path) {
      // Fallback: direct line within same room.
      if (agent.roomId === bay.id) {
        const world = this._roomToWorld(bay.id, toPos.x, toPos.y);
        const start = this._roomToWorld(agent.roomId, fromPos.x, fromPos.y);
        this.world.spawnBox([start, world]);
      }
      return;
    }

    // Convert waypoints (world tiles) into box path.
    const worldPath = path.map((wp) => this._layoutWorld(wp.x, wp.y));
    this.world.spawnBox(worldPath);
    if (this.ui) this.ui.notify('Deliverable crate on conveyor');
  }

  /* ---------------------------------------------------------------- helpers */

  _roomToWorld(roomId, rx, ry) {
    const room = this.model.getRoom(roomId);
    if (!room) return { x: rx, y: ry };
    const layoutRoom = this.world.layout && this.world.layout.rooms.find((r) => r.id === roomId);
    const ox = layoutRoom ? layoutRoom.x : (room.x || 0);
    const oy = layoutRoom ? layoutRoom.y : (room.y || 0);
    return { x: ox + rx, y: oy + ry };
  }

  _layoutWorld(x, y) { return { x, y }; }
}
