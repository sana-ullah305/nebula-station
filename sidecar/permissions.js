/**
 * @fileoverview Permissions & Consent Broker — 4-tier ladder
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from './ubus.js';
import { atomicRead, atomicWrite } from './persistence.js';
import { join } from 'path';

/**
 * Consent decision
 * @typedef {object} ConsentDecision
 * @property {boolean} granted
 * @property {string} tier - 'hardline'|'bypass'|'cache'|'resolve'
 * @property {string} [reason]
 * @property {boolean} [permanent]
 */

/**
 * Danger key for consent tracking
 * @param {string} capability
 * @param {string} scope
 * @returns {string}
 */
export function dangerKey(capability, scope) {
  return `${capability}:${scope}`;
}

/**
 * Hardline paths - never writable regardless of posture
 * @type {string[]}
 */
export const HARDLINE_PATHS = [
  '.env',
  '.git',
  '.ssh',
  'id_rsa',
  'id_ed25519',
  '.aws/credentials',
  '.config/gcloud',
  '.docker/config.json'
];

/**
 * Check if path is hardline protected
 * @param {string} path
 * @returns {boolean}
 */
export function isHardlinePath(path) {
  const normalized = path.replace(/\\/g, '/');
  return HARDLINE_PATHS.some(h => 
    normalized === h || 
    normalized.startsWith(h + '/') ||
    normalized.endsWith('/' + h)
  );
}

/**
 * Consent cache entry
 * @typedef {object} ConsentCacheEntry
 * @property {boolean} granted
 * @property {number} grantedAt
 * @property {boolean} permanent
 * @property {string} provenance - 'session'|'permanent'|'unattended'
 */

/**
 * Standing grants store
 * @typedef {object} StandingGrants
 * @property {Map<string, ConsentCacheEntry>} grants
 */

/**
 * Create consent broker
 * @param {object} options
 * @param {string} options.workspaceRoot
 * @param {Function} options.getFullAccess - () => boolean (live predicate)
 * @param {Function} options.askHuman - (dangerKey, scope, args) => Promise<boolean>
 * @param {UBus} [options.bus]
 * @param {object} [options.approvals] - approvals store (creates real consent records)
 * @returns {object}
 */
