/**
 * @fileoverview Workspace Lease — Per-agent FS jail, 45s wait mutex
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from './ubus.js';
import { promises as fs } from 'fs';
import { join, resolve, relative } from 'path';
import { randomBytes } from 'crypto';

/**
 * Workspace lease state
 * @typedef {object} LeaseState
 * @property {string} agentId
 * @property {number} acquiredAt
 * @property {number} expiresAt
 * @property {string} mutexId
 */

/**
 * Create workspace lease manager
 * @param {object} options
 * @param {string} options.workspacesRoot - Root directory for all workspaces
 * @param {number} [options.waitTimeout=45000] - Max wait time for lease (ms)
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createWorkspaceLease(options) {
  const { workspacesRoot, waitTimeout = 45000, bus } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  
  const leases = new Map(); // agentId -> LeaseState
  const waitQueues = new Map(); // agentId -> Array<{ resolve, reject, timestamp }>
  
  /**
   * Acquire lease for agent (blocks until available or timeout)
   * @param {string} agentId
   * @param {boolean} [mutating=true] - Whether this is a mutating operation
   * @returns {Promise<{ workspacePath: string, release: Function }>}
   */
  async function acquire(agentId, mutating = true) {
    // Chat-only runs never acquire lease
    if (!mutating) {
      const workspacePath = getWorkspacePath(agentId);
      await ensureWorkspace(agentId);
      return { workspacePath, release: () => {} };
    }
    
    const existing = leases.get(agentId);
    const now = Date.now();
    
    // Check if we already hold a valid lease
    if (existing && existing.expiresAt > now) {
      existing.expiresAt = now + waitTimeout; // Extend
      return { workspacePath: getWorkspacePath(agentId), release: () => release(agentId) };
    }
    
    // Check if lease is expired and we can take it
    if (existing && existing.expiresAt <= now) {
      // Force release expired lease
      leases.delete(agentId);
      emit(UBUS_EVENTS['workspace.lease.released'], { agentId, reason: 'expired' });
    }
    
    // Try to acquire immediately
    if (!leases.has(agentId)) {
      return grantLease(agentId);
    }
    
    // Wait in queue
    return new Promise((resolve, reject) => {
      const queue = waitQueues.get(agentId) || [];
      waitQueues.set(agentId, queue);
      
      const timeout = setTimeout(() => {
        const idx = queue.findIndex(w => w.resolve === resolve);
        if (idx >= 0) queue.splice(idx, 1);
        reject(new Error(`Lease wait timeout for agent ${agentId}`));
      }, waitTimeout);
      
      queue.push({
        resolve: (result) => {
          clearTimeout(timeout);
          resolve(result);
        },
        reject: (err) => {
          clearTimeout(timeout);
          reject(err);
        },
        timestamp: now
      });
      
      emit(UBUS_EVENTS['workspace.lease.waiting'], { agentId, queueLength: queue.length });
    });
  }
  
  /**
   * Grant lease to agent
   * @param {string} agentId
   * @returns {Promise<{ workspacePath: string, release: Function }>}
   */
  async function grantLease(agentId) {
    const mutexId = randomBytes(8).toString('hex');
    const now = Date.now();
    
    const lease = {
      agentId,
      acquiredAt: now,
      expiresAt: now + waitTimeout,
      mutexId
    };
    
    leases.set(agentId, lease);
    await ensureWorkspace(agentId);
    
    emit(UBUS_EVENTS['workspace.lease.acquired'], { agentId, mutexId, workspacePath: getWorkspacePath(agentId) });
    
    return { 
      workspacePath: getWorkspacePath(agentId), 
      release: () => release(agentId) 
    };
  }
  
  /**
   * Release lease
   * @param {string} agentId
   */
  function release(agentId) {
    const lease = leases.get(agentId);
    if (lease) {
      leases.delete(agentId);
      emit(UBUS_EVENTS['workspace.lease.released'], { agentId, mutexId: lease.mutexId });
      
      // Grant to next waiter
      const queue = waitQueues.get(agentId);
      if (queue && queue.length > 0) {
        const next = queue.shift();
        grantLease(agentId).then(next.resolve).catch(next.reject);
      }
    }
  }
  
  /**
   * Get workspace path for agent
   * @param {string} agentId
   * @returns {string}
   */
  function getWorkspacePath(agentId) {
    return resolve(join(workspacesRoot, agentId));
  }
  
  /**
   * Ensure workspace directory exists
   * @param {string} agentId
   */
  async function ensureWorkspace(agentId) {
    const workspacePath = getWorkspacePath(agentId);
    await fs.mkdir(workspacePath, { recursive: true });
    await fs.mkdir(join(workspacePath, '.checkpoints'), { recursive: true });
    await fs.mkdir(join(workspacePath, '.parked'), { recursive: true });
  }
  
  /**
   * Validate path is within workspace jail
   * @param {string} agentId
   * @param {string} requestedPath
   * @returns {string} - Resolved safe path
   * @throws {Error} if path escapes jail
   */
  function jailPath(agentId, requestedPath) {
    const workspacePath = getWorkspacePath(agentId);
    const resolved = resolve(requestedPath);
    const relativePath = relative(workspacePath, resolved);
    
    if (relativePath.startsWith('..') || relativePath.startsWith('/')) {
      throw new Error(`Path escapes workspace jail: ${requestedPath}`);
    }
    
    return resolved;
  }
  
  /**
   * Get lease status
   * @param {string} agentId
   * @returns {LeaseState|null}
   */
  function getLease(agentId) {
    return leases.get(agentId) || null;
  }
  
  /**
   * Extend lease (called periodically during long operations)
   * @param {string} agentId
   * @param {number} [extension=waitTimeout]
   */
  function extend(agentId, extension = waitTimeout) {
    const lease = leases.get(agentId);
    if (lease) {
      lease.expiresAt = Date.now() + extension;
    }
  }
  
  return { acquire, release, getWorkspacePath, jailPath, getLease, extend, ensureWorkspace };
}

export default { createWorkspaceLease };
