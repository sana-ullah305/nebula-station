/**
 * @fileoverview Built-in tool family: recall (memory capability)
 * @license MIT
 */

export const family = 'recall';

export const tools = [
  {
    name: 'recall_conversation',
    description: 'Recall past conversation',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, streamId: { type: 'string' } }, required: ['query'] },
    capability: 'memory',
    scope: 'read',
    execute: async (args, ctx) => ctx?.recall?.search?.(args.query, args.streamId, ctx) ?? `Recall: ${args.query}`
  }
];

export default { family, tools };
