/**
 * @fileoverview Workshop Store — Away builds, artifact management
 * @license MIT
 */

import { atomicRead, atomicWrite } from '../persistence.js';
import { join } from 'path';

/**
 * Workshop state
 * @typedef {object} WorkshopState
 * @property {string} agentId
 * @property {string} sessionId
 * @property {Array<{path: string, content: string, timestamp: number}>} artifacts
 * @property {object} metadata
 */

/**
 * Create workshop store
 * @param {object} options
 * @param {string} options.workspaceRoot
 * @returns {object}
 */
export function createWorkshopStore(options) {
  const { workspaceRoot } = options;
  const workshopPath = join(workspaceRoot, 'workshop.json');
  
  let state = {
    agentId: '',
    sessionId: '',
    artifacts: [],
    metadata: {}
  };
  
  async function load() {
    try {
      const data = await atomicRead(workshopPath, state);
      state = { ...state, ...data };
    } catch {
      // Use defaults
    }
  }
  
  async function save() {
    await atomicWrite(workshopPath, state);
  }
  
  function getState() {
    return { ...state };
  }
  
  async function setSession(sessionId) {
    state.sessionId = sessionId;
    state.artifacts = [];
    await save();
  }
  
  async function addArtifact(path, content) {
    state.artifacts.push({ path, content, timestamp: Date.now() });
    await save();
  }
  
  async function getArtifact(path) {
    return state.artifacts.find(a => a.path === path) || null;
  }
  
  async function listArtifacts() {
    return [...state.artifacts];
  }
  
  async function clear() {
    state.artifacts = [];
    await save();
  }
  
  return { load, save, getState, setSession, addArtifact, getArtifact, listArtifacts, clear };
}

export default { createWorkshopStore };
