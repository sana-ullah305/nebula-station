/**
 * @fileoverview Factory domain model + persistence
 *
 * Factories are business units (e-commerce, freelance, content, software)
 * with assigned agents and linked workflow definitions. Records are stored
 * under WORKSPACES/factories.json using the atomicRead/atomicWrite primitives.
 * @license MIT
 */

import { atomicRead, atomicWrite, ensureDir } from './persistence.js';
import { join } from 'path';
import { randomUUID } from 'crypto';

/**
 * Supported factory types (matches ARCHITECTURE.md §10 factory types).
 * @readonly
 * @enum {string}
 */
export const FACTORY_TYPES = {
  ECOMMERCE: 'e-commerce',
  FREELANCE: 'freelance',
  CONTENT: 'content',
  SOFTWARE: 'software'
};

/**
 * Valid factory lifecycle statuses.
 * @readonly
 * @enum {string}
 */
export const FACTORY_STATUSES = ['draft', 'active', 'paused', 'archived', 'inactive'];

export const DEFAULT_FACTORY_STATUS = 'draft';

/**
 * Factory record
 * @typedef {object} Factory
 * @property {string} id - UUID
 * @property {string} name - factory name
 * @property {'e-commerce'|'freelance'|'content'|'software'} type
 * @property {string} owner - owning agent id (from WORKSPACES/agent.roster.json)
 * @property {string[]} agents - assigned agent ids
 * @property {string[]} workflows - linked workflow definition ids
 * @property {'draft'|'active'|'paused'|'archived'|'inactive'} status
 * @property {object} config - factory-specific configuration
 * @property {number} createdAt - epoch ms
 * @property {number} updatedAt - epoch ms
 */

/**
 * Create a factory store backed by WORKSPACES/factories.json.
 * @param {object} options
 * @param {string} options.workspacesRoot - WORKSPACES directory path
 * @param {object[]} [options.agentRoster] - agent roster for assignment validation
 * @returns {object}
 */
