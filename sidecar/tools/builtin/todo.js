/**
 * @fileoverview Built-in tool family: todo (compute:taskplan capability)
 * @license MIT
 */

export const family = 'todo';

export const tools = [
  {
    name: 'todo',
    description: 'Manage todo list',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'update', 'complete', 'list', 'remove'] }, id: { type: 'string' }, title: { type: 'string' }, status: { type: 'string' } }, required: ['action'] },
    capability: 'compute:taskplan',
    scope: 'execute',
    execute: async (args, ctx) => ctx?.todo?.manage?.(args, ctx) ?? `Todo ${args.action}`
  }
];

export default { family, tools };
