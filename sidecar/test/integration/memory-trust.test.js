/**
 * @fileoverview Memory Core + Trust Math Integration Tests
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createMemCore, MEMORY_KINDS } from '../../memcore.js';
import { tmpdir } from 'os';
import { join } from 'path';

describe('Memory Core + Trust Math Integration', () => {
  let mem;
  let testRoot;

  before(async () => {
    testRoot = join(tmpdir(), 'nebula-test-memory-integration');
    mem = createMemCore({ workspaceRoot: testRoot });
    await mem.load();
  });

  after(async () => {
    // Cleanup
  });

  it('should write and read records with trust initialization', async () => {
    const record = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'Test Fact',
      body: 'The sky is blue',
      scope: 'global',
      origin: 'commander',
      statedBy: 'agent-1'
    });
    
    assert.ok(record.id);
    assert.strictEqual(record.trust, 0.5); // Default trust
    assert.strictEqual(record.useCount, 0);
    assert.strictEqual(record.kind, MEMORY_KINDS.FACT);
    assert.strictEqual(record.origin, 'commander');
    
    const read = await mem.read(record.id);
    assert.deepStrictEqual(read, record);
    assert.strictEqual(read.useCount, 1); // Incremented on read
  });

  it('should update trust with positive feedback', async () => {
    const record = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'Trust Test',
      body: 'Initial',
      scope: 'global',
      origin: 'api'
    });
    
    const initialTrust = record.trust;
    const updated = await mem.feedback(record.id, 'Good info', 1.0);
    
    assert.ok(updated.trust > initialTrust);
    assert.ok(updated.trust <= 1.0);
    assert.ok(updated.history.length >= 2);
    assert.strictEqual(updated.history[updated.history.length - 1].delta, 1.0);
  });

  it('should update trust with negative feedback', async () => {
    const record = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'Negative Trust Test',
      body: 'Initial',
      scope: 'global',
      origin: 'api'
    });
    
    const initialTrust = record.trust;
    const updated = await mem.feedback(record.id, 'Bad info', -1.0);
    
    assert.ok(updated.trust < initialTrust);
    assert.ok(updated.trust >= 0.0);
  });

  it('should decay trust over time', () => {
    const trust = 1.0;
    // 30 days in milliseconds
    const decayed = mem.decayTrust(trust, 30 * 24 * 60 * 60 * 1000);
    
    assert.ok(Math.abs(decayed - 0.5) < 0.01);
  });

  it('should clamp trust between 0 and 1', () => {
    assert.strictEqual(mem.nextTrust(0.9, 1.0), 1.0);
    assert.strictEqual(mem.nextTrust(0.1, -1.0), 0.0);
    assert.strictEqual(mem.nextTrust(0.5, 0.0), 0.5);
    assert.strictEqual(mem.nextTrust(0.0, -1.0), 0.0);
    assert.strictEqual(mem.nextTrust(1.0, 1.0), 1.0);
  });

  it('should search records by query, kind, and scope', async () => {
    // Clear existing records
    const all = mem.list();
    for (const r of all) {
      await mem.deleteRecord(r.id);
    }
    
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Apple', body: 'Red fruit', scope: 'global', origin: 'commander' });
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Banana', body: 'Yellow fruit', scope: 'global', origin: 'commander' });
    await mem.write({ kind: MEMORY_KINDS.PROCEDURE, title: 'Cook', body: 'Recipe for apple pie', scope: 'project', origin: 'api' });
    
    const results = await mem.search({ query: 'fruit', limit: 10 });
    assert.strictEqual(results.length, 2);
    
    const byKind = await mem.search({ kind: MEMORY_KINDS.PROCEDURE });
    assert.strictEqual(byKind.length, 1);
    
    const byScope = await mem.search({ scope: 'project' });
    assert.strictEqual(byScope.length, 1);
    
    const byOrigin = await mem.search({ origin: 'api' });
    assert.strictEqual(byOrigin.length, 1);
  });

  it('should detect near-duplicates', async () => {
    // Clear existing
    const all = mem.list();
    for (const r of all) await mem.deleteRecord(r.id);
    
    await mem.write({ 
      kind: MEMORY_KINDS.FACT, 
      title: 'Capital of France', 
      body: 'Paris is the capital city of France', 
      scope: 'global', 
      origin: 'commander' 
    });
    
    const dupe = await mem.findNearDupe('France Capital', 'Paris is the capital of France', 0.7);
    assert.ok(dupe);
    assert.strictEqual(dupe.title, 'Capital of France');
  });

  it('should track provenance correctly', () => {
    assert.strictEqual(mem.originOf('cmdr-123'), 'commander');
    assert.strictEqual(mem.originOf('api-456'), 'api');
    assert.strictEqual(mem.originOf('chan-telegram'), 'channel');
    assert.strictEqual(mem.originOf('night-shift'), 'nightshift');
    assert.strictEqual(mem.originOf('sched-cron'), 'schedule');
    assert.strictEqual(mem.originOf('unknown'), 'api');
  });

  it('should list and delete records', async () => {
    // Clear existing
    const all = mem.list();
    for (const r of all) await mem.deleteRecord(r.id);
    
    const record = await mem.write({ kind: MEMORY_KINDS.FACT, title: 'To Delete', body: 'Delete me', scope: 'global', origin: 'commander' });
    assert.strictEqual(mem.list().length, 1);
    
    await mem.deleteRecord(record.id);
    assert.strictEqual(mem.list().length, 0);
  });

  it('should persist records across restarts', async () => {
    // Clear existing
    const all = mem.list();
    for (const r of all) await mem.deleteRecord(r.id);
    
    const record = await mem.write({
      kind: MEMORY_KINDS.PROCEDURE,
      title: 'Persistent Procedure',
      body: 'Step 1: Do this. Step 2: Do that.',
      scope: 'global',
      origin: 'commander'
    });
    
    // Create new memory core instance (simulating restart)
    const mem2 = createMemCore({ workspaceRoot: testRoot });
    await mem2.load();
    
    const records = mem2.list();
    assert.ok(records.length >= 1);
    
    const found = records.find(r => r.title === 'Persistent Procedure');
    assert.ok(found);
    assert.strictEqual(found.body, 'Step 1: Do this. Step 2: Do that.');
  });

  it('should handle large datasets efficiently', async () => {
    // Clear existing
    const all = mem.list();
    for (const r of all) await mem.deleteRecord(r.id);
    
    // Write 100 records
    const promises = [];
    for (let i = 0; i < 100; i++) {
      promises.push(mem.write({
        kind: MEMORY_KINDS.FACT,
        title: `Fact ${i}`,
        body: `This is fact number ${i} with some content`,
        scope: i % 2 === 0 ? 'global' : 'project',
        origin: i % 3 === 0 ? 'commander' : 'api'
      }));
    }
    
    await Promise.all(promises);
    
    // Search should still be fast
    const start = Date.now();
    const results = await mem.search({ query: 'fact number 50', limit: 10 });
    const elapsed = Date.now() - start;
    
    assert.ok(results.length >= 1);
    assert.ok(elapsed < 1000); // Should complete in under 1 second
  });
});
