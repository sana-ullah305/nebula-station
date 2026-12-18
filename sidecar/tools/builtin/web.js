/**
 * @fileoverview Built-in tool family: web (dish:web capability)
 * @license MIT
 */

export const family = 'web';

export const tools = [
  {
    name: 'web_search',
    description: 'Search the web',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, count: { type: 'number' } }, required: ['query'] },
    capability: 'dish:web',
    scope: 'execute',
    network: true,
    execute: async (args, ctx) => ctx?.web?.search?.(args.query, args.count, ctx) ?? `Searched: ${args.query}`
  },
  {
    name: 'web_fetch',
    description: 'Fetch a web page',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    capability: 'dish:web',
    scope: 'read',
    network: true,
    execute: async (args, ctx) => ctx?.web?.fetch?.(args.url, ctx) ?? `Fetched ${args.url}`
  },
  {
    name: 'web_request',
    description: 'Make HTTP request',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, method: { type: 'string' }, headers: { type: 'object' }, body: { type: 'string' } }, required: ['url'] },
    capability: 'dish:web',
    scope: 'execute',
    network: true,
    requiresConsent: true,
    execute: async (args, ctx) => ctx?.web?.request?.(args, ctx) ?? `Requested ${args.url}`
  }
];

export default { family, tools };
