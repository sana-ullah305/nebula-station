/**
 * @fileoverview Built-in tool families entry point — 14 StarNet families + MCP
 * @license MIT
 */

import fsFamily from './fs.js';
import webFamily from './web.js';
import browserFamily from './browser.js';
import computerFamily from './computer.js';
import desktopFamily from './desktop.js';
import notebookFamily from './notebook.js';
import recallFamily from './recall.js';
import skillsFamily from './skills.js';
import imageFamily from './image.js';
import voiceFamily from './voice.js';
import connectorsFamily from './connectors.js';
import codeFamily from './code.js';
import todoFamily from './todo.js';
import deliverableFamily from './deliverable.js';
import mcpFamily, { registerMCPTools } from './mcp.js';

const FAMILIES = [
  fsFamily,
  webFamily,
  browserFamily,
  computerFamily,
  desktopFamily,
  notebookFamily,
  recallFamily,
  skillsFamily,
  imageFamily,
  voiceFamily,
  connectorsFamily,
  codeFamily,
  todoFamily,
  deliverableFamily,
  mcpFamily
];

/**
 * Register all built-in tool families into a registry.
 * Dependencies (fs, web, browser, ..., mcp) are injected into the tool
 * execution context; missing dependencies fall back to stub implementations.
 * @param {object} registry - Tool registry (makeRegistry())
 * @param {object} [dependencies] - Injected family implementations
 * @returns {void}
 */
export async function registerBuiltinFamilies(registry, dependencies = {}) {
  const deps = { ...dependencies };

  for (const mod of FAMILIES) {
    const tools = mod.tools.map((tool) => ({
      ...tool,
      execute: tool.execute
        ? async (args, ctx) => tool.execute(args, { ...ctx, ...deps })
        : tool.execute
    }));
    registry.registerFamily(mod.family, tools);
  }

  // Register tools from MCP servers already connected to the manager.
  if (deps.mcp) {
    registerMCPTools(registry, deps.mcp);
  }

  // Tool search (always available)
  registry.register({
    name: 'tool.search',
    description: 'Search available tools',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    capability: 'computer',
    scope: 'read',
    execute: async (args, ctx) => {
      const allTools = registry.list();
      const matches = allTools.filter((t) =>
        t.name.includes(args.query) || t.description.includes(args.query)
      );
      return matches.map((t) => ({ name: t.name, description: t.description, capability: t.capability }));
    }
  });
}

export { registerMCPTools };
