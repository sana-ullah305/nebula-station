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
    assert.ok(families.includes('notebook'));
    assert.ok(families.includes('code'));
    assert.ok(families.includes('todo'));
    
    // Check tool count
    const allTools = freshRegistry.list();
    assert.ok(allTools.length >= 30); // At least 14 families worth
  });
});
