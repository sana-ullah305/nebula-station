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
 * @property {string} scope - 'org'|'department'|'project'|'stream' ('global' accepted as alias for 'org')
 * @property {string} [departmentId] - Department id, required when scope === 'department'
 * @property {string} [projectId] - Project/factory id, required when scope === 'project'
 * @property {string} [sourceRunId]
 * @property {string} origin - 'commander'|'api'|'channel'|'nightshift'|'schedule'
 * @property {number} createdAt
 * @property {number} useCount
 * @property {number} trust - 0-1
 * @property {boolean} pinned
 * @property {boolean} confirmation - User confirmed
 * @property {string} [statedBy] - Agent ID
 * @property {number} distrust - Distrust counter
 * @property {Array<{trust: number, timestamp: number, reason: string, delta: number}>} history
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
  const { workspaceRoot, bus, agentId, agentRoster = [], factoryStore } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const notebookPath = resolve(join(workspaceRoot, 'notebook.json'));

  const deptByAgent = new Map(agentRoster.map(a => [a.id, a.departmentId]));
  const knownAgentIds = new Set(agentRoster.map(a => a.id));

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
   * Resolve the effective agent id for a call (explicit ctx > instance agentId).
   * Undefined = system mode: no scope enforcement.
   * @param {string} [ctxAgentId]
   * @returns {string|undefined}
   */
  function effectiveAgentId(ctxAgentId) {
    return ctxAgentId || agentId;
  }

  /**
   * Department of the effective agent (undefined when no agent context).
   * @param {string} id
   * @returns {string|undefined}
   */
  function agentDept(id) {
    return id ? deptByAgent.get(id) : undefined;
  }

  /**
   * Project/factory ids the agent is linked to (via factory store assignments).
   * @param {string} id
   * @returns {string[]}
   */
  function linkedProjectIds(id) {
    if (!id || !factoryStore) return [];
    try {
      return (factoryStore.list({ agentId: id }) || []).map(f => f.id);
    } catch {
      return [];
    }
  }

  /**
   * Scope write enforcement.
   * @param {object} record
   * @param {string} id - effective agent id
   * @returns {{ ok: boolean, error?: string }}
   */
  function scopeCheckWrite(record, id) {
    const scope = record.scope || 'org';
    const dept = record.departmentId;
    const project = record.projectId;

    // System mode (no agent context): no enforcement.
    if (!id) return { ok: true };

    const isMember = knownAgentIds.has(id);

    switch (scope) {
      case 'org':
      case 'global':
        return { ok: true };
      case 'department': {
        if (!dept) return { ok: false, error: 'departmentId is required for department scope' };
        if (!isMember) return { ok: false, error: 'agent not found in roster' };
        if (dept !== agentDept(id)) return { ok: false, error: 'cannot write to another department' };
        return { ok: true };
      }
      case 'project': {
        if (!project) return { ok: false, error: 'projectId is required for project scope' };
        if (!isMember) return { ok: false, error: 'agent not found in roster' };
        if (!linkedProjectIds(id).includes(project)) return { ok: false, error: 'agent not linked to project' };
        return { ok: true };
      }
      case 'stream':
        return { ok: true };
      default:
        return { ok: false, error: `unknown scope "${scope}"` };
    }
  }

  /**
   * Scope read enforcement. True if the agent may read the record.
   * @param {object} record
   * @param {string} id - effective agent id
   * @returns {boolean}
   */
  function scopeCheckRead(record, id) {
    const scope = record.scope || 'org';
    if (!id) return true; // system mode: no enforcement
    const dept = record.departmentId;
    const project = record.projectId;
    const isMember = knownAgentIds.has(id);

    switch (scope) {
      case 'org':
      case 'global':
        return true;
      case 'department':
        return isMember && dept === agentDept(id);
      case 'project':
        return isMember && linkedProjectIds(id).includes(project);
      case 'stream':
        return true;
      default:
        return false;
    }
  }

  /**
   * Create a new memory record
   * @param {Omit<MemoryRecord, 'id'|'createdAt'|'useCount'|'trust'|'pinned'|'confirmation'|'distrust'|'history'>} record
   * @param {object} [opts]
   * @param {string} [opts.agentId] - calling agent (overrides instance agentId)
   * @returns {Promise<MemoryRecord>}
   */
  async function write(record, { agentId: ctxAgentId } = {}) {
    const id = effectiveAgentId(ctxAgentId);

    // System mode (no agent context): write without scope enforcement.
    if (id) {
      // Auto-fill department from agent context for department-scoped writes
      if (record.scope === 'department' && !record.departmentId) {
        const dept = agentDept(id);
        if (!dept) {
          throw new Error('memory scope violation: agent has no department');
        }
        record = { ...record, departmentId: dept };
      }

      const check = scopeCheckWrite(record, id);
      if (!check.ok) {
        throw new Error(`memory scope violation: ${check.error}`);
      }
    }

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
   * @param {object} [opts]
   * @param {string} [opts.agentId] - calling agent (overrides instance agentId)
   * @returns {Promise<MemoryRecord|null>} null when not found or not in scope
   */
  async function read(id, { agentId: ctxAgentId } = {}) {
    const record = records.get(id);
    if (!record) return null;
    const caller = effectiveAgentId(ctxAgentId);
    if (!scopeCheckRead(record, caller)) return null;
    record.useCount++;
    await save();
    return record;
  }
  
  /**
   * Update a memory record (trust adjustment, feedback)
   * @param {string} id
   * @param {Partial<MemoryRecord>} updates
   * @returns {Promise<MemoryRecord|null>}
   */
  async function update(id, updates, { agentId: ctxAgentId } = {}) {
    const record = records.get(id);
    if (!record) return null;
    const caller = effectiveAgentId(ctxAgentId);
    if (!scopeCheckRead(record, caller)) return null;
    
    const now = Date.now();
    let trustChanged = false;
    
    // Handle trust delta
    if (updates.trustDelta !== undefined) {
      const newTrust = nextTrust(record.trust, updates.trustDelta);
      record.history.push({
        trust: newTrust,
        timestamp: now,
        reason: updates.trustReason || 'feedback',
        delta: updates.trustDelta
      });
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
  async function search(options = {}, { agentId: ctxAgentId } = {}) {
    const { query, kind, scope, origin, minTrust = 0, limit = 50 } = options;
    const caller = effectiveAgentId(ctxAgentId);
    let results = Array.from(records.values()).filter(r => scopeCheckRead(r, caller));
    
    if (kind) results = results.filter(r => r.kind === kind);
    if (scope) results = results.filter(r => r.scope === scope);
    if (origin) results = results.filter(r => r.origin === origin);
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
   * List all records the calling agent may read.
   * @param {object} [opts]
   * @param {string} [opts.agentId] - calling agent (overrides instance agentId)
   * @returns {MemoryRecord[]}
   */
  function list({ agentId: ctxAgentId } = {}) {
    const caller = effectiveAgentId(ctxAgentId);
    return Array.from(records.values()).filter(r => scopeCheckRead(r, caller));
  }
  
  /**
   * Delete a record
   * @param {string} id
   * @returns {Promise<boolean>}
   */
  async function deleteRecord(id, { agentId: ctxAgentId } = {}) {
    const record = records.get(id);
    if (!record) return false;
    const caller = effectiveAgentId(ctxAgentId);
    if (!scopeCheckRead(record, caller)) return false;
    const deleted = records.delete(id);
    if (deleted) await save();
    return deleted;
  }
  
  return { load, write, read, update, feedback, search, findNearDupe, originOf, list, deleteRecord, nextTrust, decayTrust };
}

export default { createMemCore, MEMORY_KINDS };
