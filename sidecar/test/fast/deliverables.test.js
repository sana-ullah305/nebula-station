/**
 * @fileoverview Deliverable store tests — versioning, approve/reject, audit trail.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import { createDeliverableStore, DELIVERABLE_STATUS, DELIVERABLE_TYPES } from '../../deliverables/index.js';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';

const AGENT = 'agent-forge';
const OTHER = 'agent-pixel';

function newStore(suffix) {
  const root = join(tmpdir(), `nebula-test-deliverables-${randomUUID()}-${suffix}`);
  return createDeliverableStore({ workspacesRoot: root });
}

function baseNote(overrides = {}) {
  return {
    agentId: AGENT,
    runId: 'run-1',
    title: 'Weekly report',
    content: 'Numbers are up.',
    type: DELIVERABLE_TYPES.REPORT,
    ...overrides
  };
}

describe('Deliverable Status / Types', () => {
  it('DELIVERABLE_STATUS covers lifecycle plus approval states', () => {
    assert.strictEqual(DELIVERABLE_STATUS.PENDING, 'pending');
    assert.strictEqual(DELIVERABLE_STATUS.APPROVED, 'approved');
    assert.strictEqual(DELIVERABLE_STATUS.REJECTED, 'rejected');
    assert.strictEqual(DELIVERABLE_STATUS.KEPT, 'kept');
    assert.strictEqual(DELIVERABLE_STATUS.IMPLEMENTED, 'implemented');
    assert.strictEqual(DELIVERABLE_STATUS.DISCARDED, 'discarded');
    assert.strictEqual(DELIVERABLE_STATUS.FAILED, 'failed');
  });

  it('DELIVERABLE_TYPES matches the business types', () => {
    assert.deepStrictEqual(Object.values(DELIVERABLE_TYPES), [
      'document', 'code', 'design', 'report', 'listing', 'artifact'
    ]);
  });
});

describe('Deliverable create (note)', () => {
  it('should create a deliverable at version 1, status pending, with audit entry', async () => {
    const store = newStore('create');
    await store.load();

    const d = await store.note(baseNote({ actor: AGENT }));

    assert.strictEqual(typeof d.id, 'string');
    assert.strictEqual(d.id.length, 36);
    assert.strictEqual(d.agentId, AGENT);
    assert.strictEqual(d.title, 'Weekly report');
    assert.strictEqual(d.status, DELIVERABLE_STATUS.PENDING);
    assert.strictEqual(d.currentVersion, 1);
    assert.deepStrictEqual(d.versions, [
      { version: 1, title: 'Weekly report', content: 'Numbers are up.', type: 'report', status: 'pending', createdAt: d.createdAt, updatedAt: d.updatedAt }
    ]);
    assert.deepStrictEqual(d.audit, [{ action: 'created', actor: AGENT, at: d.createdAt, version: 1, reason: 'Deliverable created' }]);
    assert.ok(typeof d.createdAt === 'number' && d.createdAt > 0);
    assert.strictEqual(d.updatedAt, d.createdAt);
  });

  it('should apply defaults (type document, actor fallback)', async () => {
    const store = newStore('defaults');
    await store.load();

    const d = await store.note({ agentId: AGENT, title: 'Untitled', content: 'x' });

    assert.strictEqual(d.type, DELIVERABLE_TYPES.DOCUMENT);
    assert.strictEqual(d.status, DELIVERABLE_STATUS.PENDING);
    assert.strictEqual(d.audit[0].actor, AGENT); // falls back to agentId
  });

  it('should default actor to system when neither actor nor agentId given', async () => {
    const store = newStore('system-actor');
    await store.load();

    const d = await store.note({ title: 'Orphan', content: 'x' });

    assert.strictEqual(d.audit[0].actor, 'system');
  });

  it('should validate create input', async () => {
    const store = newStore('validation');
    await store.load();

    await assert.rejects(() => store.note({ agentId: AGENT, title: 'T', content: 'c', type: 'poem' }), /invalid type/);
    await assert.rejects(() => store.note({ agentId: AGENT, content: 'c' }), /title is required/);
    await assert.rejects(() => store.note({ agentId: AGENT, title: 'T' }), /content is required/);
    assert.strictEqual(store.list().length, 0);
  });
});

describe('Deliverable list / get', () => {
  let store;
  beforeEach(async () => {
    store = newStore('list-get');
    await store.load();
  });

  it('should list with filters (type, status, agentId, q, since)', async () => {
    // Deliverables always start pending; set other statuses via updateStatus.
    const alpha = await store.note(baseNote({ title: 'Alpha report', type: 'report' }));
    const beta = await store.note(baseNote({ title: 'Beta listing', agentId: OTHER, type: 'listing' }));
    const gamma = await store.note(baseNote({ title: 'Gamma code review', type: 'code' }));
    await store.updateStatus(beta.id, DELIVERABLE_STATUS.KEPT, { actor: AGENT });
    await store.updateStatus(gamma.id, DELIVERABLE_STATUS.APPROVED, { actor: AGENT });

    assert.strictEqual(store.list().length, 3);
    assert.strictEqual(store.list({ type: 'report' }).length, 1);
    assert.strictEqual(store.list({ status: 'pending' }).length, 1); // alpha only
    assert.strictEqual(store.list({ agentId: OTHER }).length, 1);    // beta only
    assert.strictEqual(store.list({ type: 'code', status: 'approved' }).length, 1); // gamma only
    assert.strictEqual(store.list({ q: 'report' }).length, 1);
    assert.strictEqual(store.list({ q: 'review' }).length, 1);
    assert.strictEqual(store.list({ q: 'absent' }).length, 0);

    // q matches content too
    await store.note(baseNote({ title: 'Zeta', content: 'needle in haystack' }));
    assert.strictEqual(store.list({ q: 'needle' }).length, 1);

    // newest first
    const ordered = store.list();
    assert(ordered[0].createdAt >= ordered[1].createdAt);

    // list items exclude heavy history
    assert.strictEqual(ordered[0].versions, undefined);
    assert.strictEqual(ordered[0].audit, undefined);
  });

  it('should get a deliverable with versions and audit trail', async () => {
    const d = await store.note(baseNote({ actor: AGENT }));

    const got = await store.get(d.id);
    assert.ok(got);
    assert.deepStrictEqual(got, d);
    assert.deepStrictEqual(got.versions.length, 1);
    assert.deepStrictEqual(got.audit.length, 1);

    assert.strictEqual(await store.get('nope-id'), null);
  });
});

describe('Deliverable versioning', () => {
  it('should create a new version while preserving the prior one', async () => {
    const store = newStore('version');
    await store.load();

    const d = await store.note(baseNote({ actor: AGENT }));

    const v2 = await store.version(d.id, { actor: AGENT, title: 'Weekly report (v2)', content: 'Numbers are way up.', reason: 'Updated figures' });

    assert.ok(v2);
    assert.strictEqual(v2.currentVersion, 2);
    assert.strictEqual(v2.title, 'Weekly report (v2)');
    assert.strictEqual(v2.content, 'Numbers are way up.');
    assert.strictEqual(v2.status, DELIVERABLE_STATUS.PENDING); // new version needs re-approval
    assert(v2.updatedAt >= d.updatedAt);

    // v1 preserved as immutable snapshot
    assert.strictEqual(v2.versions.length, 2);
    assert.deepStrictEqual(v2.versions[0], { version: 1, title: 'Weekly report', content: 'Numbers are up.', type: 'report', status: 'pending', createdAt: d.createdAt, updatedAt: d.updatedAt });
    assert.deepStrictEqual(v2.versions[1], { version: 2, title: 'Weekly report (v2)', content: 'Numbers are way up.', type: 'report', status: 'pending', createdAt: d.createdAt, updatedAt: v2.updatedAt });

    // audit trail records the versioning
    assert.strictEqual(v2.audit.length, 2);
    assert.deepStrictEqual(v2.audit[0], { action: 'created', actor: AGENT, at: d.createdAt, version: 1, reason: 'Deliverable created' });
    assert.strictEqual(v2.audit[1].action, 'versioned');
    assert.strictEqual(v2.audit[1].actor, AGENT);
    assert.strictEqual(v2.audit[1].version, 2);
    assert.strictEqual(v2.audit[1].reason, 'Updated figures');
    assert(v2.audit[1].at >= d.createdAt);
  });

  it('should return null for versioning a missing deliverable', async () => {
    const store = newStore('version-missing');
    await store.load();
    assert.strictEqual(await store.version('nope-id', { actor: AGENT }), null);
  });

  it('should require actor and validate type on version', async () => {
    const store = newStore('version-validate');
    await store.load();
    const d = await store.note(baseNote({ actor: AGENT }));

    await assert.rejects(() => store.version(d.id, {}), /actor is required/);
    await assert.rejects(() => store.version(d.id, { actor: AGENT, type: 'poem' }), /invalid type/);
    // unchanged after failed version
    const got = await store.get(d.id);
    assert.strictEqual(got.currentVersion, 1);
  });

  it('should reset a previously approved deliverable to pending on new version', async () => {
    const store = newStore('version-reapproval');
    await store.load();

    const d = await store.note(baseNote({ actor: AGENT }));
    const approved = await store.approve(d.id, { actor: AGENT, reason: 'Looks good' });
    assert.strictEqual(approved.status, DELIVERABLE_STATUS.APPROVED);
    assert.strictEqual(approved.versions[0].status, DELIVERABLE_STATUS.APPROVED); // current snapshot mirrors approval

    const v2 = await store.version(approved.id, { actor: AGENT, content: 'Revised.', reason: 'Resubmission' });
    assert.strictEqual(v2.status, DELIVERABLE_STATUS.PENDING);
    assert.strictEqual(v2.currentVersion, 2);
    assert.strictEqual(v2.versions.length, 2);
    assert.strictEqual(v2.versions[0].status, DELIVERABLE_STATUS.APPROVED); // v1 snapshot keeps its approved status
    assert.strictEqual(v2.versions[1].status, DELIVERABLE_STATUS.PENDING);  // v2 starts pending
  });
});

describe('Deliverable approve / reject', () => {
  it('should approve a pending deliverable with audit trail', async () => {
    const store = newStore('approve');
    await store.load();

    const d = await store.note(baseNote({ actor: AGENT }));
    const updated = await store.approve(d.id, { actor: AGENT, reason: 'Approved for release' });

    assert.strictEqual(updated.status, DELIVERABLE_STATUS.APPROVED);
    assert.strictEqual(updated.currentVersion, 1);
    assert.strictEqual(updated.audit[1].action, 'approved');
    assert.strictEqual(updated.audit[1].actor, AGENT);
    assert.strictEqual(updated.audit[1].version, 1);
    assert.strictEqual(updated.audit[1].reason, 'Approved for release');
    assert.strictEqual(updated.audit[1].status, 'approved');
    assert(updated.audit[1].at > d.createdAt);
  });

  it('should reject a pending deliverable with audit trail', async () => {
    const store = newStore('reject');
    await store.load();

    const d = await store.note(baseNote({ actor: AGENT }));
    const updated = await store.reject(d.id, { actor: AGENT, reason: 'Needs more work' });

    assert.strictEqual(updated.status, DELIVERABLE_STATUS.REJECTED);
    assert.strictEqual(updated.audit[1].action, 'rejected');
    assert.strictEqual(updated.audit[1].reason, 'Needs more work');
    assert.strictEqual(updated.audit[1].status, 'rejected');
  });

  it('should require actor for approve and reject', async () => {
    const store = newStore('review-validate');
    await store.load();
    const d = await store.note(baseNote({ actor: AGENT }));

    await assert.rejects(() => store.approve(d.id, {}), /actor is required/);
    await assert.rejects(() => store.reject(d.id, {}), /actor is required/);
    const got = await store.get(d.id);
    assert.strictEqual(got.status, DELIVERABLE_STATUS.PENDING); // unchanged
  });

  it('should return null for reviewing a missing deliverable', async () => {
    const store = newStore('review-missing');
    await store.load();
    assert.strictEqual(await store.approve('nope-id', { actor: AGENT }), null);
    assert.strictEqual(await store.reject('nope-id', { actor: AGENT }), null);
  });
});

describe('Deliverable updateStatus + audit', () => {
  it('should record status changes in the audit trail', async () => {
    const store = newStore('audit');
    await store.load();

    const d = await store.note(baseNote({ actor: AGENT }));
    await store.updateStatus(d.id, DELIVERABLE_STATUS.KEPT, { actor: AGENT, reason: 'Final' });

    const got = await store.get(d.id);
    assert.strictEqual(got.status, DELIVERABLE_STATUS.KEPT);
    assert.strictEqual(got.audit[1].action, 'status_changed');
    assert.strictEqual(got.audit[1].actor, AGENT);
    assert.strictEqual(got.audit[1].reason, 'Final');
    assert.strictEqual(got.audit[1].status, 'kept');
  });

  it('should validate status and return null for missing deliverable', async () => {
    const store = newStore('audit-validate');
    await store.load();
    const d = await store.note(baseNote({ actor: AGENT }));

    await assert.rejects(() => store.updateStatus(d.id, 'moonlit'), /invalid status/);
    assert.strictEqual(await store.updateStatus('nope-id', DELIVERABLE_STATUS.KEPT), null);
    assert.strictEqual(await store.audit('nope-id'), null);
  });

  it('should return the full ordered audit trail', async () => {
    const store = newStore('audit-trail');
    await store.load();

    const d = await store.note(baseNote({ actor: AGENT }));
    await store.approve(d.id, { actor: AGENT, reason: 'Good' });
    await store.version(d.id, { actor: AGENT, content: 'Revised.', reason: 'v2' });
    await store.reject(d.id, { actor: AGENT, reason: 'Still no' });

    const trail = await store.audit(d.id);
    assert.strictEqual(trail.id, d.id);
    assert.deepStrictEqual(trail.audit.map(a => a.action), ['created', 'approved', 'versioned', 'rejected']);
    for (const entry of trail.audit) {
      assert.strictEqual(typeof entry.actor, 'string');
      assert.ok(typeof entry.at === 'number' && entry.at > 0);
    }
    assert.strictEqual(trail.audit[3].reason, 'Still no');
    assert.strictEqual(trail.audit[2].version, 2);
  });
});

describe('Deliverable persistence across reload', () => {
  it('should survive store reload with versions and audit intact', async () => {
    const root = join(tmpdir(), `nebula-test-deliverables-persist-${randomUUID()}`);

    const storeA = createDeliverableStore({ workspacesRoot: root });
    await storeA.load();
    const d = await storeA.note(baseNote({ actor: AGENT }));
    await storeA.approve(d.id, { actor: AGENT, reason: 'Good' });
    await storeA.version(d.id, { actor: AGENT, content: 'v2 content', reason: 'v2' });

    const storeB = createDeliverableStore({ workspacesRoot: root });
    await storeB.load();

    const got = await storeB.get(d.id);
    assert.ok(got);
    assert.strictEqual(got.status, DELIVERABLE_STATUS.PENDING); // v2 is pending
    assert.strictEqual(got.currentVersion, 2);
    assert.strictEqual(got.versions.length, 2);
    assert.deepStrictEqual(got.versions[0].status, DELIVERABLE_STATUS.APPROVED);
    assert.strictEqual(got.audit.length, 3);
    assert.deepStrictEqual(got.audit.map(a => a.action), ['created', 'approved', 'versioned']);

    const listB = storeB.list();
    assert.strictEqual(listB.length, 1);
    assert.strictEqual(listB[0].id, d.id);
  });
});
