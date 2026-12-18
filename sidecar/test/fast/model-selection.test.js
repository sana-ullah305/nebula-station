/**
 * @fileoverview Model selection per-agent + per-task (T015)
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { resolveRunModel, getProvider } from '../../index.js';

const agentWithModel = {
  id: 'agent-forge',
  name: 'FORGE',
  model: { provider: 'openrouter', modelId: 'anthropic/claude-3.5-sonnet', reasoningEffort: 'medium' }
};
const agentWithoutModel = { id: 'agent-nova', name: 'NOVA' };

describe('Model selection', () => {
  it('uses agent config when no task override', () => {
    const model = resolveRunModel(agentWithModel);
    assert.strictEqual(model.provider, 'openrouter');
    assert.strictEqual(model.modelId, 'anthropic/claude-3.5-sonnet');
    assert.strictEqual(model.reasoningEffort, 'medium');
  });

  it('task override replaces agent config entirely', () => {
    const model = resolveRunModel(agentWithModel, {
      provider: 'ollama',
      modelId: 'llama3',
      reasoningEffort: 'low'
    });
    assert.strictEqual(model.provider, 'ollama');
    assert.strictEqual(model.modelId, 'llama3');
    assert.strictEqual(model.reasoningEffort, 'low');
  });

  it('partial task override keeps agent config for unspecified fields', () => {
    const model = resolveRunModel(agentWithModel, { modelId: 'anthropic/claude-3-opus' });
    assert.strictEqual(model.provider, 'openrouter');
    assert.strictEqual(model.modelId, 'anthropic/claude-3-opus');
    assert.strictEqual(model.reasoningEffort, 'medium');
  });

  it('provider-only task override keeps agent modelId', () => {
    const model = resolveRunModel(agentWithModel, { provider: 'anthropic' });
    assert.strictEqual(model.provider, 'anthropic');
    assert.strictEqual(model.modelId, 'anthropic/claude-3.5-sonnet');
  });

  it('falls back to defaults when agent has no model config', () => {
    const model = resolveRunModel(agentWithoutModel);
    assert.strictEqual(model.provider, 'openrouter');
    assert.strictEqual(model.modelId, 'anthropic/claude-3.5-sonnet');
    assert.strictEqual(model.reasoningEffort, null);
  });

  it('falls back to defaults when agent is undefined', () => {
    const model = resolveRunModel(undefined);
    assert.strictEqual(model.provider, 'openrouter');
    assert.strictEqual(model.modelId, 'anthropic/claude-3.5-sonnet');
  });

  it('task override wins over defaults with a model-less agent', () => {
    const model = resolveRunModel(agentWithoutModel, { provider: 'gemini', modelId: 'gemini-1.5-pro' });
    assert.strictEqual(model.provider, 'gemini');
    assert.strictEqual(model.modelId, 'gemini-1.5-pro');
  });

  it('getProvider returns a provider for the agent model', async () => {
    const provider = await getProvider(agentWithModel);
    assert.ok(provider);
    assert.ok(typeof provider.stream === 'function');
  });

  it('getProvider caches the same instance for the same agent', async () => {
    const first = await getProvider(agentWithModel);
    const second = await getProvider(agentWithModel);
    assert.strictEqual(first, second);
  });

  it('getProvider uses the per-run runModel (task override)', async () => {
    const runModel = resolveRunModel(agentWithModel, { modelId: 'anthropic/claude-3-opus' });
    const provider = await getProvider(agentWithModel, runModel);
    assert.ok(provider);
    assert.ok(typeof provider.stream === 'function');
    assert.notStrictEqual(runModel.modelId, agentWithModel.model.modelId);
  });
});
