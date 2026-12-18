/**
 * @fileoverview Consent Broker tests — 4-tier ladder
 * @license MIT
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createConsentBroker, dangerKey, isHardlinePath } from '../../permissions.js';
import { tmpdir } from 'os';
import { join } from 'path';

const ROOT = join(tmpdir(), `nebula-consent-${Date.now()}`);

function broker(opts = {}) {
  return createConsentBroker({
    workspaceRoot: ROOT,
    getFullAccess: opts.getFullAccess ?? (() => false),
    askHuman: opts.askHuman ?? (async () => false)
  });
}

describe('Consent Broker — 4-tier ladder', () => {
  it('dangerKey combines capability and scope', () => {
    assert.strictEqual(dangerKey('cabinet', 'write'), 'cabinet:write');
  });

  it('isHardlinePath protects env/git/ssh and credential paths', () => {
    assert.ok(isHardlinePath('.env'));
    assert.ok(isHardlinePath('dir/.env'));
    assert.ok(isHardlinePath('.git/config'));
    assert.ok(isHardlinePath('.ssh/id_rsa'));
    assert.ok(isHardlinePath('.aws/credentials'));
    assert.ok(!isHardlinePath('notes.txt'));
    assert.ok(!isHardlinePath('env.md'));
  });

  it('TIER 1 hardline: cabinet:write on .env is denied even with full access', async () => {
    const b = broker({ getFullAccess: () => true });
    const decision = await b.check('cabinet', 'write', { path: '.env' });
    assert.strictEqual(decision.granted, false);
    assert.strictEqual(decision.tier, 'hardline');
  });

  it('TIER 2 bypass: full access grants non-hardline mutations', async () => {
    const b = broker({ getFullAccess: () => true });
    const decision = await b.check('cabinet', 'write', { path: 'safe.txt' });
    assert.strictEqual(decision.granted, true);
    assert.strictEqual(decision.tier, 'bypass');
  });

  it('TIER 3 cache: a session grant is honored without re-asking', async () => {
    const b = broker();
    await b.grant('cabinet', 'read', false, 'session');
    const decision = await b.check('cabinet', 'read', { path: 'README.md' });
    assert.strictEqual(decision.granted, true);
    assert.strictEqual(decision.tier, 'cache');
  });

  it('TIER 3 cache: revoked grant falls through to resolve', async () => {
    const b = broker();
    await b.grant('cabinet', 'write', false, 'session');
    await b.revoke('cabinet', 'write');
    const decision = await b.check('cabinet', 'write', { path: 'safe.txt' });
    assert.strictEqual(decision.granted, false);
    assert.strictEqual(decision.tier, 'resolve'); // autonomous mode, no askHuman
  });

  it('TIER 4 resolve: read-only non-network operations auto-allow', async () => {
    const b = broker();
    const decision = await b.check('cabinet', 'read', { path: 'package.json' });
    assert.strictEqual(decision.granted, true);
    assert.strictEqual(decision.tier, 'resolve');
  });

  it('TIER 4 resolve: mutations default-deny in autonomous mode', async () => {
    const b = createConsentBroker({ workspaceRoot: ROOT, getFullAccess: () => false });
    const decision = await b.check('cabinet', 'write', { path: 'safe.txt' });
    assert.strictEqual(decision.granted, false);
    assert.strictEqual(decision.tier, 'resolve');
    assert.ok(/autonomous/i.test(decision.reason));
  });

  it('TIER 4 resolve: askHuman denial yields "Human denied"', async () => {
    const b = broker();
    const decision = await b.check('cabinet', 'write', { path: 'safe.txt' });
    assert.strictEqual(decision.granted, false);
    assert.strictEqual(decision.tier, 'resolve');
    assert.strictEqual(decision.reason, 'Human denied');
  });

  it('TIER 4 resolve: askHuman grants consent when interactive', async () => {
    let asked = null;
    const b = broker({ askHuman: async (dk, scope, args) => { asked = { dk, scope, args }; return true; } });
    const decision = await b.check('cabinet', 'write', { path: 'safe.txt' });
    assert.strictEqual(decision.granted, true);
    assert.strictEqual(decision.tier, 'resolve');
    assert.strictEqual(asked.dk, 'cabinet:write');
  });

  it('grant + revoke persist in cache/standing grants', async () => {
    const b = broker();
    await b.grant('cabinet', 'write', true, 'commander');
    assert.strictEqual(b.cache.get('cabinet:write')?.granted, true);
    await b.revoke('cabinet', 'write');
    assert.strictEqual(b.cache.has('cabinet:write'), false);
  });
});
