/**
 * @fileoverview Night Shift — Pure planner + driver, leash, E-STOP
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from './ubus.js';
import { atomicRead, atomicWrite } from './persistence.js';
import { join } from 'path';

/**
 * Night shift state
 * @typedef {object} NightShiftState
 * @property {boolean} enabled
 * @property {string} leash - 'beats-per-day'|'unlimited'
 * @property {number} beatsPerDay
 * @property {number} beatsUsed
 * @property {number} cooldownMs
 * @property {number} lastRun
 * @property {boolean} estop
 * @property {string[]} allowedAgents
 */

/**
 * Create night shift manager
 * @param {object} options
 * @param {string} options.workspacesRoot
 * @param {Function} options.getAgentRoster - () => Agent[]
 * @param {Function} options.dispatchRun - (agentId, task) => Promise<void>
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createNightShift(options) {
  const { workspacesRoot, getAgentRoster, dispatchRun, bus } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const statePath = join(workspacesRoot, 'nightshift.state.json');
  
  let state = {
    enabled: false,
    leash: 'beats-per-day',
    beatsPerDay: 10,
    beatsUsed: 0,
    cooldownMs: 300000, // 5 min
    lastRun: 0,
    estop: false,
    allowedAgents: []
  };
  
  let timer = null;
  
  /**
   * Load state
   */
  async function load() {
    try {
      const data = await atomicRead(statePath, state);
      state = { ...state, ...data };
    } catch {
      // Use defaults
    }
  }
  
  /**
   * Save state
   */
  async function save() {
    await atomicWrite(statePath, state);
  }
  
  /**
   * Pure planner - decide what to run
   * @returns {Promise<Array<{agentId, task, priority}>>}
   */
  async function plan() {
    if (!state.enabled || state.estop) return [];
    if (state.leash === 'beats-per-day' && state.beatsUsed >= state.beatsPerDay) return [];
    if (Date.now() - state.lastRun < state.cooldownMs) return [];
    
    const agents = getAgentRoster().filter(a => 
      state.allowedAgents.includes(a.id) && a.role === 'nightwatch'
    );
    
    // Pure planning logic - would evaluate tasks, priorities, etc.
    const plan = [];
    for (const agent of agents) {
      // Check agent's night shift tasks
      if (agent.nightShiftTasks) {
        for (const task of agent.nightShiftTasks) {
          plan.push({ agentId: agent.id, task, priority: task.priority || 1 });
        }
      }
    }
    
    // Sort by priority
    plan.sort((a, b) => b.priority - a.priority);
    
    emit(UBUS_EVENTS['nightshift.plan'], { plan, beatsUsed: state.beatsUsed, beatsPerDay: state.beatsPerDay });
    return plan;
  }
  
  /**
   * Execute plan
   * @param {Array<{agentId, task, priority}>} plan
   */
  async function execute(plan) {
    for (const item of plan) {
      if (state.estop) break;
      if (state.leash === 'beats-per-day' && state.beatsUsed >= state.beatsPerDay) break;
      
      emit(UBUS_EVENTS['nightshift.execute'], { agentId: item.agentId, task: item.task });
      
      try {
        await dispatchRun(item.agentId, item.task);
        state.beatsUsed++;
        state.lastRun = Date.now();
        await save();
      } catch (e) {
        emit(UBUS_EVENTS['system.error'], { source: 'nightshift', agentId: item.agentId, error: e.message });
      }
    }
  }
  
  /**
   * Tick - plan and execute
   */
  async function tick() {
    const plan = await plan();
    if (plan.length > 0) {
      await execute(plan);
    }
  }
  
  /**
   * Start night shift (runs every 5 min)
   */
  function start() {
    if (timer) return;
    timer = setInterval(tick, 300000); // 5 min
    console.log('[NightShift] Started');
  }
  
  /**
   * Stop night shift
   */
  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
      console.log('[NightShift] Stopped');
    }
  }
  
  /**
   * E-STOP - durable halt
   */
  async function estop() {
    state.estop = true;
    await save();
    stop();
    emit(UBUS_EVENTS['system.error'], { source: 'nightshift', event: 'ESTOP', message: 'Night Shift E-STOP activated' });
  }
  
  /**
   * Reset E-STOP
   */
  async function resetEstop() {
    state.estop = false;
    state.beatsUsed = 0;
    await save();
    start();
  }
  
  /**
   * Configure night shift
   * @param {Partial<NightShiftState>} config
   */
  async function configure(config) {
    state = { ...state, ...config };
    await save();
  }
  
  /**
   * Get status
   */
  function getStatus() {
    return { ...state };
  }
  
  return { load, save, plan, execute, tick, start, stop, estop, resetEstop, configure, getStatus };
}

export default { createNightShift };
