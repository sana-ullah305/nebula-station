/*
 * NEBULA STATION — app/world.js
 * Canvas 2D + WebGL CRT warp renderer for the station world.
 *
 * Draws tiles, walls, doors, props and agent sprites onto an offscreen
 * Canvas 2D buffer, then presents it through a WebGL CRT shader
 * (scanlines, barrel distortion, phosphor bloom, vignette, grain, dust,
 * chromatic aberration). Drives BFS pathfinding through doors, camera
 * pan/zoom with follow-lock, render pacing (60/144/30 fps) and
 * prefers-reduced-motion.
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

import { TILE } from './stationbake.js';

/* ------------------------------------------------------------------ NEBULA palette (original branding) */
const C = {
  space: '#05080a',
  floor: '#0f172a',
  floor2: '#172136',
  wall: '#1e293b',
  wallEdge: '#334155',
  door: '#22d3ee',
  doorDim: '#0891b2',
  conveyor: '#374151',
  conveyorMove: '#6b7280',
  computer: '#60a5fa',
  orchestrator: '#22d3ee',
  dish: '#a78bfa',
  cabinet: '#94a3b8',
  notebook: '#fbbf24',
  workbench: '#6b7280',
  studio: '#f472b6',
  jukebox: '#ef4444',
  agentIdle: '#8b5cf6',
  agentWalk: '#38bdf8',
  agentRun: '#22d3ee',
  agentWait: '#f59e0b',
  box: '#d97706',
  boxTop: '#fbbf24',
  text: '#e5e7eb',
};

const TILE_SIZE_DEFAULT = 16;

/** Vertex shader — fullscreen quad passthrough. */
const VERT_SRC = `
attribute vec2 aPos;
attribute vec2 aUv;
varying vec2 vUv;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
  vUv = aUv;
}
`;

/** Fragment shader — NEBULA CRT warp. */
const FRAG_SRC = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uScreen;
uniform vec2 uCamera;    // world-space pixel offset applied to the view
uniform float uZoom;     // zoom factor
uniform float uTime;
uniform vec2 uResolution;

const float SCAN = 0.38;
const float CURVE = 0.09;
const float VIG = 0.30;
const float OVER = 1.20;
const float GRAIN = 0.022;
const float DUST = 0.014;
const float ABERR = 0.0014;

