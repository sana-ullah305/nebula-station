/**
 * @fileoverview Skills System — Bundled recipes, skill management
 * @license MIT
 */

import { atomicRead, atomicWrite } from '../persistence.js';
import { join } from 'path';

/**
 * Skill definition
 * @typedef {object} Skill
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {Array<{tool: string, args: object, description: string}>} steps
 * @property {string[]} requiredCapabilities
 * @property {string} [category]
 */

/**
 * Create skills store
 * @param {object} options
 * @param {string} options.workspaceRoot
 * @returns {object}
 */
export function createSkillsStore(options) {
  const { workspaceRoot } = options;
  const skillsPath = join(workspaceRoot, 'skill.json');
  
  let skills = new Map(); // id -> Skill
  
  async function load() {
    try {
      const data = await atomicRead(skillsPath, { skills: [] });
      skills = new Map(data.skills.map(s => [s.id, s]));
    } catch {
      skills = new Map();
    }
  }
  
  async function save() {
    await atomicWrite(skillsPath, { skills: Array.from(skills.values()) });
  }
  
  async function write(skill) {
    const newSkill = { ...skill, id: skill.id || `skill-${Date.now()}` };
    skills.set(newSkill.id, newSkill);
    await save();
    return newSkill;
  }
  
  async function read(id) {
    return skills.get(id) || null;
  }
  
  async function list() {
    return Array.from(skills.values());
  }
  
  async function remove(id) {
    skills.delete(id);
    await save();
  }
  
  // Built-in skills catalog
  const BUILTIN_SKILLS = {
    'web-research': {
      name: 'web-research',
      description: 'Research a topic using web search and fetch',
      steps: [
        { tool: 'web_search', args: { query: '{{topic}}', count: 5 }, description: 'Search for topic' },
        { tool: 'web_fetch', args: { url: '{{result.0.url}}' }, description: 'Fetch top result' }
      ],
      requiredCapabilities: ['dish:web']
    },
    'plan': {
      name: 'plan',
      description: 'Create a structured plan for a goal',
      steps: [
        { tool: 'notebook.write', args: { title: 'Plan: {{goal}}', body: '{{plan}}', scope: 'stream' }, description: 'Save plan' }
      ],
      requiredCapabilities: ['memory']
    },
    'humanizer': {
      name: 'humanizer',
      description: 'Rewrite text to sound more natural',
      steps: [
        { tool: 'notebook.write', args: { title: 'Humanized: {{title}}', body: '{{humanized}}', scope: 'stream' }, description: 'Save humanized version' }
      ],
      requiredCapabilities: ['memory']
    },
    'systematic-debugging': {
      name: 'systematic-debugging',
      description: 'Systematic debugging approach',
      steps: [
        { tool: 'code.run', args: { language: 'python', code: '{{repro_code}}' }, description: 'Reproduce issue' },
        { tool: 'notebook.write', args: { title: 'Debug: {{issue}}', body: '{{analysis}}', scope: 'stream' }, description: 'Document findings' }
      ],
      requiredCapabilities: ['compute:code', 'memory']
    }
  };
  
  async function loadBuiltins() {
    for (const [id, skill] of Object.entries(BUILTIN_SKILLS)) {
      if (!skills.has(id)) {
        skills.set(id, { ...skill, id, builtin: true });
      }
    }
    await save();
  }
  
  return { load, save, write, read, list, remove, loadBuiltins, BUILTIN_SKILLS };
}

export default { createSkillsStore };
