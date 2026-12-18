/**
 * @fileoverview Persistence tests
 * @license MIT
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { atomicWrite, atomicRead, ensureDir, exists } from '../../persistence.js';
import { join } from 'path';
import { tmpdir } from 'os';

describe('Persistence', () => {
  const testDir = join(tmpdir(), 'nebula-test-persistence');
  
  before(async () => {
    await ensureDir(testDir);
  });
  
  after(async () => {
    // Cleanup
  });
  
  it('should write and read JSON atomically', async () => {
    const filePath = join(testDir, 'test.json');
    const data = { foo: 'bar', num: 42, arr: [1, 2, 3] };
    
    await atomicWrite(filePath, data);
    const read = await atomicRead(filePath);
    
    assert.deepStrictEqual(read, data);
  });
  
  it('should create backup on overwrite', async () => {
    const filePath = join(testDir, 'backup-test.json');
    
    await atomicWrite(filePath, { version: 1 });
    await atomicWrite(filePath, { version: 2 });
    
    const current = await atomicRead(filePath);
    assert.strictEqual(current.version, 2);
    
    const backup = await atomicRead(filePath + '.bak');
    assert.strictEqual(backup.version, 1);
  });
  
  it('should fallback to .bak on corrupt main file', async () => {
    const filePath = join(testDir, 'corrupt-test.json');
    
    // Write twice to create backup
    await atomicWrite(filePath, { good: true, version: 1 });
    await atomicWrite(filePath, { good: true, version: 2 });
    
    // Corrupt main file
    const fs = await import('fs');
    fs.writeFileSync(filePath, 'not json');
    
    const read = await atomicRead(filePath, { fallback: true });
    assert.deepStrictEqual(read, { good: true, version: 1 });
  });
  
  it('should return default value for missing file', async () => {
    const filePath = join(testDir, 'missing.json');
    const read = await atomicRead(filePath, { default: 'value' });
    assert.deepStrictEqual(read, { default: 'value' });
  });
  
  it('should ensure directory exists', async () => {
    const newDir = join(testDir, 'nested', 'deep', 'dir');
    await ensureDir(newDir);
    
    const existsResult = await exists(newDir);
    assert.strictEqual(existsResult, true);
  });
});
