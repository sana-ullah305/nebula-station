/**
 * @fileoverview MCP Manager — HTTP+stdio, OAuth 2.1, auto-reconnect
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from '../ubus.js';

/**
 * MCP Server config
 * @typedef {object} MCPServerConfig
 * @property {string} id
 * @property {string} name
 * @property {string} transport - 'stdio'|'http'
 * @property {string} command - For stdio
 * @property {string[]} args - For stdio
 * @property {string} url - For HTTP
 * @property {object} env
 * @property {string} [oauthToken]
 */

/**
 * Create MCP manager
 * @param {UBus} [bus]
 * @param {object} [options]
 * @param {Function} [options.onTools] - (serverId, tools) => void, fired when a server's tools are discovered
 * @returns {object}
 */
export function createMCPManager(bus, options = {}) {
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const { onTools } = options;
  const servers = new Map(); // id -> { config, client, tools }
  const reconnectTimers = new Map();
  
  /**
   * Add server
   * @param {MCPServerConfig} config
   */
  async function addServer(config) {
    servers.set(config.id, { config, client: null, tools: [], connected: false });
    await connectServer(config.id);
  }
  
  /**
   * Remove server
   * @param {string} id
   */
  async function removeServer(id) {
    await disconnectServer(id);
    servers.delete(id);
  }
  
  /**
   * Connect to server
   * @param {string} id
   */
  async function connectServer(id) {
    const server = servers.get(id);
    if (!server) return;
    
    const { config } = server;
    
    try {
      if (config.transport === 'stdio') {
        // Spawn subprocess
        server.client = spawnMCPClient(config);
      } else if (config.transport === 'http') {
        // HTTP client
        server.client = createHTTPClient(config);
      }
      
      // Initialize
      await server.client.initialize();
      
      // List tools
      server.tools = await server.client.listTools();
      server.connected = true;
      
      // Notify registry so discovered MCP tools can be registered
      try {
        if (onTools) await onTools(id, server.tools);
      } catch (e) {
        emit(UBUS_EVENTS['system.error'], { stage: 'mcp.onTools', serverId: id, error: e.message });
      }
      
      emit(UBUS_EVENTS['mcp.connect'], { serverId: id, tools: server.tools.length });
      
      // Set up reconnect on disconnect
      server.client.on('close', () => {
        server.connected = false;
        scheduleReconnect(id);
      });
      
    } catch (e) {
      server.connected = false;
      scheduleReconnect(id);
      throw e;
    }
  }
  
  /**
   * Disconnect server
   * @param {string} id
   */
  async function disconnectServer(id) {
    const server = servers.get(id);
    if (server?.client) {
      await server.client.close();
      server.connected = false;
    }
    
    const timer = reconnectTimers.get(id);
    if (timer) clearTimeout(timer);
    
    emit(UBUS_EVENTS['mcp.disconnect'], { serverId: id });
  }
  
  /**
   * Schedule reconnect
   * @param {string} id
   */
  function scheduleReconnect(id) {
    const timer = setTimeout(() => connectServer(id), 5000);
    reconnectTimers.set(id, timer);
  }
  
  /**
   * Call tool on server
   * @param {string} serverId
   * @param {string} toolName
   * @param {object} args
   * @returns {Promise<any>}
   */
  async function callTool(serverId, toolName, args) {
    const server = servers.get(serverId);
    if (!server?.connected) throw new Error(`Server not connected: ${serverId}`);
    
    emit(UBUS_EVENTS['mcp.tool_call'], { serverId, toolName, args });
    return server.client.callTool(toolName, args);
  }
  
  /**
   * Get all tools from all servers (for agent projection)
   * @param {string[]} [serverIds]
   * @returns {Array<object>}
   */
  function getTools(serverIds) {
    const targets = serverIds || Array.from(servers.keys());
    const tools = [];
    
    for (const id of targets) {
      const server = servers.get(id);
      if (server?.connected) {
        for (const tool of server.tools) {
          tools.push({ ...tool, mcpServer: id });
        }
      }
    }
    
    return tools;
  }
  
  /**
   * List servers
   * @returns {Array<object>}
   */
  function listServers() {
    return Array.from(servers.entries()).map(([id, s]) => ({
      id,
      name: s.config.name,
      transport: s.config.transport,
      connected: s.connected,
      toolCount: s.tools.length
    }));
  }
  
  return { addServer, removeServer, connectServer, disconnectServer, callTool, getTools, listServers };
}

/**
 * Spawn MCP stdio client (stub)
 * @param {MCPServerConfig} config
 * @returns {object}
 */
function spawnMCPClient(config) {
  console.log(`[MCP] Would spawn: ${config.command} ${config.args?.join(' ')}`);
  return {
    async initialize() {},
    async listTools() { return []; },
    async callTool(name, args) { return { result: `MCP stub: ${name}` }; },
    async close() {},
    on(event, handler) {}
  };
}

/**
 * Create HTTP MCP client (stub)
 * @param {MCPServerConfig} config
 * @returns {object}
 */
function createHTTPClient(config) {
  console.log(`[MCP] Would connect HTTP: ${config.url}`);
  return {
    async initialize() {},
    async listTools() { return []; },
    async callTool(name, args) { return { result: `MCP HTTP stub: ${name}` }; },
    async close() {},
    on(event, handler) {}
  };
}

export default { createMCPManager };
