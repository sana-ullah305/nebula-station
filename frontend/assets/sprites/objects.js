/*
 * NEBULA STATION — Programmatic Object Sprites
 * Generates pixel-art object sprites for room objects (computer, cabinet, etc.)
 * Original NEBULA branding — no StarNet assets.
 *
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { PALETTE } from '../palette.js';

const SIZE = 16;

function px(ctx, x, y, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, 1, 1);
}

function fill(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

/**
 * Create object sprites keyed by object type.
 * @returns {Record<string, HTMLCanvasElement>}
 */
export function createObjectSprites() {
  const sprites = {};

  // Computer (monitor + keyboard)
  sprites.computer = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 5, 2, 6, 5, PALETTE.computer);   // monitor
    fill(c, 6, 1, 4, 1, '#05080a');           // screen
    fill(c, 4, 7, 8, 2, PALETTE.wallEdge);    // keyboard base
    fill(c, 5, 7, 6, 1, PALETTE.computer);    // keyboard keys
    px(c, 5, 8, '#05080a'); px(c, 7, 8, '#05080a');
    px(c, 8, 8, '#05080a');
    return canvas;
  })();

  // Orchestrator (command console)
  sprites.orchestrator = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 4, 3, 8, 6, PALETTE.orchestrator); // console body
    fill(c, 6, 3, 4, 1, '#05080a');             // display
    fill(c, 6, 4, 4, 1, '#05080a');
    fill(c, 6, 5, 4, 1, '#05080a');
    px(c, 5, 3, '#05080a'); px(c, 9, 3, '#05080a');
    px(c, 5, 8, '#05080a'); px(c, 9, 8, '#05080a');
    return canvas;
  })();

  // Dish (web terminal / comms)
  sprites.dish = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 5, 6, 6, 2, PALETTE.dish);           // dish body
    fill(c, 7, 4, 2, 2, '#05080a');              // signal
    px(c, 7, 3, PALETTE.dish); px(c, 8, 3, PALETTE.dish);
    px(c, 8, 2, PALETTE.dish);
    fill(c, 6, 2, 4, 1, PALETTE.wallEdge);       // mount
    fill(c, 7, 1, 2, 1, PALETTE.wallEdge);
    return canvas;
  })();

  // Cabinet (file cabinet)
  sprites.cabinet = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 4, 4, 8, 8, PALETTE.cabinet);   // cabinet body
    fill(c, 5, 4, 6, 2, PALETTE.cabinet);   // top drawer
    fill(c, 5, 6, 6, 2, PALETTE.cabinet);   // bottom drawer
    px(c, 7, 5, '#05080a'); px(c, 7, 7, '#05080a'); // handles
    px(c, 3, 8, '#1e293b'); px(c, 12, 8, '#1e293b'); // base
    return canvas;
  })();

  // Notebook (open book)
  sprites.notebook = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 4, 5, 3, 6, PALETTE.notebook);   // left page
    fill(c, 7, 5, 3, 6, PALETTE.notebook);   // right page
    fill(c, 5, 5, 4, 1, '#d97706');           // binding
    px(c, 5, 6, '#b45309'); px(c, 7, 6, '#b45309'); // text lines
    px(c, 5, 7, '#b45309'); px(c, 7, 7, '#b45309');
    px(c, 5, 8, '#b45309'); px(c, 7, 8, '#b45309');
    return canvas;
  })();

  // Workbench (engineering station)
  sprites.workbench = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 4, 6, 8, 4, PALETTE.workbench);   // bench
    fill(c, 5, 5, 2, 1, '#ef4444');           // soldering iron tip
    fill(c, 7, 5, 2, 1, '#ef4444');
    fill(c, 6, 3, 4, 2, '#05080a');           // circuit board
    px(c, 6, 4, '#05080a'); px(c, 8, 4, '#05080a');
    return canvas;
  })();

  // Studio (creative workstation)
  sprites.studio = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 4, 4, 8, 8, PALETTE.studio);   // studio desk
    fill(c, 6, 6, 4, 2, '#ffffff');         // canvas
    px(c, 6, 7, '#f472b6'); px(c, 7, 7, '#f472b6'); // brush strokes
    px(c, 8, 6, '#f472b6'); px(c, 9, 7, '#f472b6');
    return canvas;
  })();

  // Jukebox (media / comms)
  sprites.jukebox = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 4, 4, 8, 8, PALETTE.jukebox);   // jukebox body
    fill(c, 5, 5, 6, 2, '#05080a');         // display
    fill(c, 7, 7, 2, 1, '#ffffff');         // button
    fill(c, 7, 8, 2, 1, '#ffffff');
    return canvas;
  })();

  return sprites;
}

/**
 * Create tile sprites for station floor/walls/doors.
 * @returns {Record<string, HTMLCanvasElement>}
 */
export function createTileSprites() {
  const sprites = {};

  sprites.floor = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 0, 0, SIZE, SIZE, PALETTE.floor);
    // Add subtle variation pixels
    px(c, 2, 2, PALETTE.floor2);
    px(c, 13, 13, PALETTE.floor2);
    px(c, 2, 13, PALETTE.floorBorder);
    px(c, 13, 2, PALETTE.floorBorder);
    return canvas;
  })();

  sprites.wall = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 0, 0, SIZE, SIZE, PALETTE.wall);
    fill(c, 0, 0, SIZE, 2, PALETTE.wallEdge);    // top edge
    fill(c, 0, SIZE - 2, SIZE, 2, PALETTE.wallShadow); // bottom shadow
    return canvas;
  })();

  sprites.door = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 0, 0, SIZE, SIZE, PALETTE.door);
    fill(c, 2, 2, SIZE - 4, SIZE - 4, PALETTE.doorDim); // inner panel
    px(c, 4, 4, PALETTE.doorGlow);
    px(c, 10, 10, PALETTE.doorGlow);
    return canvas;
  })();

  sprites.conveyor = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, SIZE, SIZE);
    fill(c, 0, 0, SIZE, SIZE, PALETTE.conveyor);
    px(c, 4, 8, PALETTE.conveyorMove);
    px(c, 8, 8, PALETTE.conveyorMove);
    px(c, 12, 8, PALETTE.conveyorMove);
    return canvas;
  })();

  return sprites;
}
