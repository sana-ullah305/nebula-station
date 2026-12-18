/**
 * @fileoverview Tool Registry + Dispatch + Consent Gate Integration Tests
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { makeRegistry, registerBuiltinFamilies } from '../../tools/registry.js';
import { createConsentBroker } from '../../permissions.js';
import { tmpdir } from 'os';
import { join } from 'path';

describe('Tool Registry + Dispatch + Consent Gate Integration', () => {
  let registry;
  let consentBroker;
  let testRoot;

  before(async () => {
    testRoot = join(tmpdir(), 'nebula-test-tools-integration');
    
    registry = makeRegistry();
    await registerBuiltinFamilies(registry, {});
    
    consentBroker = createConsentBroker({
      workspaceRoot: testRoot,
      getFullAccess: () => false,
      askHuman: async () => false
    });
  });

  it('should register all builtin tool families', () => {
    const families = registry.families;
    assert.ok(Array.isArray(families));
    assert.ok(families.length > 0);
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
    assert.ok(families.includes('mcp'));
  });

  it('should dispatch tool calls through registry', async () => {
    const results = [];
    const emit = (type, payload) => results.push({ type, payload });
    
    // fs.list doesn't require consent (read-only)
    const result = await registry.dispatch(
      { id: 'call-1', name: 'fs.list', arguments: { path: '.' } },
      { emit, consent: async () => true, canUse: () => true }
    );
    
    assert.strictEqual(result.toolCallId, 'call-1');
    assert.strictEqual(result.isError, false);
  });

  it('should validate tool arguments against schema', async () => {
    const result = await registry.dispatch(
      { id: 'call-2', name: 'fs.read', arguments: {} },
      { emit: () => {}, consent: async () => true, canUse: () => true }
    );
    
    assert.strictEqual(result.isError, true);
    assert.ok(result.result.error.includes('Invalid arguments'));
  });

  it('should enforce consent gate for mutations', async () => {
    // fs.write requires consent and has capability cabinet/write
    const result = await registry.dispatch(
      { id: 'call-3', name: 'fs.write', arguments: { path: 'test.txt', content: 'hello' } },
      { 
        emit: () => {}, 
        consent: async () => false, // Deny consent
        canUse: () => true 
      }
    );
    
    assert.strictEqual(result.isError, true);
    assert.ok(result.result.error.includes('Consent denied'));
  });

  it('should allow read-only operations without consent denial', async () => {
    const result = await registry.dispatch(
      { id: 'call-4', name: 'fs.read', arguments: { path: 'package.json' } },
      { 
        emit: () => {}, 
        consent: async () => true,
        canUse: () => true 
      }
    );
    
    // fs.read might fail if file doesn't exist, but not due to consent
    if (result.isError) {
      assert.ok(!result.result.error.includes('Consent denied'));
      assert.ok(!result.result.error.includes('Capability denied'));
    }
  });

  it('should grant consent through broker', async () => {
    const result = await consentBroker.check('notebook', 'write', { title: 'test', body: 'test' });
    // In autonomous mode without full access, mutations are denied
    assert.strictEqual(result.granted, false);
  });

  it('should provide wire format for all tools', () => {
    const wire = registry.wireFormat();
    assert.ok(Array.isArray(wire));
    assert.ok(wire.length > 0);
    assert.ok(wire.every(t => t.name && t.description && t.parameters));
  });

  it('should handle unknown tools gracefully', async () => {
    const result = await registry.dispatch(
      { id: 'call-5', name: 'nonexistent.tool', arguments: {} },
      { emit: () => {}, consent: async () => true, canUse: () => true }
    );
    
    assert.strictEqual(result.isError, true);
    assert.ok(result.result.error.includes('Unknown tool'));
  });

  it('should track tool families correctly', () => {
    const tools = registry.list();
    const fsTools = tools.filter(t => t.name.startsWith('fs.'));
    const webTools = tools.filter(t => t.name.startsWith('web_') || t.name.startsWith('web.'));
    
    assert.ok(fsTools.length >= 4); // read, write, list, search, append, edit, patch
    assert.ok(webTools.length >= 3); // search, fetch, request
  });

  it('should have minimum tool count', () => {
    const tools = registry.list();
    assert.ok(tools.length >= 20); // At least 20 builtin tools
  });
});
