/**
 * @fileoverview Security Boundaries — Jails, hardline, E-STOP, taint tracking
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from './ubus.js';
import { isHardlinePath } from './workspace-safety.js';

/**
 * Taint levels
 * @readonly
 * @enum {number}
 */
export const TAINT = {
  CLEAN: 0,
  USER_INPUT: 1,
  TOOL_OUTPUT: 2,
  EXTERNAL: 3,
  SECRET: 4
};

/**
 * Taint tracker
 * @param {object} options
 * @returns {object}
 */
export function createTaintTracker() {
  const taints = new Map(); // objectId -> taint level
  
  function mark(objectId, level) {
    taints.set(objectId, Math.max(taints.get(objectId) || 0, level));
  }
  
  function get(objectId) {
    return taints.get(objectId) || TAINT.CLEAN;
  }
  
  function check(objectId, maxAllowed = TAINT.TOOL_OUTPUT) {
    return get(objectId) <= maxAllowed;
  }
  
  function clear(objectId) {
    taints.delete(objectId);
  }
  
  return { mark, get, check, clear, TAINT };
}

/**
 * Halt system - E-STOP
 * @param {object} options
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createHaltSystem(options = {}) {
  const { bus } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  
  let halted = false;
  let haltReason = '';
  
  function halt(reason = 'Manual E-STOP') {
    halted = true;
    haltReason = reason;
    emit(UBUS_EVENTS['system.error'], { source: 'halt', event: 'ESTOP', reason });
    console.error('[HALT] E-STOP ACTIVATED:', reason);
  }
  
  function isHalted() {
    return halted;
  }
  
  function getReason() {
    return haltReason;
  }
  
  function reset() {
    halted = false;
    haltReason = '';
  }
  
  // Global error handler
  process.on('uncaughtException', (err) => {
    halt(`Uncaught exception: ${err.message}`);
  });
  
  process.on('unhandledRejection', (reason) => {
    halt(`Unhandled rejection: ${reason}`);
  });
  
  return { halt, isHalted, getReason, reset };
}

/**
 * Request scrubber - remove secrets from outbound requests
 * @param {object} options
 * @returns {Function}
 */
export function createRequestScrubber(options = {}) {
  const secretPatterns = options.secretPatterns || [
    /sk-[a-zA-Z0-9]{48}/g, // OpenAI
    /sk-ant-[a-zA-Z0-9_-]{95}/g, // Anthropic
    /Bearer\s+[a-zA-Z0-9_-]+/g, // Bearer tokens
    /api[_-]?key["\s:=]+[a-zA-Z0-9_-]+/gi,
    /password["\s:=]+[^\s"]+/gi,
    /secret["\s:=]+[^\s"]+/gi
  ];
  
  return function scrubRequest(request) {
    const str = JSON.stringify(request);
    let scrubbed = str;
    
    for (const pattern of secretPatterns) {
      scrubbed = scrubbed.replace(pattern, '[REDACTED]');
    }
    
    try {
      return JSON.parse(scrubbed);
    } catch {
      return request;
    }
  };
}

/**
 * Result scrubber - remove secrets from tool results before returning to model
 * @param {object} options
 * @returns {Function}
 */
export function createResultScrubber(options = {}) {
  const secretPatterns = options.secretPatterns || [
    /sk-[a-zA-Z0-9]{48}/g,
    /sk-ant-[a-zA-Z0-9_-]{95}/g,
    /[a-zA-Z0-9_-]{20,}/g // Long tokens
  ];
  
  return function scrubResult(result) {
    if (typeof result === 'string') {
      let scrubbed = result;
      for (const pattern of secretPatterns) {
        scrubbed = scrubbed.replace(pattern, '[REDACTED]');
      }
      return scrubbed;
    }
    
    if (typeof result === 'object' && result !== null) {
      const str = JSON.stringify(result);
      let scrubbed = str;
      for (const pattern of secretPatterns) {
        scrubbed = scrubbed.replace(pattern, '[REDACTED]');
      }
      try {
        return JSON.parse(scrubbed);
      } catch {
        return result;
      }
    }
    
    return result;
  };
}

/**
 * Validate path is within jail
 * @param {string} jailRoot
 * @param {string} requestedPath
 * @returns {string} Resolved safe path
 * @throws {Error} if path escapes jail
 */
export function validateJailPath(jailRoot, requestedPath) {
  const { resolve, relative } = require('path');
  const resolved = resolve(requestedPath);
  const relativePath = relative(jailRoot, resolved);
  
  if (relativePath.startsWith('..') || relativePath.startsWith('/')) {
    throw new Error(`Path escapes jail: ${requestedPath}`);
  }
  
  // Check hardline paths
  if (isHardlinePath(resolved)) {
    throw new Error(`Hardline path access denied: ${resolved}`);
  }
  
  return resolved;
}

export default { 
  createTaintTracker, 
  createHaltSystem, 
  createRequestScrubber, 
  createResultScrubber, 
  validateJailPath,
  TAINT 
};
