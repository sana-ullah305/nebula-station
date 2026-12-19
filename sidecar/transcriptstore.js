/**
 * @fileoverview Transcript Store — Per-stream append-only, turn identity
 * @license MIT
 */

import { promises as fs } from 'fs';
import { join, resolve } from 'path';
import { randomUUID } from 'crypto';
import { createUBus, UBUS_EVENTS } from './ubus.js';
import { atomicRead, atomicWrite, ensureDir } from './persistence.js';

/**
 * Transcript row kinds
 * @readonly
 * @enum {string}
 */
export const ROW_KINDS = {
  USER: 'user',
  ASSISTANT: 'assistant',
  TOOL: 'tool',
  SYSTEM: 'system',
  CAPTURE: 'capture',
  DISPATCH: 'dispatch'
};

/**
 * Transcript row
 * @typedef {object} TranscriptRow
 * @property {string} id - ULID
 * @property {string} streamId
 * @property {number} seq - Sequence number
 * @property {string} kind - Row kind
 * @property {object} content
 * @property {number} timestamp
 * @property {string} [turnId] - Turn identity
 * @property {string} [directiveRowId]
 * @property {string} [sourceRunId]
 * @property {object} [meta]
 */

/**
 * Per-stream mutation lock (process-wide, keyed by resolved stream file).
 *
 * Appends read the next sequence number and then rewrite the stream file, so
 * overlapping appends would otherwise both observe the same seq and write
 * duplicate/colliding sequence numbers. Serializing each append keeps seq
 * allocation and the write atomic with respect to each other. Shared at
 * module scope so every store instance in this process coordinates on the
 * same stream, including instances created independently.
 */
const streamLocks = new Map(); // streamFile -> tail promise (never rejects)

function withStreamLock(streamFile, fn) {
  const previous = streamLocks.get(streamFile) || Promise.resolve();
  const run = previous.then(() => fn());
  const tail = run.then(() => undefined, () => undefined);
  streamLocks.set(streamFile, tail);
  tail.then(() => {
    if (streamLocks.get(streamFile) === tail) streamLocks.delete(streamFile);
  });
  return run;
}

