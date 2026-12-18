/**
 * @fileoverview Built-in tool family: skills (memory capability)
 * @license MIT
 */

export const family = 'skills';

export const tools = [
  {
    name: 'skill.write',
    description: 'Save a skill',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, steps: { type: 'array' } }, required: ['name', 'steps'] },
    capability: 'memory',
    scope: 'write',
    execute: async (args, ctx) => ctx?.skills?.write?.(args, ctx) ?? `Skill saved`
  },
  {
    name: 'skill.list',
    description: 'List skills',
    inputSchema: { type: 'object', properties: {} },
    capability: 'memory',
    scope: 'read',
    execute: async (args, ctx) => ctx?.skills?.list?.(ctx) ?? `Skills listed`
  }
];

export default { family, tools };
