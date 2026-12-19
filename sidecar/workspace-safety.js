/**
 * @fileoverview Workspace Safety — Postures, hardline paths
 * @license MIT
 */

import { resolve, relative } from 'path';

/**
 * Workspace posture classification
 * @readonly
 * @enum {string}
 */
export const POSTURES = {
  'station-gear': 'station-gear',       // Station-managed workspace only
  'trusted-project': 'trusted-project', // Git repo, known project
  'this-computer': 'this-computer',     // Full machine access (Full Access confirmed)
  'safe-cell': 'safe-cell',             // Isolated container/VM
  'remote-ssh': 'remote-ssh'            // Remote machine via SSH
};

/**
 * Posture capabilities
 * @type {object<string, object>}
 */
export const POSTURE_CAPS = {
  'station-gear': {
    fsRead: true,
    fsWrite: false,
    netAccess: false,
    shellExec: false,
    fullAccess: false
  },
  'trusted-project': {
    fsRead: true,
    fsWrite: true,
    netAccess: false,
    shellExec: false,
    fullAccess: false
  },
  'this-computer': {
    fsRead: true,
    fsWrite: true,
    netAccess: true,
    shellExec: true,
    fullAccess: true
  },
  'safe-cell': {
    fsRead: true,
    fsWrite: true,
    netAccess: true,
    shellExec: true,
    fullAccess: false
  },
  'remote-ssh': {
    fsRead: true,
    fsWrite: true,
    netAccess: true,
    shellExec: true,
    fullAccess: false
  }
};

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
  '.docker/config.json',
  '/etc/passwd',
  '/etc/shadow',
  '/etc/sudoers'
];

/**
 * Check if path is hardline protected
 * @param {string} path
 * @returns {boolean}
 */
export function isHardlinePath(path) {
  const normalized = path.replace(/\\/g, '/');
  const basename = normalized.slice(normalized.lastIndexOf('/') + 1);
  return HARDLINE_PATHS.some(h =>
    normalized === h ||
    normalized.startsWith(h + '/') ||
    normalized.endsWith('/' + h) ||
    // Env variant files (.env.local, .env.production, ...) are equally sensitive
    (h === '.env' && basename.startsWith('.env.'))
  );
}

/**
 * Get posture capabilities
 * @param {string} posture
 * @returns {object}
 */
export function getPostureCaps(posture) {
  return POSTURE_CAPS[posture] || POSTURE_CAPS['station-gear'];
}

/**
 * Validate posture transition
 * @param {string} from
 * @param {string} to
 * @param {object} context
 * @returns {{ allowed: boolean, reason?: string }}
 */
export function validateTransition(from, to, context = {}) {
  // Can always downgrade
  const order = ['station-gear', 'trusted-project', 'safe-cell', 'remote-ssh', 'this-computer'];
  const fromIdx = order.indexOf(from);
  const toIdx = order.indexOf(to);
  
  if (toIdx <= fromIdx) return { allowed: true };
  
  // Upgrading to this-computer requires desk confirmation
  if (to === 'this-computer' && !context.deskConfirmed) {
    return { allowed: false, reason: 'Desk confirmation required for Full Access' };
  }
  
  // Upgrading to trusted-project requires git repo validation
  if (to === 'trusted-project' && !context.isGitRepo) {
    return { allowed: false, reason: 'Must be a git repository' };
  }
  
  return { allowed: true };
}

/**
 * Check if operation allowed under posture
 * @param {string} posture
 * @param {string} operation - 'fsRead'|'fsWrite'|'netAccess'|'shellExec'
 * @param {string} [path] - Path for fs operations
 * @returns {boolean}
 */
export function checkOperation(posture, operation, path) {
  const caps = getPostureCaps(posture);
  
  // Hardline check for write operations
  if (operation === 'fsWrite' && path && isHardlinePath(path)) {
    return false;
  }
  
  return caps[operation] === true;
}



/**
 * Check if a requested path resolves inside the workspace root.
 * @param {string} workspaceRoot - absolute workspace root
 * @param {string} requestedPath - user-supplied path (relative or absolute)
 * @returns {boolean} true when the resolved path is contained by the workspace
 */
export function isPathWithinWorkspace(workspaceRoot, requestedPath) {
  try {
    const resolved = resolve(workspaceRoot, requestedPath);
    const rel = relative(workspaceRoot, resolved);
    return rel === '' || (!rel.startsWith('..') && !rel.startsWith('/') && !rel.startsWith('\\'));
  } catch {
    return false;
  }
}

/**
 * Validate a path is inside the workspace and not hardline.
 * @param {string} workspaceRoot - absolute workspace root
 * @param {string} requestedPath - user-supplied path (relative or absolute)
 * @returns {string} resolved safe path inside the workspace
 * @throws {Error} if the path escapes the workspace or targets a hardline path
 */
export function validateWorkspacePath(workspaceRoot, requestedPath) {
  const resolved = resolve(workspaceRoot, requestedPath);
  const rel = relative(workspaceRoot, resolved);

  if (rel !== '' && (rel.startsWith('..') || rel.startsWith('/') || rel.startsWith('\\'))) {
    throw new Error(`Path escapes workspace: ${requestedPath}`);
  }

  // Hardline paths are never accessible from inside the workspace
  const normalized = resolved.replace(/\\/g, '/');
  if (isHardlinePath(normalized)) {
    throw new Error(`Hardline path access denied: ${requestedPath}`);
  }

  return resolved;
}

export default { POSTURES, POSTURE_CAPS, HARDLINE_PATHS, isHardlinePath, getPostureCaps, validateTransition, checkOperation, isPathWithinWorkspace, validateWorkspacePath };
