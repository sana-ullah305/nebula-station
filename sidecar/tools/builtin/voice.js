/**
 * @fileoverview Built-in tool family: voice (studio capability)
 * @license MIT
 */

export const family = 'voice';

export const tools = [
  {
    name: 'voice_generate',
    description: 'Generate speech',
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, voice: { type: 'string' } }, required: ['text'] },
    capability: 'studio',
    scope: 'execute',
    network: true,
    execute: async (args, ctx) => ctx?.voice?.generate?.(args.text, args.voice, ctx) ?? `Generated speech`
  }
];

export default { family, tools };
