/**
 * @fileoverview Built-in tool family: computer (compute capability)
 * @license MIT
 */

export const family = 'computer';

export const tools = [
  {
    name: 'computer.screenshot',
    description: 'Take screenshot',
    inputSchema: { type: 'object', properties: { display: { type: 'number' } } },
    capability: 'compute',
    scope: 'execute',
    execute: async (args, ctx) => ctx?.computer?.screenshot?.(args.display, ctx) ?? `Screenshot`
  },
  {
    name: 'computer.click',
    description: 'Click at coordinates',
    inputSchema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
    capability: 'compute',
    scope: 'execute',
    requiresConsent: true,
    execute: async (args, ctx) => ctx?.computer?.click?.(args.x, args.y, ctx) ?? `Clicked ${args.x},${args.y}`
  }
];

export default { family, tools };
