/**
 * @fileoverview Built-in tool family: deliverable (compute:deliverable capability)
 * @license MIT
 */

export const family = 'deliverable';

export const tools = [
  {
    name: 'deliverable_note',
    description: 'Create deliverable note',
    inputSchema: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' }, type: { type: 'string' } }, required: ['title', 'content'] },
    capability: 'compute:deliverable',
    scope: 'write',
    execute: async (args, ctx) => ctx?.deliverable?.note?.(args, ctx) ?? `Deliverable created`
  }
];

export default { family, tools };
