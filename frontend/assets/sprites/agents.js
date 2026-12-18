/*
 * NEBULA STATION — Programmatic Agent Sprites
 * Generates pixel-art agent sprites on Canvas 2D (no external image files).
 * Original NEBULA branding — no StarNet assets.
 *
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { PALETTE } from '../palette.js';

const SIZE = 16; // base sprite size

/** Draw a pixel at (x, y) with color. */
function px(ctx, x, y, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, 1, 1);
}

/** Draw a filled rectangle of pixels. */
function fill(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

/**
 * Agent body shapes (pixel art patterns).
 * Returns an array of {x, y, color} pixel instructions.
 */
function bodyPixels(color) {
  const c = color;
  return [
    // Head (2x2)
    { x: 7, y: 0, color: c }, { x: 8, y: 0, color: c },
    { x: 7, y: 1, color: c }, { x: 8, y: 1, color: c },
    // Shoulders
    { x: 6, y: 2, color: c }, { x: 9, y: 2, color: c },
    // Torso
    { x: 7, y: 3, color: c }, { x: 8, y: 3, color: c },
    { x: 7, y: 4, color: c }, { x: 8, y: 4, color: c },
    { x: 7, y: 5, color: c }, { x: 8, y: 5, color: c },
    // Legs
    { x: 6, y: 6, color: c }, { x: 9, y: 6, color: c },
    { x: 6, y: 7, color: c }, { x: 9, y: 7, color: c },
    // Feet
    { x: 5, y: 8, color: c }, { x: 10, y: 8, color: c },
    { x: 5, y: 9, color: c }, { x: 10, y: 9, color: c },
  ];
}

/** Agent facing directions (offsets for arm positions). */
const FACING = {
  down: { ax: [7, 8], ay: [5, 5] },
  up:   { ax: [7, 8], ay: [2, 2] },
  left: { ax: [5], ay: [4] },
  right:{ ax: [10], ay: [4] },
};

/**
 * Create an agent sprite canvas for a given color and facing.
 * @param {CanvasRenderingContext2D} ctx - offscreen canvas context
 * @param {string} color - agent tint color
 * @param {'down'|'up'|'left'|'right'} facing
 * @returns {HTMLCanvasElement} 16x16 sprite canvas
 */
export function createAgentSprite(color, facing = 'down') {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const c = canvas.getContext('2d');

  // Clear
  c.clearRect(0, 0, SIZE, SIZE);

  // Draw body pixels
  for (const p of bodyPixels(color)) {
    px(c, p.x, p.y, p.color);
  }

  // Draw arm reaching toward facing direction
  const f = FACING[facing] || FACING.down;
  for (let i = 0; i < f.ax.length; i++) {
    px(c, f.ax[i], f.ay[i], '#e5e7eb'); // hand highlight
  }

  // Face eyes (two small dots)
  px(c, 7, 1, '#05080a');
  px(c, 8, 1, '#05080a');

  // Add contrast outline
  px(c, 6, 0, '#1e1e2a');
  px(c, 9, 0, '#1e1e2a');
  px(c, 6, 9, '#1e1e2a');
  px(c, 9, 9, '#1e1e2a');
  px(c, 5, 8, '#1e1e2a');
  px(c, 10, 8, '#1e1e2a');

  return canvas;
}

/** Create sprites for all agent states. */
export function createAgentSprites(color) {
  return {
    idle: createAgentSprite(color, 'down'),
    walking: createAgentSprite(color, 'right'),
    running: createAgentSprite(color, 'right'),
    waiting: createAgentSprite('#f59e0b', 'down'),
    completing: createAgentSprite('#22c55e', 'down'),
  };
}

/**
 * Create a deliverable crate sprite (OUTBOX work item).
 * @returns {HTMLCanvasElement} 16x16 crate sprite
 */
export function createCrateSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, SIZE, SIZE);

  // Box body
  fill(c, 4, 4, 8, 8, PALETTE.box);
  // Box top
  fill(c, 5, 4, 6, 2, PALETTE.boxTop);
  // Box side shade
  fill(c, 10, 4, 2, 4, PALETTE.boxSide);
  // Crate lines
  px(c, 6, 6, PALETTE.boxSide);
  px(c, 8, 6, PALETTE.boxSide);
  px(c, 6, 8, PALETTE.boxSide);
  px(c, 8, 8, PALETTE.boxSide);

  return canvas;
}

/**
 * Create a conveyor belt sprite segment.
 * @param {'horizontal'|'vertical'} direction
 * @returns {HTMLCanvasElement} 16x16 conveyor sprite
 */
export function createConveyorSprite(direction = 'horizontal') {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, SIZE, SIZE);

  // Belt body
  fill(c, 0, 6, SIZE, 4, PALETTE.conveyor);
  fill(c, 6, 0, 4, SIZE, PALETTE.conveyor);

  // Movement arrows
  if (direction === 'horizontal') {
    px(c, 2, 8, PALETTE.conveyorMove);
    px(c, 5, 8, PALETTE.conveyorMove);
    px(c, 8, 8, PALETTE.conveyorMove);
    px(c, 11, 8, PALETTE.conveyorMove);
  } else {
    px(c, 8, 2, PALETTE.conveyorMove);
    px(c, 8, 5, PALETTE.conveyorMove);
    px(c, 8, 8, PALETTE.conveyorMove);
    px(c, 8, 11, PALETTE.conveyorMove);
  }

  return canvas;
}
