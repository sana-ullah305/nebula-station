/**
 * @fileoverview Tool Registry tests
 * @license MIT
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { makeRegistry, registerBuiltinFamilies } from '../../tools/registry.js';

describe('Tool Registry', () => {
  let registry;
  
  before(() => {
    registry = makeRegistry();
  });
  
  it('should register and retrieve tools', () => {
    const tool = {
      name: 'test.tool',
      description: 'Test tool',
      inputSchema: { type: 'object', properties: { arg: { type: 'string' } }, required: ['arg'] },
      execute: async (args) => `Executed: ${args.arg}`
    };
    
    registry.register(tool);
    const retrieved = registry.get('test.tool');
    
    assert.deepStrictEqual(retrieved, tool);
  });
  
  it('should reject duplicate registration', () => {
    const tool = { name: 'dup', description: 'd', inputSchema: {}, execute: async () => {} };
    registry.register(tool);
    assert.throws(() => registry.register(tool), /already registered/);
  });
  
  it('should list all tools', () => {
    const list = registry.list();
    assert.ok(Array.isArray(list));
    assert.ok(list.length >= 1);
  });
  
  it('should provide wire format', () => {
    const wire = registry.wireFormat();
    assert.ok(Array.isArray(wire));
    assert.ok(wire.every(t => t.name && t.description && t.parameters));
  });
  
  it('should dispatch tool calls', async () => {
    registry.register({
      name: 'echo',
      description: 'Echo',
      inputSchema: { type: 'object', properties: { msg: { type: 'string' } }, required: ['msg'] },
      execute: async (args) => args.msg
    });
    
    const result = await registry.dispatch(
      { id: 'call-1', name: 'echo', arguments: { msg: 'hello' } },
      { emit: () => {} }
    );
    
    assert.strictEqual(result.toolCallId, 'call-1');
    assert.strictEqual(result.result, 'hello');
    assert.strictEqual(result.isError, false);
  });
  
  it('should handle unknown tools gracefully', async () => {
    const result = await registry.dispatch(
      { id: 'call-2', name: 'unknown', arguments: {} },
      { emit: () => {} }
    );
    
    assert.strictEqual(result.isError, true);
    assert.ok(result.result.error.includes('Unknown tool'));
  });
  
  it('should validate arguments against schema', async () => {
    registry.register({
      name: 'strict',
      description: 'Strict args',
      inputSchema: { type: 'object', properties: { required: { type: 'string' } }, required: ['required'] },
      execute: async (args) => args.required
    });
    
    const result = await registry.dispatch(
      { id: 'call-3', name: 'strict', arguments: {} },
      { emit: () => {} }
    );
    
    assert.strictEqual(result.isError, true);
    assert.ok(result.result.error.includes('Invalid arguments'));
  });
  
  it('should register builtin families', async () => {
    const freshRegistry = makeRegistry();
    await registerBuiltinFamilies(freshRegistry, {});
    
    const families = freshRegistry.families;
    assert.ok(families.includes('fs'));
    assert.ok(families.includes('web'));
    assert.ok(families.includes('browser'));
    assert.ok(families.includes('notebook'));
    assert.ok(families.includes('code'));
    assert.ok(families.includes('todo'));
    assert.ok(families.includes('computer'));
    assert.ok(families.includes('desktop'));
    assert.ok(families.includes('recall'));
    assert.ok(families.includes('skills'));
    assert.ok(families.includes('image'));
    assert.ok(families.includes('voice'));
    assert.ok(families.includes('connectors'));
    assert.ok(families.includes('deliverable'));
    assert.ok(families.includes('mcp'), 'MCP family must be registered');

    // Check tool count: 14 families + mcp control tools + tool.search
    const allTools = freshRegistry.list();
    assert.ok(allTools.length >= 34);
  });

  it('should enforce consent gate before executing a tool', async () => {
    let executed = false;
    registry.register({
      name: 'consent.spy',
      description: 'Consent spy',
      inputSchema: { type: 'object', properties: {} },
      requiresConsent: true,
      execute: async () => { executed = true; return 'ran'; }
    });

    const result = await registry.dispatch(
      { id: 'call-consent', name: 'consent.spy', arguments: {} },
      { emit: () => {}, consent: async () => false, canUse: () => true }
    );

    assert.strictEqual(executed, false, 'execute must not run when consent is denied');
    assert.strictEqual(result.isError, true);
    assert.ok(result.result.error.includes('Consent denied'));
  });

  it('should execute when consent is granted', async () => {
    let executed = false;
    registry.register({
      name: 'consent.allow',
      description: 'Consent allow spy',
      inputSchema: { type: 'object', properties: {} },
      requiresConsent: true,
      execute: async () => { executed = true; return 'ran'; }
    });

    const result = await registry.dispatch(
      { id: 'call-allow', name: 'consent.allow', arguments: {} },
      { emit: () => {}, consent: async () => true, canUse: () => true }
    );

    assert.strictEqual(executed, true);
    assert.strictEqual(result.isError, false);
    assert.strictEqual(result.result, 'ran');
  });

  it('should enforce capability gate before executing a tool', async () => {
    let executed = false;
    registry.register({
      name: 'cap.spy',
      description: 'Capability spy',
      inputSchema: { type: 'object', properties: {} },
      capability: 'cabinet',
      scope: 'write',
      execute: async () => { executed = true; return 'ran'; }
    });

    const result = await registry.dispatch(
      { id: 'call-cap', name: 'cap.spy', arguments: {} },
      { emit: () => {}, consent: async () => true, canUse: () => false }
    );

    assert.strictEqual(executed, false, 'execute must not run when capability is denied');
    assert.strictEqual(result.isError, true);
    assert.ok(result.result.error.includes('Capability denied'));
  });

  it('should dispatch mcp.list_servers through the mcp family', async () => {
    const mcp = {
      listServers: () => [{ id: 'srv-1', name: 'test-server', transport: 'stdio', connected: true, toolCount: 0 }]
    };
    const mcpRegistry = makeRegistry();
    await registerBuiltinFamilies(mcpRegistry, { mcp });

    const result = await mcpRegistry.dispatch(
      { id: 'call-mcp', name: 'mcp.list_servers', arguments: {} },
      { emit: () => {}, consent: async () => true, canUse: () => true }
    );

    assert.strictEqual(result.isError, false);
    const servers = JSON.parse(result.result);
    assert.ok(Array.isArray(servers));
    assert.strictEqual(servers[0].id, 'srv-1');
  });

  it('should route mcp.call through the MCP manager', async () => {
    const calls = [];
    const mcp = {
      listServers: () => [],
      callTool: async (serverId, toolName, args) => {
        calls.push({ serverId, toolName, args });
        return { result: `ok:${toolName}` };
      }
    };
    const mcpRegistry = makeRegistry();
    await registerBuiltinFamilies(mcpRegistry, { mcp });

    const result = await mcpRegistry.dispatch(
      { id: 'call-mcp-call', name: 'mcp.call', arguments: { serverId: 'srv-1', toolName: 'get_time', args: { tz: 'UTC' } } },
      { emit: () => {}, consent: async () => true, canUse: () => true }
    );

    assert.strictEqual(result.isError, false);
    assert.deepStrictEqual(calls, [{ serverId: 'srv-1', toolName: 'get_time', args: { tz: 'UTC' } }]);
    assert.ok(String(result.result).includes('get_time'));
  });

  it('should deny mcp.call when consent is denied', async () => {
    const mcp = { listServers: () => [], callTool: async () => { throw new Error('must not execute'); } };
    const mcpRegistry = makeRegistry();
    await registerBuiltinFamilies(mcpRegistry, { mcp });

    const result = await mcpRegistry.dispatch(
      { id: 'call-mcp-deny', name: 'mcp.call', arguments: { serverId: 'srv-1', toolName: 'get_time' } },
      { emit: () => {}, consent: async () => false, canUse: () => true }
    );

    assert.strictEqual(result.isError, true);
    assert.ok(result.result.error.includes('Consent denied'));
  });
});
