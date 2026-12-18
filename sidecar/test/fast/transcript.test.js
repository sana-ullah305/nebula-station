/**
 * @fileoverview Transcript Store tests
 * @license MIT
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { createTranscriptStore, ROW_KINDS } from '../../transcriptstore.js';
import { join } from 'path';
import { tmpdir } from 'os';

describe('Transcript Store', () => {
  const testRoot = join(tmpdir(), 'nebula-test-transcripts');
  let store;
  
  before(() => {
    store = createTranscriptStore({ transcriptsRoot: testRoot });
  });
  
  function uniqueStreamId(base) {
    return `${base}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
  
  it('should append rows to stream', async () => {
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
  
  it('should maintain sequence numbers', async () => {
    const streamId = uniqueStreamId('stream-2');
    await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: '1' } });
    await store.append(streamId, { kind: ROW_KINDS.ASSISTANT, content: { text: '2' } });
    await store.append(streamId, { kind: ROW_KINDS.TOOL, content: { result: '3' } });
    
    const rows = await store.readAll(streamId);
    assert.strictEqual(rows.length, 3);
    assert.strictEqual(rows[0].seq, 1);
    assert.strictEqual(rows[1].seq, 2);
    assert.strictEqual(rows[2].seq, 3);
  });
  
  it('should paginate with cursor', async () => {
    const streamId = uniqueStreamId('stream-3');
    for (let i = 0; i < 5; i++) {
      await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: `msg ${i}` } });
    }
    
    const page1 = await store.pageAfter(streamId, { limit: 2 });
    assert.strictEqual(page1.length, 2);
    
    const page2 = await store.pageAfter(streamId, { afterRowId: page1[1].id, limit: 2 });
    assert.strictEqual(page2.length, 2);
    assert.strictEqual(page2[0].seq, 3);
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
    assert.strictEqual(display.length, 2);
    
    const complete = await store.getView(streamId, 'complete');
    assert.strictEqual(complete.length, 3);
  });
  
  it('should redact secrets', () => {
    const content = { apiKey: 'sk-1234567890abcdef', text: 'normal' };
    const redacted = store.redact(content, ['sk-[a-zA-Z0-9]+']);
    
    assert.strictEqual(redacted.apiKey, '[REDACTED]');
    assert.strictEqual(redacted.text, 'normal');
  });
  
  it('should survive restart (persist to disk)', async () => {
    const streamId = uniqueStreamId('stream-6');
    await store.append(streamId, { kind: ROW_KINDS.USER, content: { text: 'persistent' } });
    
    // Create new store instance with same root
    const store2 = createTranscriptStore({ transcriptsRoot: testRoot });
    const rows = await store2.readAll(streamId);
    
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].content.text, 'persistent');
  });
});
