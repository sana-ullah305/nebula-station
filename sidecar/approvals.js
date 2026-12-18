/**
 * @fileoverview Approvals Store — persistent queue of human consent decisions
 * @license MIT
 *
 * Every approval record represents a real consent decision (or pending
 * request for one) produced by the consent broker's 4-tier ladder
 * (sidecar/permissions.js). Records are persisted to WORKSPACES/approvals.json
 * and survive restarts; no simulated or fake approvals are ever stored.
 */

import { atomicRead, atomicWrite } from './persistence.js';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { UBUS_EVENTS } from './ubus.js';

/**
 * Approval lifecycle status
 * @readonly
 * @enum {string}
 */
export const APPROVAL_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected'
};

/**
 * Approval type
 * @readonly
 * @enum {string}
 */
export const APPROVAL_TYPE = {
  CONSENT: 'consent',       // tool consent request from the consent ladder
  DELIVERABLE: 'deliverable', // deliverable approval (mirrors deliverable store)
  GRANT: 'grant'            // standing capability grant decision
};

const VALID_STATUSES = new Set(Object.values(APPROVAL_STATUS));
const VALID_TYPES = new Set(Object.values(APPROVAL_TYPE));

/**
 * Approval record
 * @typedef {object} Approval
 * @property {string} id
 * @property {'consent'|'deliverable'|'grant'} type
 * @property {string} capability
 * @property {string} scope
 * @property {object} args - tool args that triggered the consent request
 * @property {string} agentId
 * @property {'pending'|'approved'|'rejected'} status
 * @property {string|null} actor - who decided (null while pending)
 * @property {string|null} reason
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {number|null} decidedAt
 */

/**
 * Create approvals store
 * @param {object} options
 * @param {string} options.workspacesRoot
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createApprovalsStore({ workspacesRoot, bus } = {}) {
  const path = join(workspacesRoot, 'approvals.json');
  const emit = bus?.emitValidated?.bind(bus) || (() => {});

  let store = { approvals: [] };

  async function load() {
    try {
      store = await atomicRead(path, { approvals: [] });
    } catch {
      store = { approvals: [] };
    }
  }

  async function save() {
    await atomicWrite(path, store);
  }

  /**
   * Deep copy so callers cannot mutate store state.
   * @param {Approval} a
   * @returns {Approval}
   */
  function copy(a) {
    return {
      id: a.id,
      type: a.type,
      capability: a.capability,
      scope: a.scope,
      args: { ...a.args },
      agentId: a.agentId,
      status: a.status,
      actor: a.actor,
      reason: a.reason,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      decidedAt: a.decidedAt
    };
  }

  /**
   * Create a pending approval record (real consent request awaiting decision).
   * @param {object} params
   * @param {'consent'|'deliverable'|'grant'} [params.type]
   * @param {string} params.capability
   * @param {string} params.scope
   * @param {object} [params.args]
   * @param {string} [params.agentId]
   * @returns {Promise<Approval>}
   */
  async function create({
    type = APPROVAL_TYPE.CONSENT,
    capability,
    scope,
    args = {},
    agentId
  } = {}) {
    if (!VALID_TYPES.has(type)) {
      throw new Error(`invalid type "${type}". Must be one of ${[...VALID_TYPES].join(', ')}`);
    }
    if (!capability || typeof capability !== 'string') {
      throw new Error('capability is required');
    }
    if (!scope || typeof scope !== 'string') {
      throw new Error('scope is required');
    }

    const now = Date.now();
    const id = randomUUID();
    const approval = {
      id,
      type,
      capability,
      scope,
      args: { ...args },
      agentId: agentId || 'system',
      status: APPROVAL_STATUS.PENDING,
      actor: null,
      reason: null,
      createdAt: now,
      updatedAt: now,
      decidedAt: null
    };

    store.approvals.push(approval);
    await save();

    const out = copy(approval);
    emit(UBUS_EVENTS['approval.pending'], { approval: out });
    return out;
  }

  /**
   * List approvals, optionally filtered.
   * @param {object} [filters] - { status, type, agentId }
   * @returns {Approval[]} lightweight copies, newest first
   */
  function list(filters = {}) {
    let results = store.approvals.map(copy);
    if (filters.status) results = results.filter((a) => a.status === filters.status);
    if (filters.type) results = results.filter((a) => a.type === filters.type);
    if (filters.agentId) results = results.filter((a) => a.agentId === filters.agentId);
    results.sort((a, b) => b.createdAt - a.createdAt);
    return results;
  }

  /**
   * Get a single approval by id.
   * @param {string} id
   * @returns {Approval|null}
   */
  function get(id) {
    const a = store.approvals.find((x) => x.id === id);
    return a ? copy(a) : null;
  }

  /**
   * Resolve a pending approval (approve or reject) with audit fields.
   * @param {string} id
   * @param {'approved'|'rejected'} status
   * @param {object} [opts] - { actor, reason }
   * @returns {Promise<Approval|null>}
   */
  async function resolve(id, status, { actor, reason } = {}) {
    if (!VALID_STATUSES.has(status)) {
      throw new Error(`invalid status "${status}". Must be one of ${[...VALID_STATUSES].join(', ')}`);
    }
    const a = store.approvals.find((x) => x.id === id);
    if (!a) return null;
    if (a.status !== APPROVAL_STATUS.PENDING) return copy(a); // already decided

    const decidedAt = Date.now();
    a.status = status;
    a.actor = actor || 'system';
    a.reason = reason || null;
    a.decidedAt = decidedAt;
    a.updatedAt = decidedAt;

    await save();

    const out = copy(a);
    emit(
      status === APPROVAL_STATUS.APPROVED ? UBUS_EVENTS['approval.approved'] : UBUS_EVENTS['approval.rejected'],
      { approval: out }
    );
    return out;
  }

  /**
   * Approve a pending approval.
   * @param {string} id
   * @param {object} [opts] - { actor, reason }
   * @returns {Promise<Approval|null>}
   */
  async function approve(id, opts = {}) {
    return resolve(id, APPROVAL_STATUS.APPROVED, opts);
  }

  /**
   * Reject a pending approval.
   * @param {string} id
   * @param {object} [opts] - { actor, reason }
   * @returns {Promise<Approval|null>}
   */
  async function reject(id, opts = {}) {
    return resolve(id, APPROVAL_STATUS.REJECTED, opts);
  }

  return { load, save, create, list, get, approve, reject, resolve, APPROVAL_STATUS, APPROVAL_TYPE };
}

export default { createApprovalsStore, APPROVAL_STATUS, APPROVAL_TYPE };
