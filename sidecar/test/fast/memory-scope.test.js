/**
 * @fileoverview Memory scope enforcement + cross-agent search tests
 * @license MIT
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import { createMemCore, MEMORY_KINDS } from '../../memcore.js';
import { createFactoryStore } from '../../factory-store.js';
import { join } from 'path';
import { tmpdir } from 'os';

const testRoot = join(tmpdir(), 'nebula-test-memory-scope');

const testRoster = [
  { id: 'agent-alpha', name: 'ALPHA', departmentId: 'command' },
  { id: 'agent-beta', name: 'BETA', departmentId: 'command' },
  { id: 'agent-gamma', name: 'GAMMA', departmentId: 'research' },
  { id: 'agent-delta', name: 'DELTA', departmentId: 'factory' }
];

// One shared memCore per test (one notebook.json per workspace in production).
// The calling agent is passed per operation via { agentId }.
function makeMem(factoryStore) {
  return createMemCore({
    workspaceRoot: testRoot,
    agentRoster: testRoster,
    factoryStore
  });
}

async function clearAll(mem) {
  await mem.load();
  for (const r of mem.list()) {
    await mem.deleteRecord(r.id);
  }
}

describe('Memory scopes + cross-agent search', () => {
  let factoryStore;
  let projectAlphaId;
  let projectBetaId;
  let mem;

  beforeEach(async () => {
    factoryStore = createFactoryStore({ workspacesRoot: testRoot, agentRoster: testRoster });
    await factoryStore.load();
    const alpha = await factoryStore.create({
      name: 'Project Alpha',
      type: 'e-commerce',
      owner: 'agent-alpha',
      agents: ['agent-alpha', 'agent-beta'],
      status: 'active'
    });
    const beta = await factoryStore.create({
      name: 'Project Beta',
      type: 'software',
      owner: 'agent-gamma',
      agents: ['agent-gamma'],
      status: 'active'
    });
    projectAlphaId = alpha.id;
    projectBetaId = beta.id;

    mem = makeMem(factoryStore);
    await clearAll(mem);
  });

  it('org scope: any agent can write and read org memories', async () => {
    const written = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'Org Fact',
      body: 'Visible to everyone',
      scope: 'org',
      origin: 'commander',
      statedBy: 'agent-alpha'
    }, { agentId: 'agent-alpha' });
    assert.strictEqual(written.scope, 'org');

    // Different agent reads it (cross-agent, same scope)
    const read = await mem.read(written.id, { agentId: 'agent-gamma' });
    assert.ok(read);
    assert.strictEqual(read.title, 'Org Fact');

    // Cross-agent search within org scope returns records from all agents
    const results = await mem.search({ scope: 'org' }, { agentId: 'agent-beta' });
    assert.ok(results.some(r => r.id === written.id));
  });

  it('global is accepted as an alias for org', async () => {
    const written = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'Global Alias',
      body: 'global scope alias',
      scope: 'global',
      origin: 'api',
      statedBy: 'agent-delta'
    }, { agentId: 'agent-delta' });
    assert.strictEqual(written.scope, 'global');

    const read = await mem.read(written.id, { agentId: 'agent-alpha' });
    assert.ok(read);
  });

  it('department scope: same-department agent can read/write, other department cannot', async () => {
    // Alpha (command) writes a department memory; departmentId auto-filled from context
    const written = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'Command Secret',
      body: 'Command only',
      scope: 'department',
      origin: 'commander',
      statedBy: 'agent-alpha'
    }, { agentId: 'agent-alpha' });
    assert.strictEqual(written.departmentId, 'command');
    assert.strictEqual(written.scope, 'department');

    // Beta (same department, cross-agent) can read it
    const readByBeta = await mem.read(written.id, { agentId: 'agent-beta' });
    assert.ok(readByBeta);
    assert.strictEqual(readByBeta.title, 'Command Secret');

    // Gamma (research) cannot read it
    const readByGamma = await mem.read(written.id, { agentId: 'agent-gamma' });
    assert.strictEqual(readByGamma, null);

    // Gamma searching department scope sees only research dept records
    const deptResults = await mem.search({ scope: 'department' }, { agentId: 'agent-gamma' });
    assert.ok(deptResults.every(r => r.departmentId === 'research' || r.departmentId === undefined));
    assert.ok(!deptResults.some(r => r.id === written.id));
  });

  it('department scope: writing to another department is rejected', async () => {
    await assert.rejects(
      mem.write({
        kind: MEMORY_KINDS.FACT,
        title: 'Bad Write',
        body: 'Gamma writing command dept',
        scope: 'department',
        departmentId: 'command',
        origin: 'api',
        statedBy: 'agent-gamma'
      }, { agentId: 'agent-gamma' }),
      /cannot write to another department/
    );

    // Writing department scope without agent context: system mode, no enforcement
    const sys = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'System Write',
      body: 'no agent context',
      scope: 'department'
    });
    assert.ok(sys.id);
  });

  it('project scope: linked agents can read/write, unlinked cannot', async () => {
    // Alpha is linked to project Alpha
    const written = await mem.write({
      kind: MEMORY_KINDS.FACT,
      title: 'Alpha Plan',
      body: 'Project Alpha memory',
      scope: 'project',
      projectId: projectAlphaId,
      origin: 'api',
      statedBy: 'agent-alpha'
    }, { agentId: 'agent-alpha' });
    assert.strictEqual(written.projectId, projectAlphaId);

    // Beta is linked to project Alpha too -> cross-agent within project works
    const readByBeta = await mem.read(written.id, { agentId: 'agent-beta' });
    assert.ok(readByBeta);

    // Gamma is NOT linked to project Alpha -> cannot read
    const readByGamma = await mem.read(written.id, { agentId: 'agent-gamma' });
    assert.strictEqual(readByGamma, null);

    // Delta is not linked to any project -> cannot read
    const readByDelta = await mem.read(written.id, { agentId: 'agent-delta' });
    assert.strictEqual(readByDelta, null);

    // Gamma writing to project Alpha is rejected (not linked)
    await assert.rejects(
      mem.write({
        kind: MEMORY_KINDS.FACT,
        title: 'Bad Project',
        body: 'gamma not linked',
        scope: 'project',
        projectId: projectAlphaId,
        origin: 'api',
        statedBy: 'agent-gamma'
      }, { agentId: 'agent-gamma' }),
      /agent not linked to project/
    );

    // Project-scoped search only returns linked projects for the caller
    const results = await mem.search({ scope: 'project' }, { agentId: 'agent-delta' });
    assert.ok(!results.some(r => r.id === written.id));
  });

  it('project scope: missing projectId is rejected', async () => {
    await assert.rejects(
      mem.write({
        kind: MEMORY_KINDS.FACT,
        title: 'No Project',
        body: 'missing project id',
        scope: 'project',
        origin: 'api'
      }, { agentId: 'agent-alpha' }),
      /projectId is required/
    );
  });

  it('cross-agent search: org scope aggregates memories across agents', async () => {
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Alpha Fact', body: 'alpha only', scope: 'org', origin: 'commander', statedBy: 'agent-alpha' }, { agentId: 'agent-alpha' });
    await mem.write({ kind: MEMORY_KINDS.PROCEDURE, title: 'Gamma Proc', body: 'gamma only', scope: 'org', origin: 'api', statedBy: 'agent-gamma' }, { agentId: 'agent-gamma' });
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Delta Fact', body: 'delta only', scope: 'org', origin: 'commander', statedBy: 'agent-delta' }, { agentId: 'agent-delta' });

    // Alpha searches org scope: sees all three agents' memories (cross-agent)
    const results = await mem.search({ scope: 'org' }, { agentId: 'agent-alpha' });
    const titles = results.map(r => r.title);
    assert.ok(titles.includes('Alpha Fact'));
    assert.ok(titles.includes('Gamma Proc'));
    assert.ok(titles.includes('Delta Fact'));
    assert.strictEqual(results.length, 3);

    // Text query still applies within scope
    const filtered = await mem.search({ scope: 'org', query: 'gamma' }, { agentId: 'agent-alpha' });
    assert.strictEqual(filtered.length, 1);
    assert.strictEqual(filtered[0].title, 'Gamma Proc');

    // Kind filter within scope
    const byKind = await mem.search({ scope: 'org', kind: MEMORY_KINDS.PROCEDURE }, { agentId: 'agent-alpha' });
    assert.strictEqual(byKind.length, 1);
    assert.strictEqual(byKind[0].title, 'Gamma Proc');
  });

  it('cross-agent search: department scope is bounded by department', async () => {
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Cmd A', body: 'command a', scope: 'department', origin: 'commander', statedBy: 'agent-alpha' }, { agentId: 'agent-alpha' });
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Cmd B', body: 'command b', scope: 'department', origin: 'commander', statedBy: 'agent-beta' }, { agentId: 'agent-beta' });
    await mem.write({ kind: MEMORY_KINDS.FACT, title: 'Res A', body: 'research a', scope: 'department', departmentId: 'research', origin: 'api', statedBy: 'agent-gamma' }, { agentId: 'agent-gamma' });

    const results = await mem.search({ scope: 'department' }, { agentId: 'agent-alpha' });
    const titles = results.map(r => r.title);
    assert.ok(titles.includes('Cmd A'));
    assert.ok(titles.includes('Cmd B'));
    assert.ok(!titles.includes('Res A'));
    assert.strictEqual(results.length, 2);
  });

  it('unknown scope is rejected on write', async () => {
    await assert.rejects(
      mem.write({
        kind: MEMORY_KINDS.FACT,
        title: 'Bad Scope',
        body: 'unknown scope',
        scope: 'territory',
        origin: 'api'
      }, { agentId: 'agent-alpha' }),
      /unknown scope/
    );
  });
});
