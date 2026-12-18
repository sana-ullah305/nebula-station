/**
 * @fileoverview Cost Tracking — Real USD reconciliation, per-run pool, caps
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from './ubus.js';
import { atomicRead, atomicWrite } from './persistence.js';
import { join } from 'path';

/**
 * Model pricing (per 1M tokens)
 * @type {object<string, {input: number, output: number, cacheRead: number, cacheWrite: number}>}
 */
export const MODEL_PRICING = {
  'gpt-4o': { input: 5.00, output: 15.00, cacheRead: 2.50, cacheWrite: 12.50 },
  'gpt-4o-mini': { input: 0.15, output: 0.60, cacheRead: 0.075, cacheWrite: 0.30 },
  'claude-3-5-sonnet-20241022': { input: 3.00, output: 15.00, cacheRead: 0.30, cacheWrite: 3.75 },
  'claude-3-5-haiku-20241022': { input: 0.80, output: 4.00, cacheRead: 0.08, cacheWrite: 1.00 },
  'claude-3-opus-20240229': { input: 15.00, output: 75.00, cacheRead: 1.50, cacheWrite: 18.75 },
  'gemini-1.5-pro': { input: 3.50, output: 10.50, cacheRead: 0.875, cacheWrite: 2.625 },
  'gemini-1.5-flash': { input: 0.075, output: 0.30, cacheRead: 0.01875, cacheWrite: 0.075 },
  // OpenRouter models use their own pricing
};

/**
 * Create cost tracker
 * @param {object} options
 * @param {string} options.workspacesRoot
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createCostTracker(options) {
  const { workspacesRoot, bus } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const ledgerPath = join(workspacesRoot, 'spend.ledger.json');
  const budgetsPath = join(workspacesRoot, 'budgets.json');
  
  let ledger = [];
  let budgets = {
    globalDaily: 50.00,
    globalMonthly: 500.00,
    perRun: 10.00,
    perAgentDaily: 20.00
  };
  
  /**
   * Load data
   */
  async function load() {
    try {
      const [ledgerData, budgetsData] = await Promise.all([
        atomicRead(ledgerPath, { entries: [] }),
        atomicRead(budgetsPath, budgets)
      ]);
      ledger = ledgerData.entries || [];
      budgets = { ...budgets, ...budgetsData };
    } catch {
      // Use defaults
    }
  }
  
  /**
   * Save data
   */
  async function save() {
    await Promise.all([
      atomicWrite(ledgerPath, { entries: ledger }),
      atomicWrite(budgetsPath, budgets)
    ]);
  }
  
  /**
   * Calculate cost from usage
   * @param {object} usage - { prompt_tokens, completion_tokens, cache_read_tokens?, cache_write_tokens?, total_tokens }
   * @param {string} model
   * @returns {number} Cost in USD
   */
  function calculate(usage, model) {
    const pricing = MODEL_PRICING[model] || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const input = (usage.prompt_tokens || 0) / 1_000_000;
    const output = (usage.completion_tokens || 0) / 1_000_000;
    const cacheRead = (usage.cache_read_tokens || 0) / 1_000_000;
    const cacheWrite = (usage.cache_write_tokens || 0) / 1_000_000;
    
    return input * pricing.input + output * pricing.output + 
           cacheRead * pricing.cacheRead + cacheWrite * pricing.cacheWrite;
  }
  
  /**
   * Record spend
   * @param {object} entry
   */
  async function record(entry) {
    const record = {
      id: `spend-${Date.now()}`,
      timestamp: Date.now(),
      ...entry,
      cost: calculate(entry.usage, entry.model)
    };
    
    ledger.push(record);
    await save();
    
    emit(UBUS_EVENTS['agent.cost'], record);
    return record;
  }
  
  /**
   * Check budget
   * @param {string} agentId
   * @param {number} estimatedCost
   * @returns {{ allowed: boolean, reason?: string }}
   */
  function checkBudget(agentId, estimatedCost) {
    const now = Date.now();
    const dayStart = new Date(now).setHours(0, 0, 0, 0);
    const monthStart = new Date(now).setDate(1).setHours(0, 0, 0, 0);
    
    const dailyGlobal = ledger.filter(e => e.timestamp >= dayStart).reduce((s, e) => s + e.cost, 0);
    const monthlyGlobal = ledger.filter(e => e.timestamp >= monthStart).reduce((s, e) => s + e.cost, 0);
    const dailyAgent = ledger.filter(e => e.timestamp >= dayStart && e.agentId === agentId).reduce((s, e) => s + e.cost, 0);
    
    if (dailyGlobal + estimatedCost > budgets.globalDaily) {
      return { allowed: false, reason: 'Global daily budget exceeded' };
    }
    if (monthlyGlobal + estimatedCost > budgets.globalMonthly) {
      return { allowed: false, reason: 'Global monthly budget exceeded' };
    }
    if (dailyAgent + estimatedCost > budgets.perAgentDaily) {
      return { allowed: false, reason: 'Agent daily budget exceeded' };
    }
    if (estimatedCost > budgets.perRun) {
      return { allowed: false, reason: 'Per-run budget exceeded' };
    }
    
    return { allowed: true };
  }
  
  /**
   * Get spend summary
   * @returns {object}
   */
  function getSummary() {
    const now = Date.now();
    const dayStart = new Date(now).setHours(0, 0, 0, 0);
    const monthStart = new Date(now).setDate(1).setHours(0, 0, 0, 0);
    
    return {
      today: ledger.filter(e => e.timestamp >= dayStart).reduce((s, e) => s + e.cost, 0),
      thisMonth: ledger.filter(e => e.timestamp >= monthStart).reduce((s, e) => s + e.cost, 0),
      total: ledger.reduce((s, e) => s + e.cost, 0),
      byAgent: Object.fromEntries(
        [...new Set(ledger.map(e => e.agentId))].map(aid => [
          aid,
          ledger.filter(e => e.agentId === aid).reduce((s, e) => s + e.cost, 0)
        ])
      ),
      byModel: Object.fromEntries(
        [...new Set(ledger.map(e => e.model))].map(m => [
          m,
          ledger.filter(e => e.model === m).reduce((s, e) => s + e.cost, 0)
        ])
      ),
      budgets
    };
  }
  
  /**
   * Update budgets
   * @param {Partial<typeof budgets>} newBudgets
   */
  async function updateBudgets(newBudgets) {
    budgets = { ...budgets, ...newBudgets };
    await save();
  }
  
  return { load, calculate, record, checkBudget, getSummary, updateBudgets };
}

export default { createCostTracker, MODEL_PRICING };
