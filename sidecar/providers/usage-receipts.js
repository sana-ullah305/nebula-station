/**
 * @fileoverview Usage Receipts — Track input/output tokens, cache, reasoning per model call
 * @license MIT
 */

import { MODEL_PRICING } from '../cost.js';

/**
 * Create a usage receipt
 * @param {object} params
 * @param {string} params.provider
 * @param {string} params.model
 * @param {object} params.usage - Raw usage from provider
 * @param {number} [params.estimatedCost] - Pre-calculated cost
 * @returns {object}
 */
export function createUsageReceipt({ provider, model, usage, estimatedCost }) {
  const receipt = {
    id: `receipt-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    timestamp: Date.now(),
    provider,
    model,
    usage: {
      inputTokens: usage.prompt_tokens || usage.input_tokens || 0,
      outputTokens: usage.completion_tokens || usage.output_tokens || 0,
      cacheReadTokens: usage.cache_read_tokens || usage.cached_tokens || 0,
      cacheWriteTokens: usage.cache_write_tokens || 0,
      reasoningTokens: usage.reasoning_tokens || 0,
      totalTokens: usage.total_tokens || 0
    },
    costUsd: estimatedCost || calculateCost(model, usage)
  };
  
  return receipt;
}

/**
 * Calculate cost from usage
 * @param {string} model
 * @param {object} usage
 * @returns {number}
 */
export function calculateCost(model, usage) {
  const pricing = MODEL_PRICING[model] || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  
  const input = (usage.prompt_tokens || usage.input_tokens || 0) / 1_000_000;
  const output = (usage.completion_tokens || usage.output_tokens || 0) / 1_000_000;
  const cacheRead = (usage.cache_read_tokens || usage.cached_tokens || 0) / 1_000_000;
  const cacheWrite = (usage.cache_write_tokens || 0) / 1_000_000;
  
  return input * pricing.input + output * pricing.output + 
         cacheRead * pricing.cacheRead + cacheWrite * pricing.cacheWrite;
}

/**
 * Estimate cost before run
 * @param {string} model
 * @param {number} estimatedInputTokens
 * @param {number} estimatedOutputTokens
 * @returns {number}
 */
export function estimateCost(model, estimatedInputTokens, estimatedOutputTokens) {
  const pricing = MODEL_PRICING[model] || { input: 0, output: 0 };
  return (estimatedInputTokens / 1_000_000) * pricing.input + 
         (estimatedOutputTokens / 1_000_000) * pricing.output;
}

/**
 * Normalize usage from different provider formats
 * @param {string} provider
 * @param {object} rawUsage
 * @returns {object}
 */
export function normalizeUsage(provider, rawUsage) {
  switch (provider) {
    case 'anthropic':
      return {
        prompt_tokens: rawUsage.input_tokens || 0,
        completion_tokens: rawUsage.output_tokens || 0,
        cache_read_tokens: rawUsage.cache_read_input_tokens || 0,
        cache_write_tokens: rawUsage.cache_creation_input_tokens || 0,
        total_tokens: (rawUsage.input_tokens || 0) + (rawUsage.output_tokens || 0)
      };
    case 'gemini':
      return {
        prompt_tokens: rawUsage.promptTokenCount || 0,
        completion_tokens: rawUsage.candidatesTokenCount || 0,
        total_tokens: rawUsage.totalTokenCount || 0
      };
    case 'ollama':
      return {
        prompt_tokens: rawUsage.prompt_eval_count || 0,
        completion_tokens: rawUsage.eval_count || 0,
        total_tokens: (rawUsage.prompt_eval_count || 0) + (rawUsage.eval_count || 0)
      };
    case 'openrouter':
    case 'openai':
    case 'openai-compatible':
    default:
      return {
        prompt_tokens: rawUsage.prompt_tokens || 0,
        completion_tokens: rawUsage.completion_tokens || 0,
        cache_read_tokens: rawUsage.prompt_tokens_details?.cached_tokens || 0,
        total_tokens: rawUsage.total_tokens || 0
      };
  }
}

const receiptStore = [];

/**
 * Store a receipt
 * @param {object} receipt
 */
export function storeReceipt(receipt) {
  receiptStore.push(receipt);
  // Keep last 10000
  if (receiptStore.length > 10000) {
    receiptStore.shift();
  }
}

/**
 * Get receipts
 * @param {object} [filter]
 * @returns {Array}
 */
export function getReceipts(filter = {}) {
  return receiptStore.filter(r => {
    if (filter.provider && r.provider !== filter.provider) return false;
    if (filter.model && r.model !== filter.model) return false;
    if (filter.since && r.timestamp < filter.since) return false;
    if (filter.until && r.timestamp > filter.until) return false;
    return true;
  });
}

/**
 * Get cost summary
 * @param {object} [filter]
 * @returns {object}
 */
export function getCostSummary(filter = {}) {
  const receipts = getReceipts(filter);
  return {
    totalCost: receipts.reduce((sum, r) => sum + r.costUsd, 0),
    totalInputTokens: receipts.reduce((sum, r) => sum + r.usage.inputTokens, 0),
    totalOutputTokens: receipts.reduce((sum, r) => sum + r.usage.outputTokens, 0),
    totalTokens: receipts.reduce((sum, r) => sum + r.usage.totalTokens, 0),
    count: receipts.length,
    byProvider: receipts.reduce((acc, r) => {
      acc[r.provider] = (acc[r.provider] || 0) + r.costUsd;
      return acc;
    }, {}),
    byModel: receipts.reduce((acc, r) => {
      acc[r.model] = (acc[r.model] || 0) + r.costUsd;
      return acc;
    }, {})
  };
}

export default { createUsageReceipt, calculateCost, estimateCost, normalizeUsage, storeReceipt, getReceipts, getCostSummary };