/**
 * Create transcript store
 * @param {object} options
 * @param {string} options.transcriptsRoot - Root directory for transcripts
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createTranscriptStore(options) {
  const { transcriptsRoot, bus } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  
  /**
   * Get stream directory
   * @param {string} streamId
   * @returns {string}
   */
  function getStreamDir(streamId) {
    return resolve(join(transcriptsRoot, streamId));
  }
  
  /**
   * Get stream file path
   * @param {string} streamId
   * @returns {string}
   */
  function getStreamFile(streamId) {
    return join(getStreamDir(streamId), 'transcript.jsonl');
  }
  
  /**
   * Append row to stream
   * @param {string} streamId
   * @param {Omit<TranscriptRow, 'id'|'seq'|'timestamp'>} row
   * @returns {Promise<TranscriptRow>}
   */
  async function append(streamId, row) {
    const streamFile = getStreamFile(streamId);

    // Seq allocation and the write are serialized per stream so concurrent
    // appends can never observe the same next sequence number.
    return withStreamLock(streamFile, async () => {
      await ensureDir(getStreamDir(streamId));

      const seq = await getNextSeq(streamId);
      const fullRow = {
        ...row,
        id: randomUUID(),
        streamId,
        seq,
        timestamp: Date.now()
      };

      const line = JSON.stringify(fullRow) + '\n';

      // Append atomically (seq was allocated under the stream lock)
      await atomicWrite(streamFile, line, { append: true });

      return fullRow;
    });
  }
  
  /**
   * Get next sequence number
   * @param {string} streamId
   * @returns {Promise<number>}
   */
  async function getNextSeq(streamId) {
    const filePath = getStreamFile(streamId);
    try {
      const content = await fs.readFile(filePath, 'utf8');
      const lines = content.trim().split('\n').filter(Boolean);
      if (lines.length === 0) return 1;
      const last = JSON.parse(lines[lines.length - 1]);
      return (last.seq || 0) + 1;
    } catch {
      return 1;
    }
  }
  
  /**
   * Read rows from stream (cursor-based pagination)
   * @param {string} streamId
   * @param {object} options
   * @param {string} [options.afterRowId] - Resume after this row ID
   * @param {number} [options.limit=100]
   * @param {string[]} [options.kinds] - Filter by kinds
   * @returns {Promise<TranscriptRow[]>}
   */
  async function pageAfter(streamId, options = {}) {
    const { afterRowId, limit = 100, kinds } = options;
    const filePath = getStreamFile(streamId);
    
    try {
      const content = await fs.readFile(filePath, 'utf8');
      const lines = content.trim().split('\n').filter(Boolean);
      let rows = lines.map(l => JSON.parse(l));
      
      if (afterRowId) {
        const idx = rows.findIndex(r => r.id === afterRowId);
        if (idx >= 0) rows = rows.slice(idx + 1);
      }
      
      if (kinds && kinds.length > 0) {
        const kindSet = new Set(kinds);
        rows = rows.filter(r => kindSet.has(r.kind));
      }
      
      return rows.slice(0, limit);
    } catch {
      return [];
    }
  }
  
  /**
   * Read specific rows by IDs
   * @param {string} streamId
   * @param {string[]} rowIds
   * @returns {Promise<TranscriptRow[]>}
   */
  async function rowsByIds(streamId, rowIds) {
    const filePath = getStreamFile(streamId);
    const idSet = new Set(rowIds);
    
    try {
      const content = await fs.readFile(filePath, 'utf8');
      const lines = content.trim().split('\n').filter(Boolean);
      return lines
        .map(l => JSON.parse(l))
        .filter(r => idSet.has(r.id));
    } catch {
      return [];
    }
  }
  
  /**
   * Read all rows for a stream
   * @param {string} streamId
   * @returns {Promise<TranscriptRow[]>}
   */
  async function readAll(streamId) {
    const filePath = getStreamFile(streamId);
    try {
      const content = await fs.readFile(filePath, 'utf8');
      return content.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
    } catch {
      return [];
    }
  }
  
  /**
   * Get read view (filtered for different consumers)
   * @param {string} streamId
   * @param {string} view - 'display'|'model-replay'|'proof'|'owner-evidence'|'recall'|'complete'
   * @returns {Promise<TranscriptRow[]>}
   */
  async function getView(streamId, view = 'display') {
    const rows = await readAll(streamId);
    
    switch (view) {
      case 'display':
        // Filter out internal/system rows for UI
        return rows.filter(r => r.kind !== ROW_KINDS.SYSTEM && r.kind !== ROW_KINDS.DISPATCH);
      case 'model-replay':
        // Full fidelity for model context
        return rows;
      case 'proof':
        // Cryptographic proof view
        return rows.filter(r => r.meta?.signed);
      case 'owner-evidence':
        // Owner review view
        return rows.filter(r => r.kind !== ROW_KINDS.SYSTEM);
      case 'recall':
        // Memory recall view
        return rows.filter(r => r.kind === ROW_KINDS.USER || r.kind === ROW_KINDS.ASSISTANT);
      case 'complete':
      default:
        return rows;
    }
  }
  
  /**
   * Redact secrets from content before write
   * @param {object} content
   * @param {string[]} secretPatterns
   * @returns {object}
   */
  function redact(content, secretPatterns = []) {
    const str = JSON.stringify(content);
    let redacted = str;
    for (const pattern of secretPatterns) {
      redacted = redacted.replace(new RegExp(pattern, 'g'), '[REDACTED]');
    }
    try {
      return JSON.parse(redacted);
    } catch {
      return content;
    }
  }
  
  return { append, pageAfter, rowsByIds, readAll, getView, redact, ROW_KINDS };
}

export default { createTranscriptStore, ROW_KINDS };
