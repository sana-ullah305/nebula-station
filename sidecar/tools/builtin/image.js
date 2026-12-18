/**
 * @fileoverview Built-in tool family: image (studio capability)
 * @license MIT
 */

export const family = 'image';

export const tools = [
  {
    name: 'image_generate',
    description: 'Generate image',
    inputSchema: { type: 'object', properties: { prompt: { type: 'string' }, model: { type: 'string' } }, required: ['prompt'] },
    capability: 'studio',
    scope: 'execute',
    network: true,
    requiresConsent: true,
    execute: async (args, ctx) => ctx?.image?.generate?.(args.prompt, args.model, ctx) ?? `Generated image`
  },
  {
    name: 'image_analyze',
    description: 'Analyze image',
    inputSchema: { type: 'object', properties: { image: { type: 'string' }, prompt: { type: 'string' } }, required: ['image', 'prompt'] },
    capability: 'studio',
    scope: 'execute',
    network: true,
    execute: async (args, ctx) => ctx?.image?.analyze?.(args.image, args.prompt, ctx) ?? `Analyzed image`
  }
];

export default { family, tools };