export function createFactoryStore({ workspacesRoot, agentRoster = [] } = {}) {
  if (!workspacesRoot) {
    throw new Error('workspacesRoot is required');
  }

  const factoriesPath = join(workspacesRoot, 'factories.json');
  const knownAgentIds = new Set((agentRoster || []).map(a => a.id));
  let factories = [];

  function isValidType(type) {
    return Object.values(FACTORY_TYPES).includes(type);
  }

  function isValidStatus(status) {
    return FACTORY_STATUSES.includes(status);
  }

  async function load() {
    try {
      const data = await atomicRead(factoriesPath, { factories: [] });
      factories = Array.isArray(data.factories) ? data.factories : [];
    } catch {
      factories = [];
    }
  }

  async function save() {
    await ensureDir(workspacesRoot);
    await atomicWrite(factoriesPath, { factories });
  }

  /**
   * Validate a factory input payload.
   * @param {object} input
   * @param {boolean} requireName
   * @param {boolean} requireOwner
   */
  function validateInput(input, requireName = false, requireOwner = false) {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw new Error('factory payload must be an object');
    }

    const { name, type, owner, agents, workflows, status, config } = input;

    if (requireName && (!name || typeof name !== 'string')) {
      throw new Error('name is required');
    }
    if (requireName && (!type || !isValidType(type))) {
      throw new Error(`type is required (${Object.values(FACTORY_TYPES).join(', ')})`);
    }
    if (requireOwner && (!owner || typeof owner !== 'string')) {
      throw new Error('owner is required');
    }
    if (type !== undefined && !isValidType(type)) {
      throw new Error(`invalid type "${type}". Must be one of ${Object.values(FACTORY_TYPES).join(', ')}`);
    }
    if (owner !== undefined && owner !== '' && !knownAgentIds.has(owner)) {
      throw new Error(`owner not found in agent roster: ${owner}`);
    }
    if (agents !== undefined) {
      if (!Array.isArray(agents) || agents.some(a => typeof a !== 'string')) {
        throw new Error('agents must be an array of strings');
      }
      for (const agentId of agents) {
        if (!knownAgentIds.has(agentId)) {
          throw new Error(`agent not found in agent roster: ${agentId}`);
        }
      }
    }
    if (workflows !== undefined) {
      if (!Array.isArray(workflows) || workflows.some(w => typeof w !== 'string')) {
        throw new Error('workflows must be an array of strings');
      }
    }
    if (status !== undefined && !isValidStatus(status)) {
      throw new Error(`invalid status "${status}". Must be one of ${FACTORY_STATUSES.join(', ')}`);
    }
    if (config !== undefined && (config === null || typeof config !== 'object' || Array.isArray(config))) {
      throw new Error('config must be an object');
    }
  }

  function normalizeFactory(input) {
    return {
      name: input.name,
      type: input.type || FACTORY_TYPES.ECOMMERCE,
      owner: input.owner || '',
      agents: input.agents || [],
      workflows: input.workflows || [],
      status: input.status || DEFAULT_FACTORY_STATUS,
      config: input.config || {},
      createdAt: typeof input.createdAt === 'number' ? input.createdAt : Date.now(),
      updatedAt: Date.now()
    };
  }

  function copy(factory) {
    return {
      id: factory.id,
      name: factory.name,
      type: factory.type,
      owner: factory.owner,
      agents: [...factory.agents],
      workflows: [...factory.workflows],
      status: factory.status,
      config: { ...factory.config },
      createdAt: factory.createdAt,
      updatedAt: factory.updatedAt
    };
  }

  /**
   * Create a factory.
   * @param {object} input - { name, type, owner, agents?, workflows?, status?, config? }
   * @returns {Promise<Factory>}
   */
  async function create(input) {
    validateInput(input, true, true);
    const factory = {
      id: randomUUID(),
      ...normalizeFactory(input)
    };
    factories.push(factory);
    await save();
    return copy(factory);
  }

  /**
   * Get a factory by id.
   * @param {string} id
   * @returns {Factory|null}
   */
  function get(id) {
    const factory = factories.find(f => f.id === id);
    return factory ? copy(factory) : null;
  }

  /**
   * List factories, optionally filtered.
   * @param {object} [filters] - { type, status, owner, agentId }
   * @returns {Factory[]}
   */
  function list(filters = {}) {
    let results = factories;
    if (filters.type) results = results.filter(f => f.type === filters.type);
    if (filters.status) results = results.filter(f => f.status === filters.status);
    if (filters.owner) results = results.filter(f => f.owner === filters.owner);
    if (filters.agentId) results = results.filter(f => f.agents.includes(filters.agentId));
    return results.map(copy).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * Update a factory by id (merge patch). id/createdAt are immutable.
   * @param {string} id
   * @param {object} patch
   * @returns {Promise<Factory|null>}
   */
  async function update(id, patch) {
    const index = factories.findIndex(f => f.id === id);
    if (index === -1) return null;
    validateInput(patch, false, false);
    const updated = {
      ...factories[index],
      ...normalizeFactory({ ...factories[index], ...patch }),
      id,
      updatedAt: Date.now()
    };
    factories[index] = updated;
    await save();
    return copy(updated);
  }

  /**
   * Delete a factory by id.
   * @param {string} id
   * @returns {Promise<boolean>}
   */
  async function destroy(id) {
    const index = factories.findIndex(f => f.id === id);
    if (index === -1) return false;
    factories.splice(index, 1);
    await save();
    return true;
  }

  /**
   * Replace the agents assigned to a factory (validated against roster).
   * @param {string} id
   * @param {string[]} agentIds
   * @returns {Promise<Factory|null>}
   */
  async function assignAgents(id, agentIds) {
    if (!Array.isArray(agentIds) || agentIds.some(a => typeof a !== 'string')) {
      throw new Error('agentIds must be an array of strings');
    }
    const index = factories.findIndex(f => f.id === id);
    if (index === -1) return null;
    for (const agentId of agentIds) {
      if (!knownAgentIds.has(agentId)) {
        throw new Error(`agent not found in agent roster: ${agentId}`);
      }
    }
    factories[index] = { ...factories[index], agents: [...agentIds], updatedAt: Date.now() };
    await save();
    return copy(factories[index]);
  }

  /**
   * Replace the workflow definitions linked to a factory.
   * @param {string} id
   * @param {string[]} workflowIds
   * @returns {Promise<Factory|null>}
   */
  async function linkWorkflows(id, workflowIds) {
    if (!Array.isArray(workflowIds) || workflowIds.some(w => typeof w !== 'string')) {
      throw new Error('workflowIds must be an array of strings');
    }
    const index = factories.findIndex(f => f.id === id);
    if (index === -1) return null;
    factories[index] = { ...factories[index], workflows: [...workflowIds], updatedAt: Date.now() };
    await save();
    return copy(factories[index]);
  }

  return {
    load,
    save,
    create,
    get,
    list,
    update,
    delete: destroy,
    assignAgents,
    linkWorkflows,
    FACTORY_TYPES,
    FACTORY_STATUSES,
    DEFAULT_FACTORY_STATUS
  };
}

export default { createFactoryStore, FACTORY_TYPES, FACTORY_STATUSES, DEFAULT_FACTORY_STATUS };
