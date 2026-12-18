/**
 * @fileoverview Performance Tests - Concurrency & Memory Core
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createConcurrencyGate, createRunTable } from '../../sidecar/concurrency.js';
import { createUBus } from '../../sidecar/ubus.js';
import { createMemCore, MEMORY_KINDS } from '../../sidecar/memcore.js';
import { createTranscriptStore, ROW_KINDS } from '../../sidecar/transcriptstore.js';
import { tmpdir } from 'os';
import { join } from 'path';

describe('Performance - Concurrency Gate', () => {
  let gate;
  let bus;

  before(() => {
    bus = createUBus();
    gate = createConcurrencyGate({ globalMax: 100, perAgentMax: 10, bus });
  });

  after(() => {
    // Release all
    const usage = gate.getUsage();
    for (const [agentId, count] of Object.entries(usage.perAgent)) {
      for (let i = 0; i < count; i++) {
        try { gate.release(agentId); } catch {}
      }
    }
  });

  it('should handle N concurrent acquisitions efficiently', async () => {
    const agentCount = 50;
    const acquisitionsPerAgent = 2;
    const totalAcquisitions = agentCount * acquisitionsPerAgent;
    
    const start = Date.now();
    
    const promises = [];
    for (let i = 0; i < agentCount; i++) {
      for (let j = 0; j < acquisitionsPerAgent; j++) {
        promises.push(gate.acquire(`perf-agent-${i}`));
      }
    }
    
    const results = await Promise.all(promises);
    const elapsed = Date.now() - start;
    
    assert.strictEqual(results.length, totalAcquisitions);
    assert.ok(elapsed < 5000, `Should complete in <5s, took ${elapsed}ms`);
    
    // Cleanup
    for (const { release } of results) release();
  });

  it('should handle rapid acquire/release cycles', async () => {
    const cycles = 1000;
    const agentId = 'rapid-agent';
    
    const start = Date.now();
    
    for (let i = 0; i < cycles; i++) {
      const { release } = await gate.acquire(agentId);
      release();
    }
    
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 2000, `Should complete ${cycles} cycles in <2s, took ${elapsed}ms`);
  });

  it('should track usage accurately under load', async () => {
    const agents = 20;
    const perAgent = 3;
    
    for (let i = 0; i < agents; i++) {
      for (let j = 0; j < perAgent; j++) {
        await gate.acquire(`load-agent-${i}`);
      }
    }
    
    const usage = gate.getUsage();
    assert.strictEqual(usage.global, agents * perAgent);
    assert.strictEqual(Object.keys(usage.perAgent).length, agents);
    
    for (const count of Object.values(usage.perAgent)) {
      assert.strictEqual(count, perAgent);
    }
  });
});

describe('Performance - Run Table', () => {
  let runTable;
  let bus;

  before(() => {
    bus = createUBus();
    runTable = createRunTable(bus);
  });

  after(() => {
    const runs = runTable.list();
    for (const run of runs) runTable.unregister(run.runId);
  });

  it('should register and track many runs efficiently', () => {
    const runCount = 500;
    
    const start = Date.now();
    
    for (let i = 0; i < runCount; i++) {
      const controller = new AbortController();
      runTable.register(`run-${i}`, `agent-${i % 50}`, controller, { model: 'test-model' });
    }
    
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 1000, `Should register ${runCount} runs in <1s, took ${elapsed}ms`);
    
    assert.strictEqual(runTable.list().length, runCount);
  });

  it('should list runs per agent efficiently', () => {
    // Setup: 100 agents, 10 runs each
    for (let i = 0; i < 100; i++) {
      for (let j = 0; j < 10; j++) {
        const controller = new AbortController();
        runTable.register(`run-${i}-${j}`, `agent-${i}`, controller);
      }
    }
    
    const start = Date.now();
    const agent50Runs = runTable.listForAgent('agent-50');
    const elapsed = Date.now() - start;
    
    assert.strictEqual(agent50Runs.length, 10);
    assert.ok(elapsed < 100, `Should list runs in <100ms, took ${elapsed}ms`);
  });

  it('should stop all runs for an agent efficiently', () => {
    // Setup
    for (let i = 0; i < 20; i++) {
      const controller = new AbortController();
      runTable.register(`run-stop-${i}`, 'stop-agent', controller);
    }
    
    const start = Date.now();
    const runs = runTable.listForAgent('stop-agent');
    
    for (const run of runs) {
      runTable.stop(run.runId);
    }
    
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 100, `Should stop ${runs.length} runs in <100ms, took ${elapsed}ms`);
    
    // Verify all aborted
    for (const run of runs) {
      assert.strictEqual(run.controller.signal.aborted, true);
    }
  });
});

describe('Performance - Memory Core', () => {
  let mem;
  let testRoot;

  before(async () => {
    testRoot = join(tmpdir(), 'nebula-test-perf-memory');
    mem = createMemCore({ workspaceRoot: testRoot });
    await mem.load();
  });

  after(async () => {
    // Cleanup
  });

  it('should handle large datasets', async () => {
    // Clear existing
    const all = mem.list();
    for (const r of all) await mem.deleteRecord(r.id);
    
    const recordCount = 1000;
    
    // Write many records
    const writeStart = Date.now();
    const promises = [];
    for (let i = 0; i < recordCount; i++) {
      promises.push(mem.write({
        kind: MEMORY_KINDS.FACT,
        title: `Fact ${i}`,
        body: `This is fact number ${i} with some content that makes it longer for realistic testing`,
        scope: i % 3 === 0 ? 'global' : i % 3 === 1 ? 'project' : 'session',
        origin: i % 4 === 0 ? 'commander' : i % 4 === 1 ? 'api' : i % 4 === 2 ? 'channel' : 'schedule'
      }));
    }
    
    await Promise.all(promises);
    const writeElapsed = Date.now() - writeStart;
    assert.ok(writeElapsed < 5000, `Should write ${recordCount} records in <5s, took ${writeElapsed}ms`);
    
    // Search should be fast
    const searchStart = Date.now();
    const results = await mem.search({ query: 'fact number 500', limit: 10 });
    const searchElapsed = Date.now() - searchStart;
    
    assert.ok(results.length >= 1);
    assert.ok(searchElapsed < 500, `Should search in <500ms, took ${searchElapsed}ms`);
    
    // List all
    const listStart = Date.now();
    const allRecords = mem.list();
    const listElapsed = Date.now() - listStart;
    
    assert.strictEqual(allRecords.length, recordCount);
    assert.ok(listElapsed < 100, `Should list in <100ms, took ${listElapsed}ms`);
  });

  it('should handle trust decay calculations efficiently', () => {
    const iterations = 100000;
    
    const start = Date.now();
    for (let i = 0; i < iterations; i++) {
      mem.decayTrust(0.8, 7 * 24 * 60 * 60 * 1000); // 1 week
    }
    const elapsed = Date.now() - start;
    
    assert.ok(elapsed < 1000, `Should compute ${iterations} decays in <1s, took ${elapsed}ms`);
  });

  it('should handle near-duplicate detection', async () => {
    // Clear existing
    const all = mem.list();
    for (const r of all) await mem.deleteRecord(r.id);
    
    // Add 100 records
    for (let i = 0; i < 100; i++) {
      await mem.write({
        kind: MEMORY_KINDS.FACT,
        title: `Topic ${i}`,
        body: `This is content about topic ${i} with details`,
        scope: 'global',
        origin: 'commander'
      });
    }
    
    const start = Date.now();
    const dupe = await mem.findNearDupe('Topic 50', 'This is content about topic 50 with details', 0.7);
    const elapsed = Date.now() - start;
    
    assert.ok(dupe);
    assert.ok(elapsed < 1000, `Should find near-dupe in <1s, took ${elapsed}ms`);
  });
});

describe('Performance - Transcript Store Pagination', () => {
  let store;
  let testRoot;

  before(async () => {
    testRoot = join(tmpdir(), 'nebula-test-perf-transcript');
    store = createTranscriptStore({ transcriptsRoot: testRoot });
  });

  after(async () => {
    // Cleanup
  });

  function uniqueStreamId(base) {
    return `${base}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  it('should paginate large streams efficiently', async () => {
    const streamId = uniqueStreamId('perf-stream');
    const rowCount = 5000;
    
    // Write many rows
    const writeStart = Date.now();
    for (let i = 0; i < rowCount; i++) {
      await store.append(streamId, { 
        kind: ROW_KINDS.USER, 
        content: { text: `Message ${i}` } 
      });
    }
    const writeElapsed = Date.now() - writeStart;
    assert.ok(writeElapsed < 10000, `Should write ${rowCount} rows in <10s, took ${writeElapsed}ms`);
    
    // Page through all
    const pageSize = 100;
    let totalRead = 0;
    let cursor = null;
    
    const pageStart = Date.now();
    while (true) {
      const options = { limit: pageSize };
      if (cursor) options.afterRowId = cursor;
      
      const page = await store.pageAfter(streamId, options);
      if (page.length === 0) break;
      
      totalRead += page.length;
      cursor = page[page.length - 1].id;
    }
    const pageElapsed = Date.now() - pageStart;
    
    assert.strictEqual(totalRead, rowCount);
    assert.ok(pageElapsed < 2000, `Should paginate ${rowCount} rows in <2s, took ${pageElapsed}ms`);
  });

  it('should read all rows efficiently', async () => {
    const streamId = uniqueStreamId('perf-readall');
    const rowCount = 2000;
    
    for (let i = 0; i < rowCount; i++) {
      await store.append(streamId, { 
        kind: ROW_KINDS.USER, 
        content: { text: `Message ${i}` } 
      });
    }
    
    const start = Date.now();
    const rows = await store.readAll(streamId);
    const elapsed = Date.now() - start;
    
    assert.strictEqual(rows.length, rowCount);
    assert.ok(elapsed < 1000, `Should read ${rowCount} rows in <1s, took ${elapsed}ms`);
  });
});
