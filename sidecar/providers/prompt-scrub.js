/**
 * @fileoverview Request Scrub — Strip secrets from outbound requests
 * @license MIT
 */

/**
 * Secrets patterns to scrub
 * @type {RegExp[]}
 */
const SECRET_PATTERNS = [
  // API keys
  /sk-[a-zA-Z0-9]{32,}/g,           // OpenAI
  /sk-ant-[a-zA-Z0-9\-_]{95,}/g,    // Anthropic
  /sk-or-[a-zA-Z0-9\-_]{32,}/g,     // OpenRouter
  /ya29\.[a-zA-Z0-9\-_]{50,}/g,     // Google OAuth
  /ghp_[a-zA-Z0-9]{36}/g,           // GitHub PAT
  /gho_[a-zA-Z0-9]{36}/g,           // GitHub OAuth
  /ghu_[a-zA-Z0-9]{36}/g,           // GitHub User
  /ghs_[a-zA-Z0-9]{36}/g,           // GitHub Server
  /ghr_[a-zA-Z0-9]{36}/g,           // GitHub Refresh
  
  // Bearer tokens in headers
  /Bearer\s+[a-zA-Z0-9\-_\.]{20,}/gi,
  
  // Generic key=value patterns
  /(api[_-]?key|secret|token|password|auth)[\"']?\s*[:=]\s*[\"']?[a-zA-Z0-9\-_\.]{20,}[\"']?/gi,
  
  // JWT tokens
  /eyJ[a-zA-Z0-9\-_]{10,}\.[a-zA-Z0-9\-_]{10,}\.[a-zA-Z0-9\-_]{10,}/g,
];

/**
 * Scrub secrets from a string
 * @param {string} text
 * @returns {string}
 */
export function scrubString(text) {
  let result = text;
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, (match) => {
      // Keep first 4 and last 4 chars for identification
      if (match.length > 12) {
        return `${match.slice(0, 4)}***${match.slice(-4)}`;
      }
      return '***REDACTED***';
    });
  }
  return result;
}

/**
 * Scrub secrets from request headers
 * @param {object} headers
 * @returns {object}
 */
export function scrubHeaders(headers) {
  const scrubbed = { ...headers };
  
  for (const [key, value] of Object.entries(scrubbed)) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.includes('authorization') || 
        lowerKey.includes('api-key') || 
        lowerKey.includes('x-api-key') ||
        lowerKey.includes('cookie') ||
        lowerKey.includes('x-goog-api-key')) {
      scrubbed[key] = scrubString(String(value));
    }
  }
  
  return scrubbed;
}

/**
 * Scrub secrets from request body
 * @param {object|string} body
 * @returns {object|string}
 */
export function scrubBody(body) {
  if (typeof body === 'string') {
    return scrubString(body);
  }
  
  if (!body || typeof body !== 'object') {
    return body;
  }
  
  const scrubbed = Array.isArray(body) ? [] : {};
  
  for (const [key, value] of Object.entries(body)) {
    const lowerKey = key.toLowerCase();
    
    // Keys that likely contain secrets
    if (lowerKey.includes('key') || 
        lowerKey.includes('secret') || 
        lowerKey.includes('token') || 
        lowerKey.includes('password') ||
        lowerKey.includes('auth') ||
        lowerKey === 'api_key') {
      scrubbed[key] = '***REDACTED***';
    } else if (typeof value === 'string') {
      scrubbed[key] = scrubString(value);
    } else if (typeof value === 'object' && value !== null) {
      scrubbed[key] = scrubBody(value);
    } else {
      scrubbed[key] = value;
    }
  }
  
  return scrubbed;
}

/**
 * Scrub entire request for logging
 * @param {object} request
 * @returns {object}
 */
export function scrubRequest(request) {
  return {
    method: request.method,
    url: scrubString(request.url),
    headers: scrubHeaders(request.headers || {}),
    body: scrubBody(request.body)
  };
}

/**
 * Create a scrubbed fetch wrapper
 * @param {Function} fetch
 * @param {Function} [onScrubbed] - Callback with scrubbed request
 * @returns {Function}
 */
export function createScrubbedFetch(fetch, onScrubbed) {
  return async (url, options = {}) => {
    const scrubbed = scrubRequest({ method: options.method || 'GET', url, headers: options.headers, body: options.body });
    if (onScrubbed) onScrubbed(scrubbed);
    return fetch(url, options);
  };
}

export default { scrubString, scrubHeaders, scrubBody, scrubRequest, createScrubbedFetch, SECRET_PATTERNS };