export function createConsentBroker(options) {
  const { workspaceRoot, getFullAccess, askHuman, bus, approvals } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  
  const cache = new Map(); // dangerKey -> ConsentCacheEntry
  const standingGrantsPath = join(workspaceRoot, '.standing-grants.json');
  
  // Load standing grants
  let standingGrants = new Map();
  loadStandingGrants().catch(() => {});
  
  async function loadStandingGrants() {
    try {
      const data = await atomicRead(standingGrantsPath, { grants: {} });
      standingGrants = new Map(Object.entries(data.grants || {}));
    } catch {
      standingGrants = new Map();
    }
  }
  
  async function saveStandingGrants() {
    const data = { grants: Object.fromEntries(standingGrants) };
    await atomicWrite(standingGrantsPath, data);
  }
  
  /**
   * Main consent check - 4-tier ladder
   * @param {string} capability
   * @param {string} scope
   * @param {object} args
   * @returns {Promise<ConsentDecision>}
   */
  async function check(capability, scope, args = {}) {
    const dk = dangerKey(capability, scope);
    
    // TIER 1: Hardline - unconditional deny floor
    if (await checkHardline(capability, scope, args)) {
      emit(UBUS_EVENTS['permission.deny'], { dangerKey: dk, tier: 'hardline', capability, scope });
      return { granted: false, tier: 'hardline', reason: 'Hardline protection' };
    }
    
    // TIER 2: Bypass - Full Access (live predicate, revocable instantly)
    if (getFullAccess()) {
      emit(UBUS_EVENTS['permission.grant'], { dangerKey: dk, tier: 'bypass', capability, scope });
      return { granted: true, tier: 'bypass' };
    }
    
    // TIER 3: Cache - session/permanent grants
    const cached = cache.get(dk);
    if (cached && cached.granted) {
      emit(UBUS_EVENTS['permission.grant'], { dangerKey: dk, tier: 'cache', capability, scope, permanent: cached.permanent });
      return { granted: true, tier: 'cache', permanent: cached.permanent };
    }
    
    // Check standing grants (persisted)
    const standing = standingGrants.get(dk);
    if (standing && standing.granted) {
      cache.set(dk, standing);
      emit(UBUS_EVENTS['permission.grant'], { dangerKey: dk, tier: 'cache', capability, scope, permanent: standing.permanent });
      return { granted: true, tier: 'cache', permanent: standing.permanent };
    }
    
    // TIER 4: Resolve - read-only/non-network auto-allows; mutation → asks human
    const resolved = await resolveConsent(capability, scope, args);
    emit(UBUS_EVENTS['permission.ask'], { dangerKey: dk, capability, scope, ...resolved });
    return resolved;
  }
  
  /**
   * Hardline checks
   * @param {string} capability
   * @param {string} scope
   * @param {object} args
   * @returns {Promise<boolean>}
   */
  async function checkHardline(capability, scope, args) {
    // File system hardline paths
    if (capability === 'cabinet' && scope === 'write') {
      const path = args.path;
      if (path && isHardlinePath(path)) return true;
    }
    
    // Add more hardline rules as needed
    return false;
  }
  
  /**
   * Resolve consent (auto-allow or ask)
   * @param {string} capability
   * @param {string} scope
   * @param {object} args
   * @returns {Promise<ConsentDecision>}
   */
  async function resolveConsent(capability, scope, args) {
    const dk = dangerKey(capability, scope);
    
    // Auto-allow read-only, non-network operations
    if (scope === 'read' && !isNetworkCapability(capability)) {
      return { granted: true, tier: 'resolve', reason: 'Auto-allow read-only' };
    }
    
    // Auto-allow certain safe capabilities
    if (isSafeCapability(capability, scope)) {
      return { granted: true, tier: 'resolve', reason: 'Safe capability' };
    }
    
    // Must ask human (interactive) or deny (autonomous)
    if (askHuman) {
      // Record a real pending approval for human review so the consent
      // decision is visible in the approvals queue and can be audited.
      let pending = null;
      if (approvals) {
        try {
          pending = await approvals.create({
            type: 'consent',
            capability,
            scope,
            args,
            agentId: (args && args.agentId) || undefined
          });
          emit(UBUS_EVENTS['approval.pending'], { approval: pending, capability, scope, dangerKey: dk });
        } catch {
          // Approval recording is best-effort and must not block a consent
          // decision; continue to ask the human directly.
          pending = null;
        }
      }

      const granted = await askHuman(dk, scope, args);

      if (pending) {
        const decision = granted ? 'approved' : 'rejected';
        try {
          const resolved = await approvals.resolve(pending.id, decision, 'human', granted ? 'Human granted' : 'Human denied');
          emit(
            granted ? UBUS_EVENTS['approval.approved'] : UBUS_EVENTS['approval.rejected'],
            { approval: resolved, capability, scope, dangerKey: dk }
          );
        } catch {
          // Resolution is best-effort; the askHuman outcome is still returned.
        }
      }

      return { granted, tier: 'resolve', reason: granted ? 'Human granted' : 'Human denied' };
    }
    
    // Autonomous mode - deny by default
    return { granted: false, tier: 'resolve', reason: 'Autonomous mode - default deny' };
  }
  
  /**
   * Grant consent (cache or permanent)
   * @param {string} capability
   * @param {string} scope
   * @param {boolean} permanent
   * @param {string} provenance
   */
  async function grant(capability, scope, permanent = false, provenance = 'session') {
    const dk = dangerKey(capability, scope);
    const entry = { granted: true, grantedAt: Date.now(), permanent, provenance };
    cache.set(dk, entry);
    
    if (permanent) {
      standingGrants.set(dk, entry);
      await saveStandingGrants();
    }
    
    emit(UBUS_EVENTS['permission.grant'], { dangerKey: dk, capability, scope, permanent, provenance });
  }
  
  /**
   * Revoke consent
   * @param {string} capability
   * @param {string} scope
   */
  async function revoke(capability, scope) {
    const dk = dangerKey(capability, scope);
    cache.delete(dk);
    standingGrants.delete(dk);
    await saveStandingGrants();
    emit(UBUS_EVENTS['permission.revoke'], { dangerKey: dk, capability, scope });
  }
  
  /**
   * Check if capability is network-related
   * @param {string} capability
   * @returns {boolean}
   */
  function isNetworkCapability(capability) {
    const networkCaps = ['dish:web', 'browser', 'connectors', 'image', 'voice', 'studio'];
    return networkCaps.some(c => capability.startsWith(c));
  }
  
  /**
   * Check if capability is safe (local-only, no execute/network)
   * @param {string} capability
   * @param {string} scope
   * @returns {boolean}
   */
  function isSafeCapability(capability, scope) {
    // Only cabinet:write is grantable unprompted per standing grants catalog
    if (capability === 'cabinet' && scope === 'write') return false; // Requires consent
    if (scope === 'read') return true;
    return false;
  }
  
  return { check, grant, revoke, dangerKey, isHardlinePath, cache, standingGrants };
}

