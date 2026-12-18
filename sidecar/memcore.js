/**
 * @fileoverview Memory Core — Cortex M-mem.6, trust math, provenance
 * @license MIT
 */

import { promises as fs } from 'fs';
import { join, resolve } from 'path';
import { randomUUID } from 'crypto';
import { createUBus, UBUS_EVENTS } from './ubus.js';
import { atomicRead, atomicWrite, ensureDir } from './persistence.js';

/**
 * Memory record kinds
 * @readonly
 * @enum {string}
 */
export const MEMORY_KINDS = {
  FACT: 'fact',
  PROCEDURE: 'procedure',
  PREFERENCE: 'preference',
  CONTEXT: 'context',
  DECISION: 'decision',
  ARTIFACT: 'artifact'
};

/**
 * Memory record schema (§5.2)
 * @typedef {object} MemoryRecord
 * @property {string} id - ULID
 * @property {string} kind - Memory kind
 * @property {string} title
 * @property {string} body
 * @property {string} scope - 'global'|'project'|'stream'
 * @property {string} [sourceRunId]
 * @property {string} origin - 'commander'|'api'|'channel'|'nightshift'|'schedule'
 * @property {number} createdAt
 * @property {number} useCount
 * @property {number} trust - 0-1
 * @property {boolean} pinned
 * @property {boolean} confirmation - User confirmed
 * @property {string} [statedBy] - Agent ID
 * @property {number} distrust - Distrust counter
 * @property {Array<{trust: number, timestamp: number, reason: string}>} history
 * @property {string} [restoredFrom]
 */

