/**
 * @fileoverview Built-in tool family: browser (dish:web capability, deferred by default)
 * @license MIT
 */

export const family = 'browser';

export const tools = [
  {
    name: 'browser.navigate',
    description: 'Navigate to URL',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    capability: 'dish:web',
    scope: 'execute',
    network: true,
    deferred: true,
    execute: async (args, ctx) => ctx?.browser?.navigate?.(args.url, ctx) ?? `Navigated to ${args.url}`
  },
  {
    name: 'browser.snapshot',
    description: 'Take page snapshot',
    inputSchema: { type: 'object', properties: { selector: { type: 'string' } } },
    capability: 'dish:web',
    scope: 'read',
    network: true,
    deferred: true,
    execute: async (args, ctx) => ctx?.browser?.snapshot?.(args.selector, ctx) ?? `Snapshot`
  }
];

export default { family, tools };
