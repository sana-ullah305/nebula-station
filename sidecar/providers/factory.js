/**
 * @fileoverview Provider Factory — selects and configures LLM providers with cross-cutting features
 * @license MIT
 */

import { LLMProvider } from './base-provider.js';
import { createRateLimiter, getRateLimiter } from './ratelimits.js';
import { fetchModelsWithCache, clearCache } from './catalog-cache.js';
import { scrubBody, scrubString } from './prompt-scrub.js';
import { createUsageReceipt, calculateCost, estimateCost as estimateUsageCost, normalizeUsage, storeReceipt } from './usage-receipts.js';
import { executeWithFallback, createFallbackChain } from './fallback-chain.js';
import { OpenRouterProvider } from './openrouter.js';
import { AnthropicProvider } from './anthropic.js';
import { OpenAICompatibleProvider } from './openai-compatible.js';
import { GeminiProvider } from './gemini.js';
import { CodexProvider } from './codex.js';
import { ClaudeCLIProvider } from './claude-cli.js';
import { OllamaProvider } from './ollama.js';

/**
 * Provider configuration
 */
export async function selectProvider(config) {
  const {
    provider,
    key,
    baseUrl,
    modelId,
    reasoningEffort,
    fetch: customFetch,
    clock,
    bus,
    rateLimiter,
    usageTracker,
    fallbackChain,
    cliPath
  } = config;

  const fetch = customFetch || globalThis.fetch;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const rl = rateLimiter || getRateLimiter(provider);

  const commonOpts = {
    key,
    baseUrl,
    modelId,
    reasoningEffort,
    fetch,
    bus,
    rateLimiter: rl,
    usageTracker
  };

  switch (provider?.toLowerCase()) {
    case 'openrouter':
      return new OpenRouterProvider(commonOpts);
    case 'anthropic':
      return new AnthropicProvider(commonOpts);
    case 'openai':
    case 'openai-compatible':
      return new OpenAICompatibleProvider({ ...commonOpts, baseUrl: baseUrl || 'https://api.openai.com/v1' });
    case 'gemini':
      return new GeminiProvider(commonOpts);
    case 'codex':
      return new CodexProvider({ ...commonOpts, cliPath });
    case 'claude-cli':
      return new ClaudeCLIProvider({ ...commonOpts, cliPath });
    case 'ollama':
      return new OllamaProvider({ ...commonOpts, baseUrl: baseUrl || 'http://localhost:11434' });
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

/**
 * Create provider with fallback chain
 */
export async function selectProviderWithFallback(config) {
  const { provider, fallbackChain: fbChain, ...rest } = config;
  const primary = await selectProvider({ ...rest, provider });
  
  if (!fbChain || fbChain.length === 0) {
    return primary;
  }

  const fallbacks = [];
  for (const fbConfig of fbChain) {
    fallbacks.push(await selectProvider({ ...rest, ...fbConfig }));
  }
  
  return {
    async *stream(messages, tools, options) {
      yield* executeWithFallback({
        primaryProvider: () => selectProvider(rest),
        fallbackProviders: fallbacks.map(fb => () => fb),
        messages,
        tools,
        options,
        bus: rest.bus
      });
    },
    async getModels() {
      try {
        return await primary.getModels();
      } catch {
        for (const fb of fallbacks) {
          try {
            return await fb.getModels();
          } catch {}
        }
        throw new Error('All providers failed to return models');
      }
    },
    async healthCheck() {
      try {
        return await primary.healthCheck();
      } catch {
        return false;
      }
    }
  };
}

/**
 * Estimate cost before run
 */
export function estimateRunCost(provider, model, estimatedInputTokens, estimatedOutputTokens) {
  return estimateUsageCost(model, estimatedInputTokens, estimatedOutputTokens);
}

/**
 * Log usage receipt
 */
export function logUsageReceipt(provider, model, usage) {
  const normalized = normalizeUsage(provider, usage);
  const receipt = createUsageReceipt({
    provider,
    model,
    usage: normalized,
    estimatedCost: calculateCost(model, usage)
  });
  storeReceipt(receipt);
  return receipt;
}

export default { selectProvider, selectProviderWithFallback, LLMProvider, estimateRunCost, logUsageReceipt };
