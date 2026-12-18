/**
 * @fileoverview Capability Registry — Room objects → tool grants
 * @license MIT
 */

/**
 * Capability grant definition
 * @typedef {object} CapGrant
 * @property {string} capId - Capability identifier (e.g., 'cabinet', 'dish:web')
 * @property {string} tool - Tool name
 * @property {string} scope - 'read'|'write'|'execute'
 * @property {boolean} requiresConsent
 * @property {boolean} network
 * @property {object} [paramConstraints] - Parameter constraints
 * @property {boolean} [deferred] - Deferred advertising
 */

/**
 * Capability Registry mapping objectTypes to tool grants
 * @type {object<string, Array<string|CapGrant>>}
 */
export const CAP_REGISTRY = {
  // Computer workstation - full compute access
  computer: [
    { capId: 'compute', tool: 'compute', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'quest', tool: 'quest.update', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'compute:deliverable', tool: 'deliverable_note', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'computer', tool: 'tool.search', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'compute:code', tool: 'code.run', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'station', tool: 'station.inspect', scope: 'read', requiresConsent: false, network: false },
    { capId: 'station', tool: 'manual.read', scope: 'read', requiresConsent: false, network: false },
    { capId: 'station', tool: 'station.show', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'routine', tool: 'routine.notepad', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'compute:taskplan', tool: 'todo', scope: 'execute', requiresConsent: false, network: false },
    'apps.*'
  ],
  
  // Notebook - memory operations
  notebook: [
    { capId: 'memory', tool: 'notebook.write', scope: 'write', requiresConsent: false, network: false },
    { capId: 'memory', tool: 'notebook.read', scope: 'read', requiresConsent: false, network: false },
    { capId: 'memory', tool: 'notebook.feedback', scope: 'write', requiresConsent: false, network: false },
    { capId: 'memory', tool: 'recall_conversation', scope: 'read', requiresConsent: false, network: false },
    'skill.*',
    'widget.*'
  ],
  
  // Cabinet - filesystem
  cabinet: [
    { capId: 'cabinet', tool: 'fs.read', scope: 'read', requiresConsent: false, network: false },
    { capId: 'cabinet', tool: 'fs.list', scope: 'read', requiresConsent: false, network: false },
    { capId: 'cabinet', tool: 'fs.search', scope: 'read', requiresConsent: false, network: false },
    { capId: 'cabinet', tool: 'fs.write', scope: 'write', requiresConsent: true, network: false },
    { capId: 'cabinet', tool: 'fs.append', scope: 'write', requiresConsent: true, network: false },
    { capId: 'cabinet', tool: 'fs.edit', scope: 'write', requiresConsent: true, network: false },
    { capId: 'cabinet', tool: 'fs.patch', scope: 'write', requiresConsent: true, network: false }
  ],
  
  // Dish - web access
  dish: [
    { capId: 'dish:web', tool: 'web_search', scope: 'execute', requiresConsent: false, network: true },
    { capId: 'dish:web', tool: 'web_fetch', scope: 'read', requiresConsent: false, network: true },
    { capId: 'dish:web', tool: 'web_request', scope: 'execute', requiresConsent: true, network: true },
    { capId: 'connectors', tool: 'connectors.list', scope: 'read', requiresConsent: false, network: false },
    { capId: 'connectors', tool: 'keys.save', scope: 'write', requiresConsent: true, network: false },
    'browser.*'
  ],
  
  // Workbench - shell/terminal
  workbench: [
    { capId: 'compute:shell', tool: 'shell.exec', scope: 'execute', requiresConsent: true, network: false },
    { capId: 'compute:shell', tool: 'shell.bg.write', scope: 'write', requiresConsent: true, network: false },
    { capId: 'compute:shell', tool: 'shell.bg.read', scope: 'read', requiresConsent: false, network: false },
    { capId: 'terminal', tool: 'terminal.*', scope: 'execute', requiresConsent: true, network: false },
    { capId: 'verify', tool: 'verify.run', scope: 'execute', requiresConsent: false, network: false }
  ],
  
  // Orchestrator - multi-agent
  orchestrator: [
    { capId: 'orchestrator', tool: 'team.dispatch', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'orchestrator', tool: 'team.spawn', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'orchestrator', tool: 'team.summon', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'orchestrator', tool: 'team.subagents', scope: 'read', requiresConsent: false, network: false },
    { capId: 'orchestrator', tool: 'team.steer', scope: 'execute', requiresConsent: false, network: false },
    'routine.*',
    'session.*',
    'task.*',
    'station.*',
    'loop.*'
  ],
  
  // Builder - station editing (lent to ONE worker)
  builder: [
    { capId: 'builder', tool: 'station.map', scope: 'read', requiresConsent: false, network: false },
    { capId: 'builder', tool: 'station.plan', scope: 'execute', requiresConsent: false, network: false },
    { capId: 'builder', tool: 'station.build', scope: 'execute', requiresConsent: false, network: false }
  ],
  
  // Station reader - scheduled routines
  stationreader: [
    { capId: 'stationreader', tool: 'routine.list', scope: 'read', requiresConsent: false, network: false },
    { capId: 'stationreader', tool: 'session.list', scope: 'read', requiresConsent: false, network: false },
    { capId: 'stationreader', tool: 'station.status', scope: 'read', requiresConsent: false, network: false },
    { capId: 'stationreader', tool: 'task.list', scope: 'read', requiresConsent: false, network: false },
    { capId: 'stationreader', tool: 'loop.list', scope: 'read', requiresConsent: false, network: false }
  ],
  
  // Studio - image/voice
  studio: [
    { capId: 'studio', tool: 'image_generate', scope: 'execute', requiresConsent: true, network: true },
    { capId: 'studio', tool: 'image_analyze', scope: 'execute', requiresConsent: false, network: true },
    { capId: 'studio', tool: 'voice_generate', scope: 'execute', requiresConsent: false, network: true },
    'resolve_*'
  ],
  
  // Jukebox - Spotify
  jukebox: [
    { capId: 'jukebox', tool: 'spotify_search', scope: 'execute', requiresConsent: false, network: true },
    { capId: 'jukebox', tool: 'spotify_now_playing', scope: 'read', requiresConsent: false, network: true },
    { capId: 'jukebox', tool: 'spotify_playlists', scope: 'read', requiresConsent: false, network: true },
    { capId: 'jukebox', tool: 'spotify_play', scope: 'execute', requiresConsent: false, network: true },
    { capId: 'jukebox', tool: 'spotify_pause', scope: 'execute', requiresConsent: false, network: true },
    { capId: 'jukebox', tool: 'spotify_next', scope: 'execute', requiresConsent: false, network: true },
    { capId: 'jukebox', tool: 'spotify_prev', scope: 'execute', requiresConsent: false, network: true },
    { capId: 'jukebox', tool: 'spotify_queue', scope: 'execute', requiresConsent: false, network: true }
  ]
};

