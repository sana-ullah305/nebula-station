/**
 * @fileoverview Model Catalog Cache — Fetch once, cache for 1 hour
 * @license MIT
 */

const CACHE_TTL = 60 * 60 * 1000; // 1 hour
const catalogCache = new Map();

/**
 * Generate cache key from provider config
 * @param {string} provider
 * @param {string} baseUrl
 * @param {string} key - API key (fingerprinted)
 * @returns {string}
 */
function getCacheKey(provider, baseUrl, key) {
  // Fingerprint key (first 8 chars + last 4)
  const fingerprint = key ? `${key.slice(0, 8)}...${key.slice(-4)}` : 'none';
  return `${provider}:${baseUrl}:${fingerprint}`;
}

/**
 * Get cached models
 * @param {string} provider
 * @param {string} baseUrl
 * @param {string} key
 * @returns {Array|null}
 */
export function getCachedModels(provider, baseUrl, key) {
  const cacheKey = getCacheKey(provider, baseUrl, key);
  const entry = catalogCache.get(cacheKey);
  
  if (!entry) return null;
  
  if (Date.now() - entry.timestamp > CACHE_TTL) {
    catalogCache.delete(cacheKey);
    return null;
  }
  
  return entry.models;
}

/**
 * Set cached models
 * @param {string} provider
 * @param {string} baseUrl
 * @param {string} key
 * @param {Array} models
 */
export function setCachedModels(provider, baseUrl, key, models) {
  const cacheKey = getCacheKey(provider, baseUrl, key);
  catalogCache.set(cacheKey, {
    models,
    timestamp: Date.now()
  });
}

/**
 * Fetch models with caching
 * @param {Function} fetchFn - Async function that returns models
 * @param {string} provider
 * @param {string} baseUrl
 * @param {string} key
 * @returns {Promise<Array>}
 */
export async function fetchModelsWithCache(fetchFn, provider, baseUrl, key) {
  const cached = getCachedModels(provider, baseUrl, key);
  if (cached) return cached;
  
  const models = await fetchFn();
  setCachedModels(provider, baseUrl, key, models);
  return models;
}

/**
 * Clear cache for a provider
 * @param {string} provider
 * @param {string} baseUrl
 * @param {string} key
 */
export function clearCache(provider, baseUrl, key) {
  const cacheKey = getCacheKey(provider, baseUrl, key);
  catalogCache.delete(cacheKey);
}

/**
 * Clear all cache
 */
export function clearAllCache() {
  catalogCache.clear();
}

/**
 * Get cache stats
 * @returns {object}
 */
export function getCacheStats() {
  return {
    entries: catalogCache.size,
    keys: Array.from(catalogCache.keys())
  };
}

export default { getCachedModels, setCachedModels, fetchModelsWithCache, clearCache, clearAllCache, getCacheStats };
