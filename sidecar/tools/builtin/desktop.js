/**
 * @fileoverview Built-in tool family: desktop (physical-input capability)
 * @license MIT
 */

export const family = 'desktop';

export const tools = [
  {
    name: 'desktop.window_list',
    description: 'List windows',
    inputSchema: { type: 'object', properties: {} },
    capability: 'physical-input',
    scope: 'read',
    execute: async (args, ctx) => ctx?.desktop?.windowList?.(ctx) ?? `Window list`
  }
];

export default { family, tools };