/**
 * Expand wildcard grants
 * @param {Array<string|CapGrant>} grants
 * @param {Array<string>} allTools
 * @returns {Array<CapGrant>}
 */
export function expandGrants(grants, allTools) {
  const expanded = [];
  
  for (const grant of grants) {
    if (typeof grant === 'string') {
      if (grant.endsWith('.*')) {
        const prefix = grant.slice(0, -1);
        for (const tool of allTools) {
          if (tool.startsWith(prefix)) {
            // Infer capId from tool prefix
            const capId = tool.split('.')[0];
            expanded.push({
              capId,
              tool,
              scope: 'execute',
              requiresConsent: true,
              network: false
            });
          }
        }
      } else {
        // Single tool string - infer capId
        const capId = grant.split('.')[0];
        expanded.push({
          capId,
          tool: grant,
          scope: 'execute',
          requiresConsent: true,
          network: false
        });
      }
    } else {
      expanded.push(grant);
    }
  }
  
  return expanded;
}

/**
 * Get grants for an object type
 * @param {string} objectType
 * @param {Array<string>} allTools
 * @returns {Array<CapGrant>}
 */
export function getGrantsForObject(objectType, allTools) {
  const grants = CAP_REGISTRY[objectType];
  if (!grants) return [];
  return expandGrants(grants, allTools);
}

/**
 * Check if object type exists
 * @param {string} objectType
 * @returns {boolean}
 */
export function hasObjectType(objectType) {
  return objectType in CAP_REGISTRY;
}

/**
 * List all object types
 * @returns {string[]}
 */
export function listObjectTypes() {
  return Object.keys(CAP_REGISTRY);
}

export default { CAP_REGISTRY, expandGrants, getGrantsForObject, hasObjectType, listObjectTypes };
