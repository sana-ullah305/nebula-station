/**
 * @fileoverview Deliverable Store — Lifecycle index (kept/implemented/discarded/failed)
 * with version history, approve/reject workflow and audit trail.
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
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected'
};

/**
 * Valid deliverable types (matches ARCHITECTURE.md deliverable types).
 * @readonly
 * @enum {string}
 */
export const DELIVERABLE_TYPES = {
  DOCUMENT: 'document',
  CODE: 'code',
  DESIGN: 'design',
  REPORT: 'report',
  LISTING: 'listing',
  ARTIFACT: 'artifact'
};

const VALID_TYPES = new Set(Object.values(DELIVERABLE_TYPES));
const VALID_STATUSES = new Set(Object.values(DELIVERABLE_STATUS));

/**
 * Deliverable record
 * @typedef {object} Deliverable
 * @property {string} id
 * @property {string} agentId
 * @property {string} runId
 * @property {string} title
 * @property {string} content
 * @property {'document'|'code'|'design'|'report'|'listing'|'artifact'} type
 * @property {'pending'|'approved'|'rejected'|'kept'|'implemented'|'discarded'|'failed'} status
 * @property {number} createdAt - epoch ms of first creation
 * @property {number} [updatedAt] - epoch ms of last mutation
 * @property {string} [filePath]
 * @property {object} metadata
 * @property {number} currentVersion - 1-based index into `versions` of the current version
 * @property {Array<{version:number, title:string, content:string, type:string, status:string, createdAt:number, updatedAt:number, actor:string, reason?:string}>} versions - immutable snapshots; versions[currentVersion - 1] always mirrors the current state
 * @property {Array<{action:'created'|'versioned'|'approved'|'rejected'|'status_changed', actor:string, at:number, reason?:string, version?:number, status?:string}>} audit - ordered trail of state changes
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

  function isValidType(type) {
    return VALID_TYPES.has(type);
  }

  function isValidStatus(status) {
    return VALID_STATUSES.has(status);
  }

  /**
   * Deep copy of a deliverable record (callers cannot mutate library state).
   * @param {Deliverable} d
   * @returns {Deliverable}
   */
  function copy(d) {
    return {
      id: d.id,
      agentId: d.agentId,
      runId: d.runId,
      title: d.title,
      content: d.content,
      type: d.type,
      status: d.status,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      filePath: d.filePath,
      metadata: { ...d.metadata },
      currentVersion: d.currentVersion,
      versions: d.versions ? d.versions.map(v => ({ ...v })) : [],
      audit: d.audit ? d.audit.map(a => ({ ...a })) : []
    };
  }

  /**
   * Copy without version/audit history (lightweight payload for list endpoints).
   * @param {Deliverable} d
   * @returns {object}
   */
  function publicCopy(d) {
    const p = copy(d);
    delete p.versions;
    delete p.audit;
    return p;
  }

  /**
   * Mirror the current top-level state onto versions[currentVersion - 1]
   * so the version array is always a consistent, complete history.
   * @param {Deliverable} d
   */
  function syncCurrentVersion(d) {
    if (!d.versions) d.versions = [];
    d.versions[d.currentVersion - 1] = {
      version: d.currentVersion,
      title: d.title,
      content: d.content,
      type: d.type,
      status: d.status,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt
    };
  }

  /**
   * Append an audit entry.
   * @param {Deliverable} d
   * @param {string} action
   * @param {string} actor
   * @param {object} [meta]
   */
  function auditEntry(d, action, actor, meta = {}) {
    d.audit.push({
      action,
      actor,
      at: Date.now(),
      ...meta
    });
  }

  /**
   * Create deliverable note (version 1, status pending).
   * @param {object} params
   * @param {string} params.agentId
   * @param {string} [params.runId]
   * @param {string} params.title
   * @param {string} params.content
   * @param {string} [params.type]
   * @param {string} [params.filePath]
   * @param {object} [params.metadata]
   * @param {string} [params.actor] - who created it (defaults to agentId or 'system')
   * @returns {Promise<Deliverable>}
   */
  async function note({ agentId, runId, title, content, type = 'document', filePath, metadata = {}, actor } = {}) {
    if (!isValidType(type)) {
      throw new Error(`invalid type "${type}". Must be one of ${[...VALID_TYPES].join(', ')}`);
    }
    if (!title || typeof title !== 'string') {
      throw new Error('title is required');
    }
    if (content === undefined || content === null) {
      throw new Error('content is required');
    }

    const createdAt = Date.now();
    const resolvedActor = actor || agentId || 'system';

    // Version snapshots carry pure state; actor/why live on the audit trail.
    const version = {
      version: 1,
      title,
      content,
      type,
      status: DELIVERABLE_STATUS.PENDING,
      createdAt,
      updatedAt: createdAt
    };

    const deliverable = {
      id: randomUUID(),
      agentId,
      runId,
      title,
      content,
      type,
      status: DELIVERABLE_STATUS.PENDING,
      createdAt,
      updatedAt: createdAt,
      filePath,
      metadata,
      currentVersion: 1,
      versions: [version],
      audit: [{ action: 'created', actor: resolvedActor, at: createdAt, version: 1, reason: 'Deliverable created' }]
    };

    library.deliverables.push(deliverable);
    await save();
    return copy(deliverable);
  }

  /**
   * Get deliverable by id, including full version history and audit trail.
   * @param {string} id
   * @returns {Promise<Deliverable|null>}
   */
  async function get(id) {
    const d = library.deliverables.find(x => x.id === id);
    return d ? copy(d) : null;
  }

  /**
   * List deliverables, optionally filtered.
   * @param {object} [filters] - { agentId, status, type, since, q }
   *  `q` matches case-insensitively against title and content.
   * @returns {object[]} lightweight copies without versions/audit history
   */
  function list(filters = {}) {
    let results = library.deliverables.map(copy);

    if (filters.agentId) results = results.filter(d => d.agentId === filters.agentId);
    if (filters.status) results = results.filter(d => d.status === filters.status);
    if (filters.type) results = results.filter(d => d.type === filters.type);
    if (filters.since !== undefined) {
      const since = Number(filters.since);
      if (!Number.isNaN(since)) results = results.filter(d => d.createdAt >= since);
    }
    if (filters.q) {
      const q = String(filters.q).toLowerCase();
      results = results.filter(d =>
        String(d.title || '').toLowerCase().includes(q) ||
        String(d.content || '').toLowerCase().includes(q)
      );
    }

    results.sort((a, b) => b.createdAt - a.createdAt);
    return results.map(publicCopy);
  }

  /**
   * Update deliverable status with audit trail.
   * @param {string} id
   * @param {string} status
   * @param {object} [opts] - { actor, reason }
   * @returns {Promise<Deliverable|null>}
   */
  async function updateStatus(id, status, { actor, reason } = {}) {
    if (!isValidStatus(status)) {
      throw new Error(`invalid status "${status}". Must be one of ${[...VALID_STATUSES].join(', ')}`);
    }
    const d = library.deliverables.find(x => x.id === id);
    if (!d) return null;

    d.status = status;
    d.updatedAt = Date.now();
    syncCurrentVersion(d);
    auditEntry(d, 'status_changed', actor || 'system', { reason, status });

    await save();
    return copy(d);
  }

  /**
   * Create a new version of a deliverable. The prior current version is
   * preserved as an immutable snapshot; the new version starts at `pending`
   * and requires re-approval.
   * @param {string} id
   * @param {object} [opts] - { actor (required), title?, content?, type?, reason? }
   * @returns {Promise<Deliverable|null>}
   */
  async function version(id, { actor, title, content, type, reason } = {}) {
    if (!actor) {
      throw new Error('actor is required');
    }
    const d = library.deliverables.find(x => x.id === id);
    if (!d) return null;

    const newType = type !== undefined ? type : d.type;
    if (!isValidType(newType)) {
      throw new Error(`invalid type "${newType}". Must be one of ${[...VALID_TYPES].join(', ')}`);
    }

    // Sync the current snapshot (immutable archive of this version number),
    // then install the new version at the next index, starting at pending
    // (re-approval required).
    syncCurrentVersion(d);

    d.currentVersion += 1;
    d.title = title !== undefined ? title : d.title;
    d.content = content !== undefined ? content : d.content;
    d.type = newType;
    d.status = DELIVERABLE_STATUS.PENDING;
    d.updatedAt = Date.now();
    d.versions[d.currentVersion - 1] = {
      version: d.currentVersion,
      title: d.title,
      content: d.content,
      type: d.type,
      status: d.status,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt
    };

    auditEntry(d, 'versioned', actor, { version: d.currentVersion, reason: reason || 'New version created' });

    await save();
    return copy(d);
  }

  /**
   * Approve a deliverable (status -> approved) with audit trail.
   * @param {string} id
   * @param {object} opts - { actor (required), reason? }
   * @returns {Promise<Deliverable|null>}
   */
  async function approve(id, { actor, reason } = {}) {
    if (!actor) {
      throw new Error('actor is required');
    }
    return setReviewStatus(id, DELIVERABLE_STATUS.APPROVED, 'approved', actor, reason);
  }

  /**
   * Reject a deliverable (status -> rejected) with audit trail.
   * @param {string} id
   * @param {object} opts - { actor (required), reason? }
   * @returns {Promise<Deliverable|null>}
   */
  async function reject(id, { actor, reason } = {}) {
    if (!actor) {
      throw new Error('actor is required');
    }
    return setReviewStatus(id, DELIVERABLE_STATUS.REJECTED, 'rejected', actor, reason);
  }

  async function setReviewStatus(id, status, action, actor, reason) {
    const d = library.deliverables.find(x => x.id === id);
    if (!d) return null;

    d.status = status;
    d.updatedAt = Date.now();
    syncCurrentVersion(d);
    auditEntry(d, action, actor, { version: d.currentVersion, reason, status });

    await save();
    return copy(d);
  }

  /**
   * Get the audit trail for a deliverable.
   * @param {string} id
   * @returns {Promise<{id: string, audit: Array} | null>}
   */
  async function audit(id) {
    const d = library.deliverables.find(x => x.id === id);
    if (!d) return null;
    return { id, audit: d.audit.map(a => ({ ...a })) };
  }

  return {
    load,
    save,
    note,
    get,
    list,
    updateStatus,
    version,
    approve,
    reject,
    audit,
    DELIVERABLE_STATUS,
    DELIVERABLE_TYPES
  };
}

export default { createDeliverableStore, DELIVERABLE_STATUS, DELIVERABLE_TYPES };
