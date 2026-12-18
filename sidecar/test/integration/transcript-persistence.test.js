/**
 * @fileoverview Transcript Store + Persistence Integration Tests
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createTranscriptStore, ROW_KINDS } from '../../transcriptstore.js';
import { atomicWrite, atomicRead, ensureDir } from '../../persistence.js';
import { tmpdir } from 'os';
import { join } from 'path';

describe('Transcript Store + Persistence Integration', () => {
  let store;
  let testRoot;

  before(async () => {
    testRoot = join(tmpdir(), 'nebula-test-transcript-integration');
    store = createTranscriptStore({ transcriptsRoot: testRoot });
  });

  after(async () => {
    // Cleanup handled by OS temp dir
  });

  function uniqueStreamId(base) {
    return `${base}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  it('should append rows to stream with persistence', async () => {
    const streamId = uniqueStreamId('stream-1');
    const row = await store.append(streamId, {
      kind: ROW_KINDS.USER,
      content: { text: 'Hello' },
      turnId: 'turn-1'
    });
    
    assert.ok(row.id);
    assert.strictEqual(row.streamId, streamId);
    assert.strictEqual(row.seq, 1);
    assert.strictEqual(row.kind, ROW_KINDS.USER);
  });

  it('should maintain sequence numbers across restarts', async () => {
    const streamId = uniqueStreamId('stream-2');
    await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: '1' } });
    await store.append(streamId, { kind: ROW_KINDS.ASSISTANT, content: { text: '2' } });
    await store.append(streamId, { kind: ROW_KINDS.TOOL, content: { result: '3' } });
    
    // Create new store instance (simulating restart)
    const store2 = createTranscriptStore({ transcriptsRoot: testRoot });
    const rows = await store2.readAll(streamId);
    
    assert.strictEqual(rows.length, 3);
    assert.strictEqual(rows[0].seq, 1);
    assert.strictEqual(rows[1].seq, 2);
    assert.strictEqual(rows[2].seq, 3);
  });

  it('should paginate with cursor', async () => {
    const streamId = uniqueStreamId('stream-3');
    for (let i = 0; i < 10; i++) {
      await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: `msg ${i}` } });
    }
    
    const page1 = await store.pageAfter(streamId, { limit: 3 });
    assert.strictEqual(page1.length, 3);
    
    const page2 = await store.pageAfter(streamId, { afterRowId: page1[2].id, limit: 3 });
    assert.strictEqual(page2.length, 3);
    assert.strictEqual(page2[0].seq, 4);
    
    const page3 = await store.pageAfter(streamId, { afterRowId: page2[2].id, limit: 3 });
    assert.strictEqual(page3.length, 3);
    assert.strictEqual(page3[0].seq, 7);
  });

  it('should read rows by IDs', async () => {
    const streamId = uniqueStreamId('stream-4');
    const row1 = await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: 'a' } });
    const row2 = await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: 'b' } });
    const row3 = await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: 'c' } });
    
    const rows = await store.rowsByIds(streamId, [row1.id, row3.id]);
    assert.strictEqual(rows.length, 2);
    assert.ok(rows.some(r => r.id === row1.id));
    assert.ok(rows.some(r => r.id === row3.id));
  });

  it('should provide different views', async () => {
    const streamId = uniqueStreamId('stream-5');
    await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: 'user' } });
    await store.append(streamId, { kind: ROW_KINDS.SYSTEM, content: { text: 'system' } });
    await store.append(streamId, { kind: ROW_KINDS.ASSISTANT, content: { text: 'assistant' } });
    
    const display = await store.getView(streamId, 'display');
    assert.strictEqual(display.length, 2); // Excludes SYSTEM
    
    const complete = await store.getView(streamId, 'complete');
    assert.strictEqual(complete.length, 3);
  });

  it('should redact secrets in content', () => {
    const content = { apiKey: 'sk-1234567890abcdef1234567890abcdef12345678', text: 'normal' };
    const redacted = store.redact(content, ['sk-[a-zA-Z0-9]+']);
    
    assert.strictEqual(redacted.apiKey, '[REDACTED]');
    assert.strictEqual(redacted.text, 'normal');
  });

  it('should persist and survive restart with atomic writes', async () => {
    const streamId = uniqueStreamId('stream-6');
    await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: 'persistent' } });
    
    // Create new store instance with same root
    const store2 = createTranscriptStore({ transcriptsRoot: testRoot });
    const rows = await store2.readAll(streamId);
    
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].content.text, 'persistent');
  });

  it('should handle atomic write/read with backup', async () => {
    const persistRoot = join(testRoot, 'persistence-test');
    await ensureDir(persistRoot);
    
    const filePath = join(persistRoot, 'test.json');
    const data = { foo: 'bar', num: 42, arr: [1, 2, 3] };
    
    await atomicWrite(filePath, data);
    const read = await atomicRead(filePath);
    assert.deepStrictEqual(read, data);
    
    // Overwrite to create backup
    await atomicWrite(filePath, { version: 2 });
    const current = await atomicRead(filePath);
    assert.strictEqual(current.version, 2);
    
    const backup = await atomicRead(filePath + '.bak');
    assert.deepStrictEqual(backup, data);
  });

  it('should fallback to .bak on corrupt main file', async () => {
    const persistRoot = join(testRoot, 'persistence-test-corrupt');
    await ensureDir(persistRoot);
    
    const filePath = join(persistRoot, 'corrupt.json');
    
    await atomicWrite(filePath, { good: true, version: 1 });
    await atomicWrite(filePath, { good: true, version: 2 });
    
    // Corrupt main file
    const fs = await import('fs');
    fs.writeFileSync(filePath, 'not json');
    
    const read = await atomicRead(filePath, { fallback: true });
    assert.deepStrictEqual(read, { good: true, version: 1 });
  });

  it('should handle concurrent appends to same stream', async () => {
    const streamId = uniqueStreamId('stream-concurrent');
    
    // Append multiple rows concurrently
    const promises = [];
    for (let i = 0; i < 20; i++) {
      promises.push(store.append(streamId, { 
        kind: ROW_KINDS.USER, 
        content: { text: `concurrent ${i}` } 
      }));
    }
    
    const rows = await Promise.all(promises);
    assert.strictEqual(rows.length, 20);
    
    // All should have unique sequence numbers
    const seqs = rows.map(r => r.seq).sort((a, b) => a - b);
    for (let i = 0; i < seqs.length; i++) {
      assert.strictEqual(seqs[i], i + 1);
    }
  });
});
