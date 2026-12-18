/**
 * @fileoverview Built-in tool family: mcp (MCP manager integration)
 * @license MIT
 */

export const family = 'mcp';

export const tools = [
  {
    name: 'mcp.list_servers',
    description: 'List connected MCP servers',
    inputSchema: { type: 'object', properties: {} },
    capability: 'mcp',
    scope: 'read',
    requiresConsent: false,
    execute: async (args, ctx) => ctx?.mcp?.listServers?.() ?? []
  },
  {
    name: 'mcp.add_server',
    description: 'Add and connect an MCP server (stdio or http)',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        transport: { type: 'string', enum: ['stdio', 'http'] },
        command: { type: 'string' },
        args: { type: 'array' },
        url: { type: 'string' },
        env: { type: 'object' },
        oauthToken: { type: 'string' }
      },
      required: ['id', 'name', 'transport']
    },
    capability: 'mcp',
    scope: 'write',
    network: true,
    requiresConsent: true,
    execute: async (args, ctx) => {
      await ctx?.mcp?.addServer?.(args);
      return `MCP server added: ${args.id}`;
    }
  },
  {
    name: 'mcp.remove_server',
    description: 'Disconnect and remove an MCP server',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    capability: 'mcp',
    scope: 'write',
    requiresConsent: true,
    execute: async (args, ctx) => {
      await ctx?.mcp?.removeServer?.(args.id);
      return `MCP server removed: ${args.id}`;
    }
  },
  {
    name: 'mcp.call',
    description: 'Call a tool on an MCP server',
    inputSchema: {
      type: 'object',
      properties: { serverId: { type: 'string' }, toolName: { type: 'string' }, args: { type: 'object' } },
      required: ['serverId', 'toolName']
    },
    capability: 'mcp',
    scope: 'execute',
    network: true,
    requiresConsent: true,
    execute: async (args, ctx) => ctx?.mcp?.callTool(args.serverId, args.toolName, args.args ?? {})
  }
];

/**
 * Register tools discovered from connected MCP servers as
 * `mcp.<serverId>.<toolName>` entries in the registry.
 * Called at registration (for already-connected servers) and whenever
 * a new server connects (via the manager onTools hook).
 * @param {object} registry - Tool registry
 * @param {object} mcpManager - MCP manager instance
 * @returns {Set<string>} names of newly registered tools
 */
export function registerMCPTools(registry, mcpManager) {
  const registered = new Set();
  for (const tool of mcpManager?.getTools?.() ?? []) {
    const name = `mcp.${tool.mcpServer}.${tool.name}`;
    if (registry.get(name)) continue;
    registry.register({
      name,
      family: 'mcp',
      description: tool.description || `MCP tool ${tool.name} on ${tool.mcpServer}`,
      inputSchema: tool.inputSchema || { type: 'object', properties: {} },
      capability: 'mcp',
      scope: 'execute',
      network: true,
      requiresConsent: true,
      execute: async (args) => mcpManager.callTool(tool.mcpServer, tool.name, args)
    });
    registered.add(name);
  }
  return registered;
}

export default { family, tools };
