/**
 * @fileoverview Permissions tests
 * @license MIT
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createConsentBroker, createStandingGrantManager, dangerKey, isHardlinePath } from '../../permissions.js';
import { join } from 'path';
import { tmpdir } from 'os';

describe('Permissions', () => {
  const testRoot = join(tmpdir(), 'nebula-test-perms');
  
  describe('Consent Broker - 4-tier ladder', () => {
    let broker;
    
    before(() => {
      broker = createConsentBroker({
        workspaceRoot: testRoot,
        getFullAccess: () => false,
        askHuman: async () => false
      });
    });
    
    after(async () => {
      // Clear cache between tests
      broker.cache.clear();
    });
    
    it('should deny hardline paths (Tier 1)', async () => {
      const result = await broker.check('cabinet', 'write', { path: '.env' });
      assert.strictEqual(result.granted, false);
      assert.strictEqual(result.tier, 'hardline');
    });
    
    it('should allow with Full Access bypass (Tier 2)', async () => {
      const brokerWithBypass = createConsentBroker({
        workspaceRoot: testRoot,
        getFullAccess: () => true,
        askHuman: async () => false
      });
      
      const result = await brokerWithBypass.check('cabinet', 'write', { path: 'test.txt' });
      assert.strictEqual(result.granted, true);
      assert.strictEqual(result.tier, 'bypass');
    });
    
    it('should use cache (Tier 3)', async () => {
      await broker.grant('cabinet', 'write', false, 'session');
      
      const result = await broker.check('cabinet', 'write', { path: 'test.txt' });
      assert.strictEqual(result.granted, true);
      assert.strictEqual(result.tier, 'cache');
    });
    
    it('should auto-allow read-only (Tier 4)', async () => {
      // Use a fresh capability not in cache
      const result = await broker.check('notebook', 'read', { id: 'test' });
      assert.strictEqual(result.granted, true);
      assert.strictEqual(result.tier, 'resolve');
    });
    
    it('should deny mutations in autonomous mode (Tier 4)', async () => {
      // Use a fresh capability not in cache
      const result = await broker.check('notebook', 'write', { title: 'test', body: 'test' });
      assert.strictEqual(result.granted, false);
      assert.strictEqual(result.tier, 'resolve');
    });
  });
  
  describe('Standing Grants', () => {
    let manager;
    
    before(async () => {
      manager = createStandingGrantManager({ workspaceRoot: testRoot });
      await manager.load();
    });
    
    it('should grant from curated catalog', async () => {
      const result = await manager.grant('cabinet', 'write', 'commander');
      assert.strictEqual(result, true);
      assert.strictEqual(manager.has('cabinet', 'write'), true);
    });
    
    it('should reject non-catalog grants', async () => {
      await assert.rejects(
        manager.grant('dish:web', 'execute', 'commander'),
        /Not in curated catalog/
      );
    });
    
    it('should revoke grants', async () => {
      await manager.grant('cabinet', 'write', 'commander');
      await manager.revoke('cabinet', 'write');
      assert.strictEqual(manager.has('cabinet', 'write'), false);
    });
  });
  
  describe('Hardline Paths', () => {
    it('should detect hardline paths', () => {
      assert.strictEqual(isHardlinePath('.env'), true);
      assert.strictEqual(isHardlinePath('.git/config'), true);
      assert.strictEqual(isHardlinePath('project/.env'), true);
      assert.strictEqual(isHardlinePath('normal.txt'), false);
      assert.strictEqual(isHardlinePath('src/index.js'), false);
    });
  });
  
  describe('Danger Key', () => {
    it('should generate consistent danger keys', () => {
      assert.strictEqual(dangerKey('cabinet', 'write'), 'cabinet:write');
      assert.strictEqual(dangerKey('dish:web', 'execute'), 'dish:web:execute');
    });
  });
});