/**
 * Standing Grant Manager - curated catalog, provenance, fail-closed
 * @param {object} options
 * @param {string} options.workspaceRoot
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createStandingGrantManager(options) {
  const { workspaceRoot, bus } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const grantsPath = join(workspaceRoot, '.standing-grants.json');
  
  // Curated catalog - only these can be granted unprompted
  const CATALOG = {
    'cabinet:write': { description: 'Write files in workspace', network: false, execute: false }
  };
  
  let grants = new Map();
  
  async function load() {
    try {
      const data = await atomicRead(grantsPath, { grants: {} });
      grants = new Map(Object.entries(data.grants || {}));
    } catch {
      grants = new Map();
    }
  }
  
  async function save() {
    // Fail-closed: write to temp, fsync, then rename
    const data = { grants: Object.fromEntries(grants) };
    await atomicWrite(grantsPath, data);
  }
  
  /**
   * Grant a standing permission
   * @param {string} capability
   * @param {string} scope
   * @param {string} provenance
   * @returns {Promise<boolean>}
   */
  async function grant(capability, scope, provenance = 'commander') {
    const key = dangerKey(capability, scope);
    
    // Check catalog
    if (!CATALOG[key]) {
      throw new Error(`Not in curated catalog: ${key}`);
    }
    
    const entry = {
      granted: true,
      grantedAt: Date.now(),
      permanent: true,
      provenance,
      catalogEntry: CATALOG[key]
    };
    
    grants.set(key, entry);
    await save();
    emit(UBUS_EVENTS['permission.grant'], { dangerKey: key, capability, scope, permanent: true, provenance });
    return true;
  }
  
  /**
   * Revoke a standing permission
   * @param {string} capability
   * @param {string} scope
   * @returns {Promise<void>}
   */
  async function revoke(capability, scope) {
    const key = dangerKey(capability, scope);
    grants.delete(key);
    await save();
    emit(UBUS_EVENTS['permission.revoke'], { dangerKey: key, capability, scope });
  }
  
  /**
   * Check if granted
   * @param {string} capability
   * @param {string} scope
   * @returns {boolean}
   */
  function has(capability, scope) {
    const key = dangerKey(capability, scope);
    const entry = grants.get(key);
    return entry?.granted === true;
  }
  
  /**
   * List all grants
   * @returns {Array<object>}
   */
  function list() {
    return Array.from(grants.entries()).map(([key, entry]) => ({
      dangerKey: key,
      ...entry
    }));
  }
  
  return { grant, revoke, has, list, load, CATALOG };
}

export default { createConsentBroker, createStandingGrantManager, dangerKey, isHardlinePath, HARDLINE_PATHS };
