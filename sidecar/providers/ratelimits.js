/**
 * @fileoverview Rate Limiting — Per-provider token bucket with backoff
 * @license MIT
 */

/**
 * Create a rate limiter
 * @param {object} options
 * @param {number} options.requestsPerMinute - Max requests per minute
 * @param {number} options.tokensPerMinute - Max tokens per minute
 * @returns {object}
 */
export function createRateLimiter(options = {}) {
  const { requestsPerMinute = 60, tokensPerMinute = 100000 } = options;
  
  let requestTokens = requestsPerMinute;
  let tokenTokens = tokensPerMinute;
  let lastRefill = Date.now();
  const refillInterval = 60000; // 1 minute
  
  const requestQueue = [];
  const tokenQueue = [];
  
  function refill() {
    const now = Date.now();
    const elapsed = now - lastRefill;
    if (elapsed >= refillInterval) {
      const cycles = Math.floor(elapsed / refillInterval);
      requestTokens = Math.min(requestsPerMinute, requestTokens + cycles * requestsPerMinute);
      tokenTokens = Math.min(tokensPerMinute, tokenTokens + cycles * tokensPerMinute);
      lastRefill = now;
      
      // Process waiting requests
      processQueue(requestQueue, () => requestTokens > 0, () => { requestTokens--; });
      processQueue(tokenQueue, () => tokenTokens > 0, () => { });
    }
  }
  
  function processQueue(queue, canProcess, consume) {
    while (queue.length > 0 && canProcess()) {
      const { resolve } = queue.shift();
      consume();
      resolve();
    }
  }
  
  return {
    /**
     * Acquire request slot
     * @param {number} estimatedTokens - Estimated tokens for this request
     * @param {AbortSignal} [signal] - Abort signal
     * @returns {Promise<void>}
     */
    async acquire(estimatedTokens = 1000, signal) {
      refill();
      
      // Check request tokens
      if (requestTokens <= 0) {
        await new Promise((resolve, reject) => {
          const cleanup = () => {
            const idx = requestQueue.findIndex(q => q.resolve === resolve);
            if (idx >= 0) requestQueue.splice(idx, 1);
            reject(new Error('Rate limit aborted'));
          };
          requestQueue.push({ resolve, cleanup });
          if (signal) {
            signal.addEventListener('abort', cleanup, { once: true });
          }
        });
        refill();
      }
      requestTokens--;
      
      // Check token tokens
      if (tokenTokens < estimatedTokens) {
        await new Promise((resolve, reject) => {
          const cleanup = () => {
            const idx = tokenQueue.findIndex(q => q.resolve === resolve);
            if (idx >= 0) tokenQueue.splice(idx, 1);
            reject(new Error('Rate limit aborted'));
          };
          tokenQueue.push({ resolve, estimatedTokens, cleanup });
          if (signal) {
            signal.addEventListener('abort', cleanup, { once: true });
          }
        });
        refill();
      }
      tokenTokens -= estimatedTokens;
    },
    
    /**
     * Handle 429 response with retry-after
     * @param {Response} response
     * @returns {Promise<number>} Delay in ms before retry
     */
    async handle429(response) {
      const retryAfter = response.headers.get('retry-after');
      let delay = 1000; // Default 1 second
      
      if (retryAfter) {
        const parsed = parseInt(retryAfter, 10);
        if (!isNaN(parsed)) {
          delay = parsed * 1000; // seconds to ms
        } else {
          // HTTP-date format
          const date = new Date(retryAfter);
          if (!isNaN(date.getTime())) {
            delay = Math.max(0, date.getTime() - Date.now());
          }
        }
      }
      
      // Also check x-ratelimit-reset headers
      const reset = response.headers.get('x-ratelimit-reset') || response.headers.get('x-ratelimit-reset-requests');
      if (reset) {
        const resetTime = parseInt(reset, 10) * 1000;
        delay = Math.max(delay, resetTime - Date.now());
      }
      
      // Cap at 60 seconds
      return Math.min(delay, 60000);
    },
    
    /**
     * Get current status
     * @returns {object}
     */
    getStatus() {
      refill();
      return {
        requestTokens,
        tokenTokens,
        requestsPerMinute,
        tokensPerMinute
      };
    }
  };
}

/**
 * Provider-specific rate limit configs
 * @type {object<string, object>}
 */
export const PROVIDER_RATE_LIMITS = {
  'openrouter': { requestsPerMinute: 100, tokensPerMinute: 200000 },
  'anthropic': { requestsPerMinute: 50, tokensPerMinute: 100000 },
  'openai': { requestsPerMinute: 60, tokensPerMinute: 150000 },
  'openai-compatible': { requestsPerMinute: 60, tokensPerMinute: 150000 },
  'gemini': { requestsPerMinute: 60, tokensPerMinute: 200000 },
  'codex': { requestsPerMinute: 30, tokensPerMinute: 50000 },
  'claude-cli': { requestsPerMinute: 20, tokensPerMinute: 30000 },
  'ollama': { requestsPerMinute: 120, tokensPerMinute: 500000 } // Local, higher limits
};

/**
 * Get rate limiter for provider
 * @param {string} provider
 * @returns {object}
 */
export function getRateLimiter(provider) {
  const config = PROVIDER_RATE_LIMITS[provider] || { requestsPerMinute: 60, tokensPerMinute: 100000 };
  return createRateLimiter(config);
}

export default { createRateLimiter, getRateLimiter, PROVIDER_RATE_LIMITS };
