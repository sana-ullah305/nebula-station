/**
 * @fileoverview Factory domain model + persistence tests
 * @license MIT
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createFactoryStore, FACTORY_TYPES, FACTORY_STATUSES } from '../../factory-store.js';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';

const ROSTER = [
  { id: 'agent-owner', name: 'OWNER', specialty: 'owner', departmentId: 'command' },
  { id: 'agent-ultrod', name: 'ULTROD', specialty: 'chief', departmentId: 'command' },
  { id: 'agent-nova', name: 'NOVA', specialty: 'researcher', departmentId: 'research' },
  { id: 'agent-forge', name: 'FORGE', specialty: 'engineer', departmentId: 'factory' },
  { id: 'agent-pixel', name: 'PIXEL', specialty: 'writer', departmentId: 'creative' }
];

function newStore(suffix) {
  const root = join(tmpdir(), `nebula-test-factories-${randomUUID()}-${suffix}`);
  return createFactoryStore({ workspacesRoot: root, agentRoster: ROSTER });
}

describe('Factories', () => {
  it('FACTORY_TYPES and FACTORY_STATUSES match the domain', () => {
    assert.deepStrictEqual(Object.values(FACTORY_TYPES), [
      'e-commerce', 'freelance', 'content', 'software'
    ]);
    assert(FACTORY_STATUSES.includes('draft'));
    assert(FACTORY_STATUSES.includes('active'));
  });

  it('should create, get, and list a factory with full schema', async () => {
    const store = newStore('crud');
    await store.load();

    const factory = await store.create({
      name: 'Nebula Merch',
      type: FACTORY_TYPES.ECOMMERCE,
      owner: 'agent-owner',
      agents: ['agent-forge', 'agent-pixel'],
      workflows: ['wf-ecommerce-1'],
      status: 'active',
      config: { currency: 'USD', markupPercent: 20 }
    });

    assert.strictEqual(typeof factory.id, 'string');
    assert.strictEqual(factory.id.length, 36);
    assert.strictEqual(factory.name, 'Nebula Merch');
    assert.strictEqual(factory.type, 'e-commerce');
    assert.strictEqual(factory.owner, 'agent-owner');
    assert.deepStrictEqual(factory.agents, ['agent-forge', 'agent-pixel']);
    assert.deepStrictEqual(factory.workflows, ['wf-ecommerce-1']);
    assert.strictEqual(factory.status, 'active');
    assert.deepStrictEqual(factory.config, { currency: 'USD', markupPercent: 20 });
    assert.strictEqual(typeof factory.createdAt, 'number');
    assert.strictEqual(typeof factory.updatedAt, 'number');
    assert.ok(factory.updatedAt >= factory.createdAt);

    const got = store.get(factory.id);
    assert.ok(got);
    assert.deepStrictEqual(got, factory);

    const all = store.list();
    assert.strictEqual(all.length, 1);
    assert.deepStrictEqual(all[0], factory);
  });

  it('should apply defaults on create (type, status, agents, workflows, config)', async () => {
    const store = newStore('defaults');
    await store.load();

    const factory = await store.create({ name: 'Default Factory', type: 'content', owner: 'agent-ultrod' });

    assert.strictEqual(factory.type, 'content');
    assert.strictEqual(factory.status, 'draft');
    assert.deepStrictEqual(factory.agents, []);
    assert.deepStrictEqual(factory.workflows, []);
    assert.deepStrictEqual(factory.config, {});
    assert.strictEqual(factory.owner, 'agent-ultrod');
  });

  it('should list with filters (type, status, owner, agentId)', async () => {
    const store = newStore('filters');
    await store.load();

    await store.create({ name: 'Ecom A', type: 'e-commerce', owner: 'agent-owner', status: 'active', agents: ['agent-nova'] });
    await store.create({ name: 'Ecom B', type: 'e-commerce', owner: 'agent-owner', status: 'draft' });
    await store.create({ name: 'Soft C', type: 'software', owner: 'agent-ultrod', status: 'active', agents: ['agent-forge'] });

    assert.strictEqual(store.list({ type: 'e-commerce' }).length, 2);
    assert.strictEqual(store.list({ status: 'active' }).length, 2);
    assert.strictEqual(store.list({ owner: 'agent-owner' }).length, 2);
    assert.strictEqual(store.list({ agentId: 'agent-forge' }).length, 1);
    assert.strictEqual(store.list({ type: 'software', status: 'active' }).length, 1);
    assert.strictEqual(store.list({ type: 'content' }).length, 0);
  });

  it('should update a factory (id and createdAt immutable)', async () => {
    const store = newStore('update');
    await store.load();

    const factory = await store.create({
      name: 'Original',
      type: 'content',
      owner: 'agent-owner',
      status: 'draft'
    });

    const updated = await store.update(factory.id, {
      name: 'Renamed',
      status: 'active',
      config: { theme: 'dark' }
    });

    assert.ok(updated);
    assert.strictEqual(updated.id, factory.id);
    assert.strictEqual(updated.createdAt, factory.createdAt);
    assert.strictEqual(updated.name, 'Renamed');
    assert.strictEqual(updated.type, 'content'); // untouched
    assert.strictEqual(updated.status, 'active');
    assert.deepStrictEqual(updated.config, { theme: 'dark' });
    assert(updated.updatedAt >= factory.updatedAt);

    const got = store.get(factory.id);
    assert.deepStrictEqual(got, updated);

    assert.strictEqual(await store.update('nope-id', { name: 'x' }), null);
  });

  it('should delete a factory', async () => {
    const store = newStore('delete');
    await store.load();

    const factory = await store.create({ name: 'Temp', type: 'freelance', owner: 'agent-owner' });
    assert.strictEqual(store.list().length, 1);

    assert.strictEqual(await store.delete(factory.id), true);
    assert.strictEqual(store.get(factory.id), null);
    assert.strictEqual(store.list().length, 0);
    assert.strictEqual(await store.delete(factory.id), false);
  });

  it('should validate create input', async () => {
    const store = newStore('validation');
    await store.load();

    await assert.rejects(() => store.create({ type: 'e-commerce', owner: 'agent-owner' }), /name is required/);
    await assert.rejects(() => store.create({ name: 'X', owner: 'agent-owner' }), /type is required/);
    await assert.rejects(() => store.create({ name: 'X', type: 'e-commerce' }), /owner is required/);
    await assert.rejects(() => store.create({ name: 'X', type: 'e-commerce', owner: 'agent-missing' }), /owner not found in agent roster/);
    await assert.rejects(() => store.create({ name: 'X', type: 'e-commerce', owner: 'agent-owner', agents: ['agent-ghost'] }), /agent not found in agent roster/);
    await assert.rejects(() => store.create({ name: 'X', type: 'e-commerce', owner: 'agent-owner', workflows: [123] }), /workflows must be an array of strings/);
    await assert.rejects(() => store.create({ name: 'X', type: 'e-commerce', owner: 'agent-owner', config: 'nope' }), /config must be an object/);
    assert.strictEqual(store.list().length, 0);
  });

  it('should validate update input', async () => {
    const store = newStore('validation-update');
    await store.load();

    const factory = await store.create({ name: 'X', type: 'e-commerce', owner: 'agent-owner' });
    await assert.rejects(() => store.update(factory.id, { status: 'moon' }), /invalid status/);
    await assert.rejects(() => store.update(factory.id, { agents: ['agent-ghost'] }), /agent not found in agent roster/);
    const got = store.get(factory.id);
    assert.deepStrictEqual(got, factory); // unchanged after failed update
  });

  it('should assign agents to a factory (from roster)', async () => {
    const store = newStore('assign');
    await store.load();

    const factory = await store.create({ name: 'Assign Me', type: 'content', owner: 'agent-owner' });

    const assigned = await store.assignAgents(factory.id, ['agent-nova', 'agent-forge', 'agent-pixel']);
    assert.deepStrictEqual(assigned.agents, ['agent-nova', 'agent-forge', 'agent-pixel']);
    assert.strictEqual(store.get(factory.id).agents.length, 3);

    await assert.rejects(() => store.assignAgents(factory.id, ['agent-ghost']), /agent not found in agent roster/);
    assert.strictEqual(store.get(factory.id).agents.length, 3); // unchanged

    assert.strictEqual(await store.assignAgents('nope-id', []), null);
  });

  it('should link workflow definitions to a factory', async () => {
    const store = newStore('workflows');
    await store.load();

    const factory = await store.create({ name: 'Workflowed', type: 'software', owner: 'agent-owner' });

    const linked = await store.linkWorkflows(factory.id, ['wf-requirements', 'wf-architecture', 'wf-develop']);
    assert.deepStrictEqual(linked.workflows, ['wf-requirements', 'wf-architecture', 'wf-develop']);

    const relinked = await store.linkWorkflows(factory.id, []);
    assert.deepStrictEqual(relinked.workflows, []);

    assert.strictEqual(await store.linkWorkflows('nope-id', ['wf-1']), null);
  });

  it('should persist factories across store instances (atomicRead/atomicWrite)', async () => {
    const root = join(tmpdir(), `nebula-test-factories-persist-${randomUUID()}`);
    const store1 = createFactoryStore({ workspacesRoot: root, agentRoster: ROSTER });
    await store1.load();

    const factory = await store1.create({ name: 'Persistent', type: 'freelance', owner: 'agent-ultrod' });

    const store2 = createFactoryStore({ workspacesRoot: root, agentRoster: ROSTER });
    await store2.load();

    const got = store2.get(factory.id);
    assert.ok(got);
    assert.strictEqual(got.name, 'Persistent');
    assert.strictEqual(got.type, 'freelance');
    assert.strictEqual(got.owner, 'agent-ultrod');
    assert.strictEqual(got.createdAt, factory.createdAt);
  });
});
