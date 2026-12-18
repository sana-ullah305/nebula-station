/**
 * @fileoverview Built-in tool family: code (compute:code capability — code_exec)
 * @license MIT
 */

export const family = 'code';

export const tools = [
  {
    name: 'code.run',
    description: 'Run code in sandbox',
    inputSchema: { type: 'object', properties: { language: { type: 'string' }, code: { type: 'string' } }, required: ['language', 'code'] },
    capability: 'compute:code',
    scope: 'execute',
    execute: async (args, ctx) => ctx?.code?.run?.(args.language, args.code, ctx) ?? `Code run`
  }
];

export default { family, tools };
