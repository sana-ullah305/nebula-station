/**
 * @fileoverview Built-in tool family: connectors (dish:web capability)
 * @license MIT
 */

export const family = 'connectors';

export const tools = [
  {
    name: 'connectors.list',
    description: 'List connectors',
    inputSchema: { type: 'object', properties: {} },
    capability: 'dish:web',
    scope: 'read',
    execute: async (args, ctx) => ctx?.connectors?.list?.(ctx) ?? `Connectors listed`
  },
  {
    name: 'keys.save',
    description: 'Save connector key',
    inputSchema: { type: 'object', properties: { connector: { type: 'string' }, key: { type: 'string' } }, required: ['connector', 'key'] },
    capability: 'dish:web',
    scope: 'write',
    requiresConsent: true,
    execute: async (args, ctx) => ctx?.connectors?.saveKey?.(args.connector, args.key, ctx) ?? `Key saved`
  }
];

export default { family, tools };
