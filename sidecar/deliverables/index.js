/**
 * @fileoverview Deliverable Store — Lifecycle index (kept/implemented/discarded/failed)
 * @license MIT
 */

import { atomicRead, atomicWrite } from '../persistence.js';
import { join } from 'path';
import { randomUUID } from 'crypto';

/**
 * Deliverable lifecycle status
 * @readonly
 * @enum {string}
 */
export const DELIVERABLE_STATUS = {
  KEPT: 'kept',
  IMPLEMENTED: 'implemented',
  DISCARDED: 'discarded',
  FAILED: 'failed',
  PENDING: 'pending'
};

/**
 * Deliverable record
 * @typedef {object} Deliverable
 * @property {string} id
 * @property {string} agentId
 * @property {string} runId
 * @property {string} title
 * @property {string} content
 * @property {string} type - 'document'|'code'|'design'|'report'|'listing'|'artifact'
 * @property {string} status
 * @property {number} createdAt
 * @property {number} [updatedAt]
 * @property {string} [filePath]
 * @property {object} metadata
 */

/**
 * Create deliverable store
 * @param {object} options
 * @param {string} options.workspacesRoot
 * @returns {object}
 */
export function createDeliverableStore(options) {
  const { workspacesRoot } = options;
  const libraryPath = join(workspacesRoot, 'deliverables.library.json');
  
  let library = { deliverables: [] };
  
  async function load() {
    try {
      library = await atomicRead(libraryPath, { deliverables: [] });
    } catch {
      library = { deliverables: [] };
    }
  }
  
  async function save() {
    await atomicWrite(libraryPath, library);
  }
  
  /**
   * Create deliverable note
   * @param {object} params
   * @returns {Promise<Deliverable>}
   */
  async function note({ agentId, runId, title, content, type = 'document', filePath, metadata = {} }) {
    const deliverable = {
      id: randomUUID(),
      agentId,
      runId,
      title,
      content,
      type,
      status: DELIVERABLE_STATUS.PENDING,
      createdAt: Date.now(),
      filePath,
      metadata
    };
    
    library.deliverables.push(deliverable);
    await save();
    return deliverable;
  }
  
  /**
   * Update deliverable status
   * @param {string} id
   * @param {string} status
   */
  async function updateStatus(id, status) {
    const d = library.deliverables.find(x => x.id === id);
    if (d) {
      d.status = status;
      d.updatedAt = Date.now();
      await save();
    }
  }
  
  /**
   * List deliverables
   * @param {object} filters
   * @returns {Deliverable[]}
   */
  function list(filters = {}) {
    let results = library.deliverables;
    
    if (filters.agentId) results = results.filter(d => d.agentId === filters.agentId);
    if (filters.status) results = results.filter(d => d.status === filters.status);
    if (filters.type) results = results.filter(d => d.type === filters.type);
    if (filters.since) results = results.filter(d => d.createdAt >= filters.since);
    
    return results.sort((a, b) => b.createdAt - a.createdAt);
  }
  
  /**
   * Get deliverable
   * @param {string} id
   * @returns {Deliverable|null}
   */
  function get(id) {
    return library.deliverables.find(d => d.id === id) || null;
  }
  
  return { load, save, note, updateStatus, list, get, DELIVERABLE_STATUS };
}

export default { createDeliverableStore, DELIVERABLE_STATUS };
