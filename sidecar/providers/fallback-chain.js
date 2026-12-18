/**
 * @fileoverview Fallback Chain — Try next provider on error
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from '../ubus.js';

/**
 * Default fallback chains per provider
 * @type {object<string, string[]>}
 */
export const DEFAULT_FALLBACK_CHAINS = {
  'openrouter': ['anthropic', 'openai-compatible', 'gemini', 'ollama'],
  'anthropic': ['openrouter', 'openai-compatible', 'gemini', 'ollama'],
  'openai': ['openrouter', 'anthropic', 'gemini', 'ollama'],
  'openai-compatible': ['openrouter', 'anthropic', 'gemini', 'ollama'],
  'gemini': ['openrouter', 'anthropic', 'openai-compatible', 'ollama'],
  'codex': ['openrouter', 'anthropic', 'openai-compatible', 'ollama'],
  'claude-cli': ['anthropic', 'openrouter', 'openai-compatible', 'ollama'],
  'ollama': ['openrouter', 'anthropic', 'openai-compatible', 'gemini']
};

/**
 * Error types that should trigger fallback
 * @type {Set<string>}
 */
const FALLBACK_ERROR_CODES = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EAI_AGAIN',
  '429', // Rate limited
  '500', // Server error
  '502', // Bad gateway
  '503', // Service unavailable
  '504'  // Gateway timeout
]);

/**
 * Check if error should trigger fallback
 * @param {Error} error
 * @param {Response} [response]
 * @returns {boolean}
 */
export function shouldFallback(error, response) {
  // Network errors
  if (error.code && FALLBACK_ERROR_CODES.has(error.code)) return true;
  
  // HTTP status codes
  if (response && FALLBACK_ERROR_CODES.has(String(response.status))) return true;
  
  // Specific error messages
  const message = error.message?.toLowerCase() || '';
  if (message.includes('rate limit') || 
      message.includes('quota exceeded') ||
      message.includes('service unavailable') ||
      message.includes('timeout') ||
      message.includes('connection refused')) {
    return true;
  }
  
  return false;
}

/**
 * Execute with fallback chain
 * @param {object} params
 * @param {Function} params.primaryProvider - Primary provider factory function
 * @param {Array<Function>} params.fallbackProviders - Array of fallback provider factory functions
 * @param {Array<object>} params.messages
 * @param {Array<object>} params.tools
 * @param {object} params.options
 * @param {UBus} [params.bus] - Event bus
 * @param {number} [params.maxRetries=3] - Max retries per provider
 * @returns {AsyncGenerator<object>}
 */
export async function* executeWithFallback({
  primaryProvider,
  fallbackProviders = [],
  messages,
  tools,
  options,
  bus,
  maxRetries = 2
}) {
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const allProviders = [primaryProvider, ...fallbackProviders];
  let lastError;
  
  for (let i = 0; i < allProviders.length; i++) {
    const providerFactory = allProviders[i];
    let provider;
    
    try {
      provider = providerFactory();
    } catch (e) {
      lastError = e;
      emit(UBUS_EVENTS['provider.fallback'], { 
        from: i === 0 ? 'primary' : `fallback-${i-1}`, 
        to: `fallback-${i}`,
        error: e.message 
      });
      continue;
    }
    
    // Try with retries
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        // Stream from provider
        for await (const chunk of provider.stream(messages, tools, options)) {
          yield chunk;
        }
        
        // Success - return
        return;
      } catch (error) {
        lastError = error;
        
        // Check if we should retry this provider
        const isRetryable = attempt < maxRetries && (
          error.code === 'ETIMEDOUT' ||
          error.code === 'ECONNRESET' ||
          (error.message && error.message.includes('timeout'))
        );
        
        if (isRetryable) {
          const delay = Math.min(1000 * Math.pow(2, attempt), 10000); // Exponential backoff
          emit(UBUS_EVENTS['provider.retry'], { 
            provider: i === 0 ? 'primary' : `fallback-${i-1}`,
            attempt: attempt + 1,
            delay,
            error: error.message 
          });
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        
        // Check if we should fallback to next provider
        if (i < allProviders.length - 1 && shouldFallback(error)) {
          emit(UBUS_EVENTS['provider.fallback'], { 
            from: i === 0 ? 'primary' : `fallback-${i-1}`, 
            to: `fallback-${i}`,
            error: error.message 
          });
          break; // Break retry loop, go to next provider
        }
        
        // Non-retryable error or no more fallbacks
        if (i === allProviders.length - 1 || !shouldFallback(error)) {
          throw error;
        }
      }
    }
  }
  
  // All providers failed
  throw lastError || new Error('All providers in fallback chain failed');
}

/**
 * Create fallback chain from config
 * @param {object} config
 * @param {string} config.provider - Primary provider name
 * @param {Array<object>} [config.fallbackChain] - Fallback chain configs
 * @param {Function} config.factory - Provider factory function
 * @returns {Array<Function>}
 */
export function createFallbackChain(config) {
  const { provider, fallbackChain = [], factory } = config;
  
  const chains = fallbackChain.length > 0 
    ? fallbackChain 
    : (DEFAULT_FALLBACK_CHAINS[provider] || []).map(name => ({ provider: name }));
  
  return chains.map(fb => () => factory({ ...config, ...fb }));
}

export default { executeWithFallback, createFallbackChain, shouldFallback, DEFAULT_FALLBACK_CHAINS };