/**
 * Create memory core
 * @param {object} options
 * @param {string} options.workspaceRoot - Agent workspace root
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createMemCore(options) {
  const { workspaceRoot, bus } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const notebookPath = resolve(join(workspaceRoot, 'notebook.json'));
  
  let records = new Map(); // id -> MemoryRecord
  
  /**
   * Load notebook from disk
   */
  async function load() {
    try {
      const data = await atomicRead(notebookPath, { records: [] });
      records = new Map(data.records.map(r => [r.id, r]));
    } catch {
      records = new Map();
    }
  }
  
  /**
   * Save notebook to disk (atomic)
   */
  async function save() {
    await ensureDir(workspaceRoot);
    const data = { records: Array.from(records.values()) };
    await atomicWrite(notebookPath, data);
  }
  
  /**
   * Trust math: nextTrust(prev, delta) = clamp01(t + d * 0.15)
   * @param {number} prevTrust
   * @param {number} delta - -1 to 1
   * @returns {number}
   */
  function nextTrust(prevTrust, delta) {
    return Math.max(0, Math.min(1, prevTrust + delta * 0.15));
  }
  
  /**
   * Trust decay: half-life 30 days
   * @param {number} trust
   * @param {number} ageMs
   * @returns {number}
   */
  function decayTrust(trust, ageMs) {
    const halfLifeMs = 30 * 24 * 60 * 60 * 1000; // 30 days
    const decayFactor = Math.pow(0.5, ageMs / halfLifeMs);
    return trust * decayFactor;
  }
  
  /**
   * Create a new memory record
   * @param {Omit<MemoryRecord, 'id'|'createdAt'|'useCount'|'trust'|'pinned'|'confirmation'|'distrust'|'history'>} record
   * @returns {Promise<MemoryRecord>}
   */
  async function write(record) {
    const now = Date.now();
    const newRecord = {
      ...record,
      id: randomUUID(),
      createdAt: now,
      useCount: 0,
      trust: 0.5, // Default neutral trust
      pinned: false,
      confirmation: false,
      distrust: 0,
      history: [{ trust: 0.5, timestamp: now, reason: 'created' }]
    };
    
    records.set(newRecord.id, newRecord);
    await save();
    
    emit(UBUS_EVENTS['agent.tool_result'], { toolName: 'notebook.write', result: newRecord });
    return newRecord;
  }
  
  /**
   * Read a memory record
   * @param {string} id
   * @returns {Promise<MemoryRecord|null>}
   */
  async function read(id) {
    const record = records.get(id);
    if (record) {
      record.useCount++;
      await save();
    }
    return record || null;
  }
  
  /**
   * Update a memory record (trust adjustment, feedback)
   * @param {string} id
   * @param {Partial<MemoryRecord>} updates
   * @returns {Promise<MemoryRecord|null>}
   */
  async function update(id, updates) {
    const record = records.get(id);
    if (!record) return null;
    
    const now = Date.now();
    let trustChanged = false;
    
    // Handle trust delta
    if (updates.trustDelta !== undefined) {
      const newTrust = nextTrust(record.trust, updates.trustDelta);
      record.history.push({ trust: newTrust, timestamp: now, reason: updates.trustReason || 'feedback' });
      record.trust = newTrust;
      trustChanged = true;
    }
    
    // Apply other updates
    for (const [key, value] of Object.entries(updates)) {
      if (key !== 'trustDelta' && key !== 'trustReason') {
        record[key] = value;
      }
    }
    
    record.updatedAt = now;
    await save();
    
    return record;
  }
  
  /**
   * Add feedback to record
   * @param {string} id
   * @param {string} feedback
   * @param {number} trustDelta - -1 to 1
   * @returns {Promise<MemoryRecord|null>}
   */
  async function feedback(id, feedback, trustDelta = 0) {
    return update(id, { 
      trustDelta, 
      trustReason: feedback,
      lastFeedback: feedback,
      lastFeedbackAt: Date.now()
    });
  }
  
  /**
   * Search memory records
   * @param {object} options
   * @param {string} [options.query] - Text search
   * @param {string} [options.kind] - Filter by kind
   * @param {string} [options.scope] - Filter by scope
   * @param {number} [options.minTrust=0] - Minimum trust
   * @param {number} [options.limit=50]
   * @returns {Promise<MemoryRecord[]>}
   */
  async function search(options = {}) {
    const { query, kind, scope, minTrust = 0, limit = 50 } = options;
    let results = Array.from(records.values());
    
    if (kind) results = results.filter(r => r.kind === kind);
    if (scope) results = results.filter(r => r.scope === scope);
    results = results.filter(r => r.trust >= minTrust);
    
    if (query) {
      const terms = query.toLowerCase().split(/\s+/);
      results = results.filter(r => 
        terms.every(t => 
          r.title.toLowerCase().includes(t) || 
          r.body.toLowerCase().includes(t)
        )
      );
    }
    
    // Sort by trust (desc), then useCount (desc), then recency
    results.sort((a, b) => 
      b.trust - a.trust || 
      b.useCount - a.useCount || 
      b.createdAt - a.createdAt
    );
    
    return results.slice(0, limit);
  }
  
  /**
   * Near-duplicate detection (Jaccard token overlap)
   * @param {string} title
   * @param {string} body
   * @param {number} [threshold=0.8]
   * @returns {Promise<MemoryRecord|null>}
   */
  async function findNearDupe(title, body, threshold = 0.8) {
    const tokens = new Set((title + ' ' + body).toLowerCase().split(/\W+/).filter(Boolean));
    
    for (const record of records.values()) {
      const recordTokens = new Set((record.title + ' ' + record.body).toLowerCase().split(/\W+/).filter(Boolean));
      const intersection = new Set([...tokens].filter(x => recordTokens.has(x)));
      const union = new Set([...tokens, ...recordTokens]);
      const jaccard = intersection.size / union.size;
      
      if (jaccard >= threshold) return record;
    }
    
    return null;
  }
  
  /**
   * Get provenance for a run
   * @param {string} runId
   * @returns {string}
   */
  function originOf(runId) {
    // This would be enhanced with actual run tracking
    if (runId.startsWith('cmdr-')) return 'commander';
    if (runId.startsWith('api-')) return 'api';
    if (runId.startsWith('chan-')) return 'channel';
    if (runId.startsWith('night-')) return 'nightshift';
    if (runId.startsWith('sched-')) return 'schedule';
    return 'api';
  }
  
  /**
   * List all records
   * @returns {MemoryRecord[]}
   */
  function list() {
    return Array.from(records.values());
  }
  
  /**
   * Delete a record
   * @param {string} id
   * @returns {Promise<boolean>}
   */
  async function deleteRecord(id) {
    const deleted = records.delete(id);
    if (deleted) await save();
    return deleted;
  }
  
  return { load, write, read, update, feedback, search, findNearDupe, originOf, list, deleteRecord, nextTrust, decayTrust };
}

export default { createMemCore, MEMORY_KINDS };
