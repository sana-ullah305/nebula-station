/**
 * NEBULA STATION — Original color palette (deep space nebula theme)
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */

export const PALETTE = {
  // Deep space background
  space: '#05080a',
  spaceDeep: '#020305',

  // Floor / tiles
  floor: '#0f172a',
  floor2: '#172136',
  floorBorder: '#1e293b',

  // Walls
  wall: '#1e293b',
  wallEdge: '#334155',
  wallShadow: '#0f172a',

  // Doors / portals
  door: '#22d3ee',
  doorDim: '#0891b2',
  doorGlow: '#06b6d4',

  // Conveyor belts
  conveyor: '#374151',
  conveyorMove: '#6b7280',
  conveyorEdge: '#4b5563',

  // Station objects (capability-granting)
  computer: '#60a5fa',
  orchestrator: '#22d3ee',
  dish: '#a78bfa',
  cabinet: '#94a3b8',
  notebook: '#fbbf24',
  workbench: '#6b7280',
  studio: '#f472b6',
  jukebox: '#ef4444',

  // Agent states
  agentIdle: '#8b5cf6',   // purple — idle
  agentWalk: '#38bdf8',   // cyan — walking
  agentRun: '#22d3ee',    // bright cyan — running
  agentWait: '#f59e0b',   // amber — waiting (permission prompt)
  agentComplete: '#22c55e', // green — completing

  // Deliverables / crates
  box: '#d97706',
  boxTop: '#fbbf24',
  boxSide: '#b45309',

  // UI / text
  text: '#e5e7eb',
  muted: '#8b97a8',
  accent: '#38bdf8',
  ok: '#22c55e',
  warn: '#f59e0b',
  bad: '#ef4444',
  panel: '#0b1220',
  panel2: '#11192b',

  // CRT phosphor
  phosphor: '#00ff88',
  phosphorDim: '#00cc77',

  // Nebula accents (deep space colors)
  nebulaPurple: '#6b3fa0',
  nebulaTeal: '#00d4aa',
  nebulaCoral: '#ff6b35',
  nebulaPink: '#d946ef',
};

/**
 * Convert hex color to CSS rgb string.
 */
export function toRgb(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `${r},${g},${b}`;
}