float rand(vec2 co) {
  return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  // Camera transform: zoom around centre, then pan.
  vec2 cc = (vUv - 0.5) * uZoom + 0.5;
  cc += uCamera / uResolution;

  // Outside the world buffer -> deep space.
  if (cc.x < 0.0 || cc.x > 1.0 || cc.y < 0.0 || cc.y > 1.0) {
    gl_FragColor = vec4(0.01, 0.02, 0.04, 1.0);
    return;
  }

  // Barrel distortion around screen centre.
  vec2 centered = cc * 2.0 - 1.0;
  float dist = dot(centered, centered);
  float factor = 1.0 + CURVE * dist;
  vec2 sampleUV = centered * factor * 0.5 + 0.5;

  // Chromatic aberration.
  float aber = ABERR * dist;
  vec3 color;
  color.r = texture2D(uScreen, sampleUV + vec2(aber, 0.0)).r;
  color.g = texture2D(uScreen, sampleUV).g;
  color.b = texture2D(uScreen, sampleUV - vec2(0.0, aber)).b;

  // Glow / overexposure (over).
  color = pow(color, vec3(1.0 / OVER));
  color = color * 1.12 + 0.04;

  // Scanlines (scan).
  float scanline = SCAN * (0.5 + 0.5 * sin(cc.y * 220.0 + uTime * 0.5));
  color *= (1.0 - scanline);

  // Vignette (vig).
  float vignette = 1.0 - VIG * dist * 0.6;
  color *= vignette;

  // Grain + dust.
  float grain = (rand(cc + uTime * 0.02) - 0.5) * GRAIN;
  float dust = (rand(cc * 4.0 + uTime * 0.08) - 0.5) * DUST;
  color += grain + dust;

  // Phosphor bloom on bright pixels.
  float bright = max(max(color.r, color.g), color.b);
  if (bright > 0.65) {
    color += (color - 0.65) * 0.6;
  }

  gl_FragColor = vec4(color, 1.0);
}
`;

/**
 * World — renderer + simulation container.
 *
 * Holds render state for agents, conveyor boxes and the camera; owns the
 * Canvas 2D buffer and the WebGL CRT presentation. Agents/conveyors drive
 * it via the public update methods called from the event layer.
 */
export class World {
  constructor({ displayCanvas, bufferCanvas, layout, reducedMotion = false }) {
    this.displayCanvas = displayCanvas;
    this.bufferCanvas = bufferCanvas;
    this.ctx = bufferCanvas.getContext('2d', { alpha: false });
    this.gl = displayCanvas.getContext('webgl') || displayCanvas.getContext('experimental-webgl');
    if (!this.gl) throw new Error('World: WebGL not available');

    this.layout = layout;
    this.tileSize = layout.tileSize || TILE_SIZE_DEFAULT;
    this.reducedMotion = reducedMotion;

    // World size in buffer pixels.
    this.worldW = layout.gridW * this.tileSize;
    this.worldH = layout.gridH * this.tileSize;
    bufferCanvas.width = this.worldW;
    bufferCanvas.height = this.worldH;

    // Display canvas: CSS-sized, internal resolution fixed.
    displayCanvas.width = 800;
    displayCanvas.height = 600;

    // Camera (world-space tile coordinates + zoom).
    this.camera = {
      x: (layout.gridW / 2) * this.tileSize,
      y: (layout.gridH / 2) * this.tileSize,
      zoom: 1,
      target: null,      // {x,y} world tiles to follow
      followLock: true,
      lerp: 0.08,
    };

    // Render state.
    this.agents = new Map();      // agentId -> {x,y,room,state,facing,color}
    this.boxes = [];              // conveyor boxes {id, path, index, progress}
    this.boxCounter = 0;

    // Pacing.
    this.lastTime = 0;
    this.running = false;
    this.moving = false;          // anything animating this frame
    this.raf = null;

    this._initGL();
    this._buildSprites();

    // Honour OS reduced-motion preference.
    if (typeof matchMedia !== 'undefined') {
      try {
        this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      } catch (e) { /* ignore */ }
    }
  }

  /* ---------------------------------------------------------------- GL setup */

  _initGL() {
    const gl = this.gl;
    const program = gl.createProgram();
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error('GL compile: ' + gl.getShaderInfoLog(s));
      }
      gl.attachShader(program, s);
      return s;
    };
    compile(gl.VERTEX_SHADER, VERT_SRC);
    compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error('GL link: ' + gl.getProgramInfoLog(program));
    }
    gl.useProgram(program);

    // Fullscreen quad.
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 0, 0,
       1, -1, 1, 0,
      -1,  1, 0, 1,
       1,  1, 1, 1,
    ]), gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(program, 'aPos');
    const aUv = gl.getAttribLocation(program, 'aUv');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

    this._gl = { program, aPos, aUv };
    this._uCamera = gl.getUniformLocation(program, 'uCamera');
    this._uZoom = gl.getUniformLocation(program, 'uZoom');
    this._uTime = gl.getUniformLocation(program, 'uTime');
    this._uResolution = gl.getUniformLocation(program, 'uResolution');
    gl.uniform1i(gl.getUniformLocation(program, 'uScreen'), 0);
  }

  /* ---------------------------------------------------------------- sprites */

  _buildSprites() {
    this.sprites = new Map();
    // Procedural pixel sprites drawn into tiny offscreen canvases.
    this.sprites.set('floor', this._makeSprite(8, 8, (ctx) => {
      ctx.fillStyle = C.floor;
      ctx.fillRect(0, 0, 8, 8);
      ctx.fillStyle = C.floor2;
      ctx.fillRect(0, 0, 4, 4);
      ctx.fillRect(4, 4, 4, 4);
    }));
    this.sprites.set('wall', this._makeSprite(8, 8, (ctx) => {
      ctx.fillStyle = C.wall;
      ctx.fillRect(0, 0, 8, 8);
      ctx.fillStyle = C.wallEdge;
      ctx.fillRect(0, 0, 8, 2);
      ctx.fillRect(0, 0, 2, 8);
    }));
    this.sprites.set('door', this._makeSprite(8, 8, (ctx) => {
      ctx.fillStyle = C.wall;
      ctx.fillRect(0, 0, 8, 8);
      ctx.fillStyle = C.doorDim;
      ctx.fillRect(2, 2, 4, 4);
      ctx.fillStyle = C.door;
      ctx.fillRect(3, 3, 2, 2);
    }));
    this.sprites.set('conveyor', this._makeSprite(8, 8, (ctx) => {
      ctx.fillStyle = C.conveyor;
      ctx.fillRect(0, 0, 8, 8);
      ctx.fillStyle = C.conveyorMove;
      ctx.fillRect(0, 4, 8, 1);
    }));

    const propColors = {
      computer: C.computer, orchestrator: C.orchestrator, dish: C.dish,
      cabinet: C.cabinet, notebook: C.notebook, workbench: C.workbench,
      studio: C.studio, jukebox: C.jukebox,
    };
    for (const [type, color] of Object.entries(propColors)) {
      this.sprites.set(`prop-${type}`, this._makeSprite(8, 8, (ctx) => {
        ctx.fillStyle = '#111827';
        ctx.fillRect(0, 0, 8, 8); // base plinth
        ctx.fillStyle = color;
        ctx.fillRect(2, 1, 4, 4); // device body
        ctx.fillStyle = '#0b0f19';
        ctx.fillRect(3, 2, 2, 2); // screen/details
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.35;
        ctx.fillRect(3, 5, 2, 1); // glow foot
        ctx.globalAlpha = 1;
      }));
    }
  }

  _makeSprite(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'));
    return c;
  }

  /* ---------------------------------------------------------------- entity state */

  /** Set render state for an agent (called by the agent/event layer). */
  setAgent(agentId, { x, y, room, state, facing, color } = {}) {
    let a = this.agents.get(agentId);
    if (!a) {
      a = { x: 0, y: 0, room: null, state: 'idle', facing: 'down', color: C.agentIdle, targetX: 0, targetY: 0 };
      this.agents.set(agentId, a);
    }
    if (x !== undefined) { a.x = x; a.y = y; a.targetX = x; a.targetY = y; }
    if (room !== undefined) a.room = room;
    if (state !== undefined) a.state = state;
    if (facing !== undefined) a.facing = facing;
    if (color !== undefined) a.color = color;
    return a;
  }

  /** Command an agent to walk to a world tile (triggers walking animation). */
  moveAgentTo(agentId, x, y) {
    const a = this.agents.get(agentId);
    if (!a) return false;
    a.targetX = x; a.targetY = y;
    a.state = 'walking';
    return true;
  }

  /** BFS pathfinding through doors between two world tiles. */
  findPath(layout, startRoom, startPos, endRoom, endPos) {
    const adj = new Map();
    for (const door of layout.doors) {
      if (!adj.has(door.from)) adj.set(door.from, []);
      if (!adj.has(door.to)) adj.set(door.to, []);
      adj.get(door.from).push({ neighbor: door.to, door, side: 'from', x: door.ax, y: door.ay });
      adj.get(door.to).push({ neighbor: door.from, door, side: 'to', x: door.bx, y: door.by });
    }

    const start = startRoom; const goal = endRoom;
    const queue = [start];
    const visited = new Set([start]);
    const parent = new Map(); // roomId -> {prev, door, exitPos}

    let found = false;
    while (queue.length) {
      const cur = queue.shift();
      if (cur === goal) { found = true; break; }
      for (const edge of (adj.get(cur) || [])) {
        if (!visited.has(edge.neighbor)) {
          visited.add(edge.neighbor);
          parent.set(edge.neighbor, { prev: cur, door: edge.door, exit: { x: edge.x, y: edge.y } });
          queue.push(edge.neighbor);
        }
      }
    }
    if (!found && start !== goal) return null;

    // Reconstruct room chain.
    const chain = [];
    let at = goal;
    while (at !== start) {
      chain.push(at);
      const p = parent.get(at);
      at = p.prev;
    }
    chain.push(start);
    chain.reverse();

    // Build waypoints in world tiles.
    const waypoints = [{ x: startPos.x, y: startPos.y }];
    for (let i = 0; i < chain.length - 1; i++) {
      const fromRoom = chain[i]; const toRoom = chain[i + 1];
      const door = layout.doors.find((d) =>
        (d.from === fromRoom && d.to === toRoom) || (d.from === toRoom && d.to === fromRoom));
      if (!door) continue;
      // Exit side of current room.
      const exit = (door.from === fromRoom) ? { x: door.ax, y: door.ay } : { x: door.bx, y: door.by };
      // Entry side of next room.
      const entry = (door.to === fromRoom) ? { x: door.ax, y: door.ay } : { x: door.bx, y: door.by };
      waypoints.push(exit);
      waypoints.push(entry);
    }
    waypoints.push({ x: endPos.x, y: endPos.y });
    return waypoints;
  }

  /* ---------------------------------------------------------------- conveyors */

  /** Spawn a work-item box on a conveyor path (source -> belt -> bay). */
  spawnBox(path) {
    const box = {
      id: `box-${++this.boxCounter}`,
      path, index: 0, progress: 0,
      x: path[0].x, y: path[0].y,
      done: false,
    };
    this.boxes.push(box);
    return box;
  }

  removeBox(boxId) {
    this.boxes = this.boxes.filter((b) => b.id !== boxId);
  }

  /* ---------------------------------------------------------------- update */

  /** Advance simulation by dt seconds. Returns true if anything moved. */
  update(dt) {
    let moving = false;

    // Agents walk toward targets.
    const speed = this.reducedMotion ? 0.06 : 0.14; // tiles per frame (approx)
    for (const a of this.agents.values()) {
      if (a.state !== 'walking') continue;
      const dx = a.targetX - a.x;
      const dy = a.targetY - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.05) {
        a.x = a.targetX; a.y = a.targetY;
        a.state = 'at-desk';
        a.facing = 'down';
      } else {
        const step = speed; // per frame; dt folded into render pacing instead
        const move = Math.min(step, dist);
        a.x += (dx / dist) * move;
        a.y += (dy / dist) * move;
        // Facing from movement direction.
        if (Math.abs(dx) > Math.abs(dy)) a.facing = dx > 0 ? 'right' : 'left';
        else a.facing = dy > 0 ? 'down' : 'up';
        moving = true;
      }
    }

    // Boxes flow along conveyor paths.
    for (const box of this.boxes) {
      if (box.done) continue;
      const seg = box.path[box.index];
      if (!seg) { box.done = true; continue; }
      const dx = seg.x - box.x;
      const dy = seg.y - box.y;
      const dist = Math.hypot(dx, dy);
      const step = this.reducedMotion ? 0.05 : 0.12;
      if (dist < 0.05) {
        box.x = seg.x; box.y = seg.y;
        box.index++;
        if (box.index >= box.path.length) box.done = true;
      } else {
        const move = Math.min(step, dist);
        box.x += (dx / dist) * move;
        box.y += (dy / dist) * move;
        moving = true;
      }
    }
    this.boxes = this.boxes.filter((b) => !b.done);

    // Camera follow-lock.
    if (this.camera.followLock && this.camera.target) {
      const tx = this.camera.target.x * this.tileSize;
      const ty = this.camera.target.y * this.tileSize;
      this.camera.x += (tx - this.camera.x) * this.camera.lerp;
      this.camera.y += (ty - this.camera.y) * this.camera.lerp;
      if (Math.abs(tx - this.camera.x) > 0.5 || Math.abs(ty - this.camera.y) > 0.5) moving = true;
    }

    this.moving = moving;
    return moving;
  }

  /** Target camera at a world tile. */
  follow(tx, ty) {
    this.camera.target = { x: tx, y: ty };
    this.camera.followLock = true;
  }

  unfollow() { this.camera.followLock = false; this.camera.target = null; }

  setZoom(z) { this.camera.zoom = Math.min(Math.max(z, 0.5), 3); }

  /* ---------------------------------------------------------------- drawing */

  /** Draw one frame into the buffer + CRT-present to the display. */
  draw(now) {
    const ctx = this.ctx;
    const ts = this.tileSize;
    const layout = this.layout;

    ctx.save();
    ctx.fillStyle = C.space;
    ctx.fillRect(0, 0, this.worldW, this.worldH);

    // Tiles.
    for (let ty = 0; ty < layout.gridH; ty++) {
      for (let tx = 0; tx < layout.gridW; tx++) {
        const type = layout.tiles[ty][tx];
        const px = tx * ts; const py = ty * ts;
        if (!type) continue;
        if (type === TILE.FLOOR) this._drawTile('floor', px, py);
        else if (type === TILE.WALL) this._drawTile('wall', px, py);
        else if (type === TILE.DOOR) this._drawTile('door', px, py);
        else if (type === TILE.CONVEYOR) this._drawTile('conveyor', px, py);
      }
    }

    // Rooms (fill interiors already done by tiles; draw room labels faintly).
    ctx.fillStyle = 'rgba(56,189,248,0.06)';
    ctx.font = '10px monospace';
    for (const room of layout.rooms) {
      ctx.fillText(room.name, room.x * ts + 4, room.y * ts + 11);
    }

    // Props (station objects).
    for (const prop of layout.props) {
      this._drawProp(prop.objectType, prop.x * ts, prop.y * ts);
    }

    // Conveyor boxes.
    ctx.fillStyle = C.box;
    for (const box of this.boxes) {
      const px = box.x * ts; const py = box.y * ts;
      ctx.fillRect(px + 6, py + 6, 4, 4);
      ctx.fillStyle = C.boxTop;
      ctx.fillRect(px + 7, py + 7, 2, 2);
      ctx.fillStyle = C.box;
    }

    // Agents (pixel sprites).
    for (const a of this.agents.values()) {
      this._drawAgent(a, a.x * ts, a.y * ts);
    }

    ctx.restore();

    // Present through CRT shader.
    this._present(now);
  }

  _drawTile(key, px, py) {
    const sprite = this.sprites.get(key);
    if (!sprite) return;
    this.ctx.drawImage(sprite, px, py);
  }

  _drawProp(type, px, py) {
    const sprite = this.sprites.get(`prop-${type}`) || this.sprites.get('prop-prop');
    if (!sprite) return;
    this.ctx.drawImage(sprite, px + 2, py + 2);
  }

  _drawAgent(a, px, py) {
    const ctx = this.ctx;
    const s = 4; // sprite scale in buffer pixels
    const base = a.state === 'running' ? C.agentRun : (a.state === 'waiting' ? C.agentWait : (a.state === 'walking' ? C.agentWalk : C.agentIdle));
    const head = '#f0f0f0';

    ctx.save();
    ctx.translate(px + 2, py + 2);

    // Body (8x8 pixel art).
    const body = [
      '....',
      '.AA.',
      '.AA.',
      'AAAA',
      '.AA.',
      '.AA.',
      '....',
    ];
    ctx.fillStyle = base;
    for (let r = 0; r < body.length; r++) {
      for (let c = 0; c < body[r].length; c++) {
        if (body[r][c] === 'A') ctx.fillRect(c * s, r * s, s, s);
      }
    }
    // Head.
    ctx.fillStyle = head;
    ctx.fillRect(1 * s, 0 * s, 2 * s, 1 * s);
    ctx.fillRect(1 * s, 1 * s, 2 * s, 2 * s);

    // Facing antenna.
    ctx.fillStyle = '#ffffff';
    const face = { up: [1, -1], down: [1, 6], left: [-1, 1], right: [3, 1] };
    const f = face[a.facing] || face.down;
    ctx.fillRect(f[0] * s, f[1] * s, s, s);

    // Waiting -> raised hand pixel above head.
    if (a.state === 'waiting') {
      ctx.fillStyle = C.agentWait;
      ctx.fillRect(1 * s, -1 * s, 2 * s, 1 * s);
    }

    ctx.restore();
  }

  /* ---------------------------------------------------------------- present */

  _present(now) {
    const gl = this.gl;
    const { program } = this._gl;

    // Upload buffer canvas as a texture.
    let texture = this._glTexture;
    if (!texture) {
      texture = gl.createTexture();
      this._glTexture = texture;
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.bufferCanvas);

    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0.01, 0.02, 0.04, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(program);
    gl.uniform2f(this._uCamera, this.camera.x, this.camera.y);
    gl.uniform1f(this._uZoom, this.camera.zoom);
    gl.uniform1f(this._uTime, now * 0.001);
    gl.uniform2f(this._uResolution, gl.drawingBufferWidth, gl.drawingBufferHeight);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /* ---------------------------------------------------------------- loop */

  /** Target FPS based on motion state and reduced-motion preference. */
  _targetFps() {
    if (this.reducedMotion) return 30;
    if (this.moving) return 144;
    return 60;
  }

  _loop = (now) => {
    if (!this.running) return;
    const dt = this.lastTime ? (now - this.lastTime) / 1000 : 0;
    this.lastTime = now;

    const targetFps = this._targetFps();
    const interval = 1000 / targetFps;

    // Sim step only when enough time elapsed (render pacing).
    if (this.lastFrameTime === undefined) this.lastFrameTime = now;
    const elapsed = now - this.lastFrameTime;

    if (elapsed >= interval) {
      this.lastFrameTime = now - (elapsed % interval);
      this.update(dt);
      this.draw(now);
    }

    this.raf = requestAnimationFrame(this._loop);
  };

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.lastFrameTime = this.lastTime;
    this._loop(this.lastTime);
  }

  stop() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  resize() { /* display canvas is CSS-sized; buffer fixed */ }
}

/** Create a World instance wired to a display + buffer canvas pair. */
export function createWorld({ displayCanvas, bufferCanvas, layout, reducedMotion = false }) {
  return new World({ displayCanvas, bufferCanvas, layout, reducedMotion });
}
