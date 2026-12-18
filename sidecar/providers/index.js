/**
 * @fileoverview NEBULA STATION Provider Index — Export all providers and factory
 * @license MIT
 */

// Factory
export { selectProvider, selectProviderWithFallback, estimateRunCost, logUsageReceipt } from './factory.js';
export { LLMProvider } from './base-provider.js';

import { selectProvider, selectProviderWithFallback } from './factory.js';
import { OpenRouterProvider } from './openrouter.js';
import { AnthropicProvider } from './anthropic.js';
import { OpenAICompatibleProvider } from './openai-compatible.js';
import { GeminiProvider } from './gemini.js';
import { CodexProvider } from './codex.js';
import { ClaudeCLIProvider } from './claude-cli.js';
import { OllamaProvider } from './ollama.js';

// Providers
export { OpenRouterProvider } from './openrouter.js';
export { AnthropicProvider } from './anthropic.js';
export { OpenAICompatibleProvider } from './openai-compatible.js';
export { GeminiProvider } from './gemini.js';
export { CodexProvider } from './codex.js';
export { ClaudeCLIProvider } from './claude-cli.js';
export { OllamaProvider } from './ollama.js';

// Cross-cutting utilities
export { createRateLimiter, getRateLimiter, PROVIDER_RATE_LIMITS } from './ratelimits.js';
export { getCachedModels, setCachedModels, fetchModelsWithCache, clearCache, clearAllCache, getCacheStats } from './catalog-cache.js';
export { scrubString, scrubHeaders, scrubBody, scrubRequest, createScrubbedFetch } from './prompt-scrub.js';
export { createUsageReceipt, calculateCost, estimateCost, normalizeUsage, storeReceipt, getReceipts, getCostSummary } from './usage-receipts.js';
export { executeWithFallback, createFallbackChain, shouldFallback, DEFAULT_FALLBACK_CHAINS } from './fallback-chain.js';

// Default export
export default {
  selectProvider,
  selectProviderWithFallback,
  OpenRouterProvider,
  AnthropicProvider,
  OpenAICompatibleProvider,
  GeminiProvider,
  CodexProvider,
  ClaudeCLIProvider,
  OllamaProvider
};
