/**
 * @fileoverview Capability Resolution — Pure function, called fresh every turn
 * @license MIT
 */

import { CAP_REGISTRY, expandGrants, getGrantsForObject } from './registry.js';

/**
 * Station room with placed objects
 * @typedef {object} StationRoom
 * @property {string} id
 * @property {string} name
 * @property {string[]} objects - Object types placed in room
 */

/**
 * Station layout
 * @typedef {object} StationLayout
 * @property {StationRoom[]} rooms
 * @property {object} agentPositions - agentId -> roomId
 */

/**
 * Resolution options
 * @typedef {object} ResolveOptions
 * @property {string[]} [disabledCaps] - User-disabled capabilities (TOOLSETS kill-switch)
 * @property {boolean} [requireCompute=false] - Require computer object for compute tools
 * @property {string} [agentId] - Agent ID for context
 * @property {string[]} [allTools] - All available tool names
 */

/**
 * Resolved tool allowlist
 * @typedef {object} ResolvedTools
 * @property {string[]} allowed - Tool names allowed
 * @property {Map<string, object>} grants - Detailed grants by tool
 * @property {Map<string, object>} grantsByCapability - Grants indexed by capability
 * @property {boolean} hasCompute - Whether compute gate passes
 * @property {string[]} disabledByUser - Capabilities disabled by user
 */

/**
 * Pure function: resolve tools from station layout
 * @param {string} agentId
 * @param {StationLayout} station
 * @param {object} capRegistry - CAP_REGISTRY
 * @param {ResolveOptions} opts
 * @returns {ResolvedTools}
 */
export function resolveTools(agentId, station, capRegistry, opts = {}) {
  const { disabledCaps = [], requireCompute = false, allTools = [] } = opts;
  
  // Find agent's room
  const agentRoomId = station.agentPositions?.[agentId];
  const agentRoom = station.rooms?.find(r => r.id === agentRoomId);
  
  if (!agentRoom) {
    return {
      allowed: [],
      grants: new Map(),
      grantsByCapability: new Map(),
      hasCompute: false,
      disabledByUser: disabledCaps
    };
  }
  
  // Collect all grants from room objects
  const allGrants = [];
  let hasCompute = false;
  
  for (const objectType of agentRoom.objects || []) {
    if (objectType === 'computer') hasCompute = true;
    
    const grants = getGrantsForObject(objectType, allTools);
    allGrants.push(...grants);
  }
  
  // Apply disabled caps (TOOLSETS kill-switch) - match by capability prefix or exact tool
  const disabledSet = new Set(disabledCaps);
  const filteredGrants = allGrants.filter(g => {
    // Check exact capId match
    if (disabledSet.has(g.capId)) return false;
    // Check capability prefix match (e.g., 'cabinet' disables 'fs.read')
    const capPrefix = g.capId.split('.')[0];
    if (disabledSet.has(capPrefix)) return false;
    return true;
  });
  
  // Deduplicate by tool name (most permissive scope wins)
  const grantMap = new Map();
  const grantByCapability = new Map();
  const scopePriority = { read: 1, write: 2, execute: 3 };
  
  for (const grant of filteredGrants) {
    // By tool name
    const existingTool = grantMap.get(grant.tool);
    if (!existingTool || scopePriority[grant.scope] > scopePriority[existingTool.scope]) {
      grantMap.set(grant.tool, grant);
    }
    
    // By capability
    const existingCap = grantByCapability.get(grant.capId);
    if (!existingCap || scopePriority[grant.scope] > scopePriority[existingCap.scope]) {
      grantByCapability.set(grant.capId, grant);
    }
  }
  
  // Compute gate
  const computeGatePasses = !requireCompute || hasCompute;
  
  return {
    allowed: computeGatePasses ? Array.from(grantMap.keys()) : [],
    grants: grantMap,
    grantsByCapability: grantByCapability,
    hasCompute,
    disabledByUser: disabledCaps
  };
}

/**
 * Check if agent can use a specific capability
 * @param {ResolvedTools} resolved
 * @param {string} capability - Capability name (e.g., 'cabinet') or tool name (e.g., 'fs.read')
 * @param {string} scope
 * @returns {boolean}
 */
export function canUse(resolved, capability, scope = 'execute') {
  // First try exact capability match
  let grant = resolved.grantsByCapability.get(capability);
  
  // If not found, try tool name match
  if (!grant) {
    grant = resolved.grants.get(capability);
  }
  
  if (!grant) return false;
  
  const scopePriority = { read: 1, write: 2, execute: 3 };
  return scopePriority[grant.scope] >= scopePriority[scope];
}

/**
 * Create capability gate function for tool context
 * @param {ResolvedTools} resolved
 * @returns {Function}
 */
export function createCapGate(resolved) {
  return (capability, scope) => canUse(resolved, capability, scope);
}

/**
 * Attenuate grants for worker agents (delegation)
 * @param {ResolvedTools} leadResolved
 * @param {string[]} allowedTools - Tools worker may use
 * @returns {ResolvedTools}
 */
export function attenuate(leadResolved, allowedTools) {
  const allowedSet = new Set(allowedTools);
  const attenuatedGrants = new Map();
  const attenuatedByCapability = new Map();
  
  for (const [tool, grant] of leadResolved.grants) {
    if (allowedSet.has(tool)) {
      attenuatedGrants.set(tool, { ...grant, attenuated: true });
      attenuatedByCapability.set(grant.capId, { ...grant, attenuated: true });
    }
  }
  
  return {
    allowed: Array.from(attenuatedGrants.keys()),
    grants: attenuatedGrants,
    grantsByCapability: attenuatedByCapability,
    hasCompute: leadResolved.hasCompute,
    disabledByUser: leadResolved.disabledByUser
  };
}

export default { resolveTools, canUse, createCapGate, attenuate };
