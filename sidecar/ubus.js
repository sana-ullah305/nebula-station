/**
 * @fileoverview U.bus — Central Event Bus for NEBULA STATION
 * @license MIT
 */

import { EventEmitter } from 'events';

/**
 * Validated U.bus event types
 * @readonly
 * @enum {string}
 */
export const UBUS_EVENTS = {
  // Agent lifecycle
  'agent.run.start': 'agent.run.start',
  'agent.created': 'agent.created',
  'agent.updated': 'agent.updated',
  'agent.deleted': 'agent.deleted',
  'agent.reasoning': 'agent.reasoning',
  'agent.token.delta': 'agent.token.delta',
  'agent.token.usage': 'agent.token.usage',
  'agent.tool_call': 'agent.tool_call',
  'agent.tool_result': 'agent.tool_result',
  'agent.run.end': 'agent.run.end',
  'agent.compact': 'agent.compact',
  'agent.waiting': 'agent.waiting',
  'agent.cost': 'agent.cost',
  
  // Cost events
  'cost.estimate': 'cost.estimate',
  
  // Provider events
  'provider.fallback': 'provider.fallback',
  'provider.retry': 'provider.retry',
  
  // Iteration events
  'iteration.refunded': 'iteration.refunded',
  
  // Workspace events
  'workspace.lease.acquired': 'workspace.lease.acquired',
  'workspace.lease.released': 'workspace.lease.released',
  'workspace.lease.waiting': 'workspace.lease.waiting',
  
  // Permission events
  'permission.ask': 'permission.ask',
  'permission.grant': 'permission.grant',
  'permission.deny': 'permission.deny',
  'permission.revoke': 'permission.revoke',

  // Approval events (consent queue)
  'approval.pending': 'approval.pending',
  'approval.approved': 'approval.approved',
  'approval.rejected': 'approval.rejected',

  // Grant events (standing consent grants)
  'grant.updated': 'grant.updated',
  
  // Concurrency events
  'concurrency.acquired': 'concurrency.acquired',
  'concurrency.released': 'concurrency.released',
  'concurrency.waiting': 'concurrency.waiting',
  
  // Multi-agent events
  'team.dispatch': 'team.dispatch',
  'team.spawn': 'team.spawn',
  'team.summon': 'team.summon',
  'team.steer': 'team.steer',
  'team.interrupt': 'team.interrupt',
  'team.resume': 'team.resume',
  'team.subagents': 'team.subagents',
  'crew.tool_step': 'crew.tool_step',
  'session.peek': 'session.peek',
  
  // Workflow events
  'workflow.start': 'workflow.start',
  'workflow.step': 'workflow.step',
  'workflow.end': 'workflow.end',
  'workflow.approval_required': 'workflow.approval_required',

  // Cron/Nightshift
  'cron.tick': 'cron.tick',
  'cron.job.start': 'cron.job.start',
  'cron.job.end': 'cron.job.end',
  'nightshift.plan': 'nightshift.plan',
  'nightshift.execute': 'nightshift.execute',
  
  // Channel events
  'channel.message.in': 'channel.message.in',
  'channel.message.out': 'channel.message.out',

  // Conversation events (T039)
  'conversation.created': 'conversation.created',
  'message.sent': 'message.sent',
  'delegation.started': 'delegation.started',

  // MCP events
  'mcp.connect': 'mcp.connect',
  'mcp.disconnect': 'mcp.disconnect',
  'mcp.tool_call': 'mcp.tool_call',
  
  // System events
  'system.error': 'system.error',
  'system.shutdown': 'system.shutdown',

  // Notification events
  'notification.created': 'notification.created',
  'notification.dismissed': 'notification.dismissed'
};

/**
 * Event schema validators
 * @type {Map<string, (payload: any) => boolean>}
 */
const validators = new Map();

/**
 * Register a validator for an event type
 * @param {string} eventType
 * @param {(payload: any) => boolean} validator
 */
export function registerValidator(eventType, validator) {
  validators.set(eventType, validator);
}

/**
 * Validate an event payload
 * @param {string} eventType
 * @param {any} payload
 * @returns {boolean}
 */
export function validateEvent(eventType, payload) {
  const validator = validators.get(eventType);
  if (!validator) return true; // No validator = allow
  try {
    return validator(payload);
  } catch {
    return false;
  }
}

/**
 * Create a validated event object
 * @param {string} type
 * @param {any} payload
 * @param {object} [meta]
 * @returns {object}
 */
export function createEvent(type, payload, meta = {}) {
  const event = {
    type,
    payload,
    meta: {
      timestamp: Date.now(),
      ...meta
    }
  };
  
  if (!validateEvent(type, payload)) {
    throw new Error(`Invalid event payload for ${type}`);
  }
  
  return event;
}

/**
 * U.bus class - extends EventEmitter with validation
 */
export class UBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(1000);
    this.history = [];
    this.maxHistory = 10000;
  }
  
  /**
   * Emit a validated event
   * @param {string} type
   * @param {any} payload
   * @param {object} [meta]
   * @returns {boolean}
   */
  emitValidated(type, payload, meta) {
    const event = createEvent(type, payload, meta);
    this.history.push(event);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }
    const emitted = super.emit(type, event);
    // Also emit a generic 'event' so SSE consumers (and any catch-all
    // subscribers) receive every bus event in real time.
    super.emit('event', event);
    return emitted;
  }
  
  /**
   * Get recent event history
   * @param {number} [limit=100]
   * @returns {Array}
   */
  getHistory(limit = 100) {
    return this.history.slice(-limit);
  }
  
  /**
   * Get events by type
   * @param {string} type
   * @param {number} [limit=100]
   * @returns {Array}
   */
  getEventsByType(type, limit = 100) {
    return this.history
      .filter(e => e.type === type)
      .slice(-limit);
  }
  
  /**
   * Create SSE-compatible NDJSON stream
   * @param {NodeJS.ReadableStream} [stream]
   * @returns {AsyncGenerator<string>}
   */
  async *toSSE(stream) {
    for await (const event of this) {
      yield `data: ${JSON.stringify(event)}\n\n`;
    }
  }
  
  /**
   * Async iterator for SSE streaming
   * @returns {AsyncGenerator<object>}
   */
  async *[Symbol.asyncIterator]() {
    const queue = [];
    let resolve = null;
    let closed = false;
    
    const listener = (event) => {
      queue.push(event);
      if (resolve) {
        resolve();
        resolve = null;
      }
    };
    
    this.on('event', listener);
    
    try {
      while (!closed) {
        if (queue.length > 0) {
          yield queue.shift();
        } else {
          await new Promise(r => { resolve = r; });
        }
      }
    } finally {
      this.off('event', listener);
    }
  }
  
  /**
   * Close the bus
   */
  close() {
    this.emitValidated(UBUS_EVENTS['system.shutdown'], { reason: 'bus_closed' });
    this.removeAllListeners();
  }
}

/**
 * Create a new U.bus instance
 * @returns {UBus}
 */
export function createUBus() {
  return new UBus();
}

// Default export
export default { UBus, createUBus, UBUS_EVENTS, createEvent, validateEvent, registerValidator };
