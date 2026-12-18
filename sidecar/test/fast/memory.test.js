/**
 * @fileoverview Memory Core tests
 * @license MIT
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { createMemCore, MEMORY_KINDS } from '../../memcore.js';
import { join } from 'path';
import { tmpdir } from 'os';

describe('Memory Core (Cortex M-mem.6)', () => {
  const testRoot = join(tmpdir(), 'nebula-test-memory');
  let mem;
  
  before(async () => {
    mem = createMemCore({ workspaceRoot: testRoot });
    await mem.load();
  });
  
  it('should write and read records', async () => {
    const record = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'Test Fact',
      body: 'The sky is blue',
      scope: 'global',
      origin: 'commander',
      statedBy: 'agent-1'
    });
    
    assert.ok(record.id);
    assert.strictEqual(record.trust, 0.5);
    assert.strictEqual(record.useCount, 0);
    
    const read = await mem.read(record.id);
    assert.deepStrictEqual(read, record);
    assert.strictEqual(read.useCount, 1);
  });
  
  it('should update trust with feedback', async () => {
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
    assert.ok(updated.history.length >= 2);
  });
  
  it('should decay trust over time', () => {
    const trust = 1.0;
    const decayed = mem.decayTrust(trust, 30 * 24 * 60 * 60 * 1000);
    
    assert.ok(Math.abs(decayed - 0.5) < 0.01);
  });
  
  it('should clamp trust between 0 and 1', () => {
    assert.strictEqual(mem.nextTrust(0.9, 1.0), 1.0);
    assert.strictEqual(mem.nextTrust(0.1, -1.0), 0.0);
    assert.strictEqual(mem.nextTrust(0.5, 0.0), 0.5);
  });
  
  it('should search records', async () => {
    // Clear existing records
    const all = mem.list();
    for (const r of all) {
      await mem.deleteRecord(r.id);
    }
    
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Apple', body: 'Red fruit', scope: 'global', origin: 'commander' });
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Banana', body: 'Yellow fruit', scope: 'global', origin: 'commander' });
    await mem.write({ kind: MEMORY_KINDS.PROCEDURE, title: 'Cook', body: 'Recipe', scope: 'project', origin: 'api' });
    
    const results = await mem.search({ query: 'fruit', limit: 10 });
    assert.strictEqual(results.length, 2);
    
    const byKind = await mem.search({ kind: MEMORY_KINDS.PROCEDURE });
    assert.strictEqual(byKind.length, 1);
    
    const byScope = await mem.search({ scope: 'project' });
    assert.strictEqual(byScope.length, 1);
  });
  
  it('should detect near-duplicates', async () => {
    // Clear existing
    const all = mem.list();
    for (const r of all) await mem.deleteRecord(r.id);
    
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Capital of France', body: 'Paris is the capital city of France', scope: 'global', origin: 'commander' });
    
    const dupe = await mem.findNearDupe('France Capital', 'Paris is the capital of France', 0.7);
    assert.ok(dupe);
    assert.strictEqual(dupe.title, 'Capital of France');
  });
  
  it('should track provenance', () => {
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

  it('should track provenance fields on written records', async () => {
    const now = Date.now();
    const record = await mem.write({
      kind: MEMORY_KINDS.DECISION,
      title: 'Provenance Test',
      body: 'A decision with full provenance',
      scope: 'project',
      origin: 'commander',
      statedBy: 'agent-owner',
      sourceRunId: 'cmdr-run-001'
    });
    
    assert.strictEqual(record.statedBy, 'agent-owner');
    assert.strictEqual(record.origin, 'commander');
    assert.strictEqual(record.sourceRunId, 'cmdr-run-001');
    assert.ok(record.createdAt > 0);
    assert.ok(record.createdAt >= now - 1000); // Within 1 second of test start
    assert.strictEqual(record.trust, 0.5); // Default neutral confidence
    assert.strictEqual(record.kind, MEMORY_KINDS.DECISION);
    assert.strictEqual(record.scope, 'project');
  });

  it('should filter records by scope (department/project groundwork)', async () => {
    // Clear existing
    const all = mem.list();
    for (const r of all) await mem.deleteRecord(r.id);
    
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Dept Fact', body: 'Department scope', scope: 'department', origin: 'commander', statedBy: 'agent-ultrod' });
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Project Fact', body: 'Project scope', scope: 'project', origin: 'api', statedBy: 'agent-nova' });
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Global Fact', body: 'Global scope', scope: 'global', origin: 'commander' });
    
    const deptResults = await mem.search({ scope: 'department' });
    assert.strictEqual(deptResults.length, 1);
    assert.strictEqual(deptResults[0].title, 'Dept Fact');
    
    const projectResults = await mem.search({ scope: 'project' });
    assert.strictEqual(projectResults.length, 1);
    assert.strictEqual(projectResults[0].title, 'Project Fact');
    
    const globalResults = await mem.search({ scope: 'global' });
    assert.strictEqual(globalResults.length, 1);
    assert.strictEqual(globalResults[0].title, 'Global Fact');
  });

  it('should track trust history with multiple feedback entries', async () => {
    const record = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'Trust History',
      body: 'Testing trust history',
      scope: 'global',
      origin: 'api'
    });
    
    assert.strictEqual(record.history.length, 1);
    assert.strictEqual(record.history[0].trust, 0.5);
    assert.strictEqual(record.history[0].reason, 'created');
    
    const updated1 = await mem.feedback(record.id, 'First feedback', 0.5);
    assert.strictEqual(updated1.history.length, 2);
    assert.ok(updated1.trust > 0.5);
    
    const updated2 = await mem.feedback(record.id, 'Second feedback', -0.5);
    assert.strictEqual(updated2.history.length, 3);
    assert.ok(updated2.trust >= 0 && updated2.trust <= 1);
    
    // Verify history entries have timestamps and reasons
    assert.ok(updated2.history[1].timestamp > 0);
    assert.strictEqual(updated2.history[1].reason, 'First feedback');
    assert.ok(updated2.history[2].timestamp > 0);
    assert.strictEqual(updated2.history[2].reason, 'Second feedback');
  });
});
