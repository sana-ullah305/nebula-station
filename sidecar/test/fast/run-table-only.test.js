import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { createRunTable } from '../../concurrency.js';

describe('Run Table', () => {
  let runTable;
  
  before(() => {
    runTable = createRunTable();
  });
  
  it('should register and track runs', () => {
    const controller = new AbortController();
    runTable.register('run-1', 'agent-1', controller, { model: 'gpt-4o' });
    
    const run = runTable.get('run-1');
    assert.ok(run);
    assert.strictEqual(run.agentId, 'agent-1');
    assert.strictEqual(run.metadata.model, 'gpt-4o');
  });
  
  it('should stop runs', () => {
    const controller = new AbortController();
    runTable.register('run-2', 'agent-1', controller);
    
    assert.strictEqual(controller.signal.aborted, false);
    runTable.stop('run-2');
    assert.strictEqual(controller.signal.aborted, true);
  });
  
  it('should list runs per agent', () => {
    // Clear any existing runs
    const allRuns = runTable.list();
    for (const run of allRuns) {
      runTable.unregister(run.runId);
    }
    
    const controller1 = new AbortController();
    const controller2 = new AbortController();
    const controller3 = new AbortController();
    
    runTable.register('run-3', 'agent-2', controller1);
    runTable.register('run-4', 'agent-2', controller2);
    runTable.register('run-5', 'agent-3', controller3);
    
    const agent2Runs = runTable.listForAgent('agent-2');
    assert.strictEqual(agent2Runs.length, 2);
    
    const allRunsAfter = runTable.list();
    assert.strictEqual(allRunsAfter.length, 3);
  });
  
  it('should unregister on end', () => {
    const controller = new AbortController();
    runTable.register('run-6', 'agent-1', controller);
    
    runTable.unregister('run-6');
    assert.strictEqual(runTable.get('run-6'), null);
  });
});
