/**
 * @fileoverview Built-in tool family: notebook (memory capability)
 * @license MIT
 */

export const family = 'notebook';

export const tools = [
  {
    name: 'notebook.write',
    description: 'Write memory record',
    inputSchema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' }, scope: { type: 'string' } }, required: ['title', 'body'] },
    capability: 'memory',
    scope: 'write',
    execute: async (args, ctx) => ctx?.notebook?.write?.(args, ctx) ?? `Notebook write`
  },
  {
    name: 'notebook.read',
    description: 'Read memory record',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    capability: 'memory',
    scope: 'read',
    execute: async (args, ctx) => ctx?.notebook?.read?.(args.id, ctx) ?? `Notebook read`
  },
  {
    name: 'notebook.feedback',
    description: 'Add feedback to record',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, feedback: { type: 'string' } }, required: ['id', 'feedback'] },
    capability: 'memory',
    scope: 'write',
    execute: async (args, ctx) => ctx?.notebook?.feedback?.(args.id, args.feedback, ctx) ?? `Feedback`
  }
];

export default { family, tools };
