/**
 * @fileoverview Built-in tool family: fs (filesystem — cabinet capability)
 * @license MIT
 */

export const family = 'fs';

export const tools = [
  {
    name: 'fs.read',
    description: 'Read a file',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    capability: 'cabinet',
    scope: 'read',
    execute: async (args, ctx) => ctx?.fs?.read?.(args.path, ctx) ?? `Read ${args.path}`
  },
  {
    name: 'fs.write',
    description: 'Write a file',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    capability: 'cabinet',
    scope: 'write',
    requiresConsent: true,
    execute: async (args, ctx) => ctx?.fs?.write?.(args.path, args.content, ctx) ?? `Wrote ${args.path}`
  },
  {
    name: 'fs.list',
    description: 'List directory',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    capability: 'cabinet',
    scope: 'read',
    execute: async (args, ctx) => ctx?.fs?.list?.(args.path, ctx) ?? `Listed ${args.path}`
  },
  {
    name: 'fs.search',
    description: 'Search files',
    inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' } }, required: ['pattern'] },
    capability: 'cabinet',
    scope: 'read',
    execute: async (args, ctx) => ctx?.fs?.search?.(args.pattern, args.path, ctx) ?? `Searched ${args.pattern}`
  },
  {
    name: 'fs.append',
    description: 'Append to file',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    capability: 'cabinet',
    scope: 'write',
    requiresConsent: true,
    execute: async (args, ctx) => ctx?.fs?.append?.(args.path, args.content, ctx) ?? `Appended ${args.path}`
  },
  {
    name: 'fs.edit',
    description: 'Edit file (string replace)',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, oldText: { type: 'string' }, newText: { type: 'string' } }, required: ['path', 'oldText', 'newText'] },
    capability: 'cabinet',
    scope: 'write',
    requiresConsent: true,
    execute: async (args, ctx) => ctx?.fs?.edit?.(args.path, args.oldText, args.newText, ctx) ?? `Edited ${args.path}`
  },
  {
    name: 'fs.patch',
    description: 'Apply unified diff patch',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, patch: { type: 'string' } }, required: ['path', 'patch'] },
    capability: 'cabinet',
    scope: 'write',
    requiresConsent: true,
    execute: async (args, ctx) => ctx?.fs?.patch?.(args.path, args.patch, ctx) ?? `Patched ${args.path}`
  }
];

export default { family, tools };
