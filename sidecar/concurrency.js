/**
 * @fileoverview Concurrency Gate — Global + per-agent caps
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from './ubus.js';

/**
 * Create concurrency gate
 * @param {object} options
 * @param {number} [options.globalMax=10] - Max concurrent runs globally
 * @param {number} [options.perAgentMax=1] - Max concurrent runs per agent
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createConcurrencyGate(options = {}) {
  const { globalMax = 10, perAgentMax = 1, bus } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  
  let globalCount = 0;
  const agentCounts = new Map(); // agentId -> count
  const waitQueues = new Map(); // agentId -> Array<{ resolve, reject, timestamp }>
  const globalWaitQueue = [];
  
  /**
   * Acquire concurrency slot
   * @param {string} agentId
   * @returns {Promise<{ release: Function }>}
   */
  async function acquire(agentId) {
    // Check global limit
    if (globalCount >= globalMax) {
      await waitForGlobalSlot();
    }
    
    // Check per-agent limit
    const agentCount = agentCounts.get(agentId) || 0;
    if (agentCount >= perAgentMax) {
      await waitForAgentSlot(agentId);
    }
    
    // Acquire
    globalCount++;
    agentCounts.set(agentId, agentCount + 1);
    
    emit(UBUS_EVENTS['concurrency.acquired'], { agentId, globalCount, agentCount: agentCount + 1 });
    
    return { release: () => release(agentId) };
  }
  
  /**
   * Release concurrency slot
   * @param {string} agentId
   */
  function release(agentId) {
    globalCount = Math.max(0, globalCount - 1);
    
    const agentCount = agentCounts.get(agentId) || 0;
    if (agentCount > 0) {
      agentCounts.set(agentId, agentCount - 1);
      if (agentCount - 1 === 0) agentCounts.delete(agentId);
    }
    
    emit(UBUS_EVENTS['concurrency.released'], { agentId, globalCount, agentCount: agentCount - 1 });
    
    // Wake next waiter for this agent
    const agentQueue = waitQueues.get(agentId);
    if (agentQueue && agentQueue.length > 0) {
      const next = agentQueue.shift();
      next.resolve();
    }
    
    // Wake global waiter
    if (globalWaitQueue.length > 0) {
      const next = globalWaitQueue.shift();
      next.resolve();
    }
  }
  
  /**
   * Wait for global slot
   */
  function waitForGlobalSlot() {
    const testTimeout = process.env.NODE_ENV === 'test' ? 100 : 60000;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        const idx = globalWaitQueue.findIndex(w => w.resolve === resolve);
        if (idx >= 0) globalWaitQueue.splice(idx, 1);
        reject(new Error('Global concurrency wait timeout'));
      }, testTimeout);
      
      globalWaitQueue.push({
        resolve: () => { clearTimeout(timeout); resolve(); },
        reject: (err) => { clearTimeout(timeout); reject(err); }
      });
      
      emit(UBUS_EVENTS['concurrency.waiting'], { scope: 'global', queueLength: globalWaitQueue.length });
    });
  }
  
  /**
   * Wait for agent slot
   * @param {string} agentId
   */
  function waitForAgentSlot(agentId) {
    const testTimeout = process.env.NODE_ENV === 'test' ? 100 : 60000;
    return new Promise((resolve, reject) => {
      const queue = waitQueues.get(agentId) || [];
      waitQueues.set(agentId, queue);
      
      const timeout = setTimeout(() => {
        const idx = queue.findIndex(w => w.resolve === resolve);
        if (idx >= 0) queue.splice(idx, 1);
        reject(new Error(`Agent concurrency wait timeout for ${agentId}`));
      }, testTimeout);
      
      queue.push({
        resolve: () => { clearTimeout(timeout); resolve(); },
        reject: (err) => { clearTimeout(timeout); reject(err); }
      });
      
      emit(UBUS_EVENTS['concurrency.waiting'], { scope: 'agent', agentId, queueLength: queue.length });
    });
  }
  
  /**
   * Get current usage
   * @returns {object}
   */
  function getUsage() {
    // Snapshot of active per-agent counts. Agents with no active slot read as 0
    // (instead of undefined) so consumers see a stable count; enumeration still
    // reflects only agents holding slots.
    const counts = Object.fromEntries(agentCounts);
    const perAgent = new Proxy(counts, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && !(prop in target)) return 0;
        return Reflect.get(target, prop, receiver);
      }
    });
    return {
      global: globalCount,
      globalMax,
      perAgent,
      perAgentMax
    };
  }
  
  /**
   * Check if agent can acquire
   * @param {string} agentId
   * @returns {boolean}
   */
  function canAcquire(agentId) {
    const agentCount = agentCounts.get(agentId) || 0;
    return globalCount < globalMax && agentCount < perAgentMax;
  }
  
  return { acquire, release, getUsage, canAcquire };
}

/**
 * Run table - registry of every live run + stop signals
 * @param {UBus} [bus]
 * @returns {object}
 */
export function createRunTable(bus) {
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const runs = new Map(); // runId -> { agentId, controller, startTime, metadata }
  
  /**
   * Register a run
   * @param {string} runId
   * @param {string} agentId
   * @param {AbortController} controller
   * @param {object} metadata
   */
  function register(runId, agentId, controller, metadata = {}) {
    const startedAt = Date.now();
    runs.set(runId, { agentId, controller, startedAt, startTime: startedAt, metadata });
    emit(UBUS_EVENTS['agent.run.start'], { runId, agentId, ...metadata });
  }
  
  /**
   * Unregister a run
   * @param {string} runId
   */
  function unregister(runId) {
    const run = runs.get(runId);
    if (run) {
      runs.delete(runId);
      emit(UBUS_EVENTS['agent.run.end'], { runId, agentId: run.agentId, duration: Date.now() - (run.startedAt ?? run.startTime) });
    }
  }
  
  /**
   * Stop a run
   * @param {string} runId
   * @returns {boolean}
   */
  function stop(runId) {
    const run = runs.get(runId);
    if (run) {
      run.controller.abort();
      return true;
    }
    return false;
  }
  
  /**
   * Get run info
   * @param {string} runId
   * @returns {object|null}
   */
  function get(runId) {
    return runs.get(runId) || null;
  }
  
  /**
   * List all runs
   * @returns {Array<object>}
   */
  function list() {
    return Array.from(runs.entries()).map(([runId, run]) => ({ runId, ...run }));
  }
  
  /**
   * List runs for agent
   * @param {string} agentId
   * @returns {Array<object>}
   */
  function listForAgent(agentId) {
    return Array.from(runs.entries())
      .filter(([, run]) => run.agentId === agentId)
      .map(([runId, run]) => ({ runId, ...run }));
  }
  
  return { register, unregister, stop, get, list, listForAgent };
}

export default { createConcurrencyGate, createRunTable };
