/**
 * @fileoverview Minimal Workflow Engine — sequential stage execution through runAgentLoop
 *
 * A workflow is a ordered list of stages. Each stage specifies an agent, model,
 * tool usage, and consent requirements. Stages execute one at a time; each stage
 * runs runAgentLoop with a fresh messages array seeded with a stage prompt.
 * Results are recorded per stage and persisted via the factory store linkage.
 * @license MIT
 */

import { runAgentLoop } from './loop.js';
import { createUBus, UBUS_EVENTS } from './ubus.js';
import { logUsageReceipt } from './providers/factory.js';
import { randomUUID as cryptoRandomUUID } from 'crypto';

/**
 * Stage result record
 * @typedef {object} StageResult
 * @property {string} stageId
 * @property {string} name
 * @property {string} agentId
 * @property {string} model
 * @property {number} turns
 * @property {number} cost
 * @property {Array<object>} messages
 * @property {string} status - 'completed'|'failed'|'skipped'|'pending_approval'
 * @property {number} startedAt
 * @property {number} completedAt
 * @property {object} [error]
 */

/**
 * Workflow run record
 * @typedef {object} WorkflowRun
 * @property {string} id
 * @property {string} factoryId
 * @property {string} workflowId
 * @property {string} status - 'running'|'completed'|'failed'|'paused'
 * @property {string} currentStage
 * @property {StageResult[]} stageResults
 * @property {object} inputs
 * @property {object} outputs
 * @property {number} startedAt
 * @property {number} completedAt
 */

/**
 * Stage definition
 * @typedef {object} StageDef
 * @property {string} id
 * @property {string} name
 * @property {string} agentId - agent to run this stage
 * @property {string} model - model override (optional)
 * @property {string} prompt - system/user prompt for this stage
 * @property {string[]} tools - tool names allowed in this stage
 * @property {boolean} requiresApproval - if true, pause before execution
 * @property {number} maxTurns
 */

/**
 * Workflow definition
 * @typedef {object} WorkflowDef
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} factoryType - e.g. 'content'
 * @property {StageDef[]} stages
 */

/**
 * Create a workflow engine.
 * @param {object} options
 * @param {UBus} options.bus
 * @param {object} options.factoryStore - factory store (for linkage)
 * @param {object} options.toolRegistry - tool registry with dispatch
 * @param {Function} options.getProvider - (agent, runModel) => Promise<provider>
 * @param {Function} options.buildCapCtx - (agent, station) => capCtx
 * @param {Function} options.resolveRunModel - (agent, override) => {provider, modelId, reasoningEffort}
 * @param {Function} options.getAgent - (agentId) => agent record
 * @param {object} [options.metricsStore] - metrics store for persisting stage KPI records
 * @param {object} [options.limits] - default limits {maxTurns, maxTokens, maxCost}
 * @returns {object}
 */
export function createWorkflowEngine({
  bus,
  factoryStore,
  toolRegistry,
  getProvider,
  buildCapCtx,
  resolveRunModel,
  getAgent,
  transcript,
  metricsStore,
  limits = {}
}) {
  const emit = bus?.emitValidated?.bind(bus) || (() => {});

  const workflows = new Map(); // id -> WorkflowDef
  const runs = new Map(); // id -> WorkflowRun

  const defaultLimits = {
    maxTurns: limits.maxTurns || 25,
    maxTokens: limits.maxTokens || 50000,
    maxCost: limits.maxCost || 5.00,
    ...limits
  };

  /**
   * Register a workflow definition.
   * @param {WorkflowDef} def
   */
  function registerWorkflow(def) {
    if (!def.id || !def.stages || !Array.isArray(def.stages) || def.stages.length === 0) {
      throw new Error('Workflow must have an id and at least one stage');
    }
    workflows.set(def.id, def);
  }

  /**
   * Get a workflow definition by id.
   * @param {string} id
   * @returns {WorkflowDef|null}
   */
  function getWorkflow(id) {
    return workflows.get(id) || null;
  }

  /**
   * List all registered workflows.
   * @returns {WorkflowDef[]}
   */
  function listWorkflows() {
    return Array.from(workflows.values());
  }

  /**
   * Get a workflow run by id.
   * @param {string} id
   * @returns {WorkflowRun|null}
   */
  function getRun(id) {
    return runs.get(id) || null;
  }

  /**
   * List runs for a factory.
   * @param {string} factoryId
   * @returns {WorkflowRun[]}
   */
  function listRunsForFactory(factoryId) {
    return Array.from(runs.values()).filter(r => r.factoryId === factoryId);
  }

  /**
   * List all workflow runs (tasks) across factories, newest first.
   * @returns {WorkflowRun[]}
   */
  function listRuns() {
    return Array.from(runs.values()).sort((a, b) => b.startedAt - a.startedAt);
  }

  /**
   * Run a single stage through runAgentLoop.
   * @param {object} ctx
   * @param {StageDef} ctx.stage
   * @param {object} ctx.agent
   * @param {string} ctx.runId
   * @param {string} ctx.factoryId
   * @param {string} ctx.workflowId
   * @param {object} ctx.inputs - inputs passed into the workflow
   * @param {object} ctx.stageInputs - outputs from previous stages
   * @returns {Promise<StageResult>}
   */
  async function runStage({ stage, agent, runId, factoryId, workflowId, inputs, stageInputs }) {
    const stageRunId = `${runId}-stage-${stage.id}`;
    const startedAt = Date.now();

    emit(UBUS_EVENTS['workflow.step'], {
      factoryId, workflowId, runId, stageId: stage.id, stageName: stage.name,
      agentId: agent.id, status: 'started', timestamp: startedAt
    });

    // Resolve model for this stage
    const runModel = await resolveRunModel(agent, stage.model ? { modelId: stage.model } : undefined);

    // Get provider
    let provider;
    try {
      provider = await getProvider(agent, runModel);
    } catch (e) {
      const completedAt = Date.now();
      const result = {
        stageId: stage.id, name: stage.name, agentId: agent.id, model: runModel.modelId,
        turns: 0, cost: 0, messages: [], status: 'failed',
        startedAt, completedAt,
        error: { message: `Provider error: ${e.message}`, stage: 'provider' }
      };
      emit(UBUS_EVENTS['workflow.step'], {
        factoryId, workflowId, runId, stageId: stage.id, stageName: stage.name,
        agentId: agent.id, status: 'failed', timestamp: completedAt, error: result.error
      });
      return result;
    }

    // Build capability context (includes consent broker via permissions.js)
    const station = { rooms: [], agentPositions: {} };
    const capCtx = buildCapCtx(agent, station);

    // Build stage prompt with context from previous stages
    const contextSummary = stageInputs && Object.keys(stageInputs).length > 0
      ? `\n\nPrevious stage outputs:\n${JSON.stringify(stageInputs, null, 2)}`
      : '';

    const messages = [
      { role: 'system', content: `You are ${agent.name} (${agent.specialty || 'agent'}) in the NEBULA STATION Content Factory. ${stage.prompt}${contextSummary}` },
      { role: 'user', content: `Execute stage "${stage.name}" for workflow "${workflowId}". Inputs: ${JSON.stringify(inputs || {})}` }
    ];

    let turns = 0;
    let totalCost = 0;
    let stageMessages = [];
    let status = 'completed';
    let error = null;

    try {
      const result = await runAgentLoop({
        messages,
        provider,
        emit: bus.emitValidated.bind(bus),
        tools: toolRegistry,
        limits: {
          maxTurns: stage.maxTurns || defaultLimits.maxTurns,
          maxTokens: defaultLimits.maxTokens,
          maxCost: defaultLimits.maxCost
        },
        signal: AbortSignal.none,
        clock: () => Date.now(),
        cost: {
          calculate: (usage, model) => {
            // Track usage receipts
            try {
              const receipt = logUsageReceipt(runModel.provider, model, usage);
              totalCost += receipt.costUsd;
              return receipt.costUsd;
            } catch {
              return 0;
            }
          }
        },
        dispatch: toolRegistry.dispatch.bind(toolRegistry),
        capCtx,
        agentId: agent.id,
        runId: stageRunId,
        model: runModel.modelId,
        trigger: `workflow:${workflowId}:stage:${stage.id}`,
        transcript,
        streamId: `task:${runId}`
      });

      turns = result.turns;
      totalCost = result.cost;
      stageMessages = result.messages || [];
    } catch (e) {
      status = 'failed';
      error = { message: e.message, stage: 'runAgentLoop' };
      emit(UBUS_EVENTS['system.error'], {
        agentId: agent.id, runId: stageRunId, turn: turns,
        error: e.message, stage: `workflow:${workflowId}:${stage.id}`
      });
    }

    const completedAt = Date.now();

    const stageResult = {
      stageId: stage.id, name: stage.name, agentId: agent.id, model: runModel.modelId,
      turns, cost: totalCost, messages: stageMessages, status,
      startedAt, completedAt
    };

    if (error) stageResult.error = error;

    emit(UBUS_EVENTS['workflow.step'], {
      factoryId, workflowId, runId, stageId: stage.id, stageName: stage.name,
      agentId: agent.id, status, timestamp: completedAt, turns, cost: totalCost,
      ...(error ? { error } : {})
    });

    // Persist a per-agent KPI run record from real stage run data
    // (cost comes from logUsageReceipt totals accumulated in runAgentLoop).
    if (metricsStore) {
      await metricsStore.recordRun({
        id: stageRunId,
        agentId: agent.id,
        runId,
        kind: 'stage',
        status,
        cost: totalCost,
        turns,
        tokens: 0,
        startedAt,
        completedAt,
        model: runModel.modelId,
        trigger: `workflow:${workflowId}:stage:${stage.id}`,
        factoryId,
        workflowId,
        stageId: stage.id
      }).catch(() => {}); // metrics persistence must not fail a stage
    }

    return stageResult;
  }

  /**
   * Run a workflow end-to-end, executing stages sequentially.
   * @param {string} factoryId
   * @param {string} workflowId
   * @param {object} inputs - initial inputs for the workflow
   * @param {string} [trigger] - what triggered the run
   * @returns {Promise<WorkflowRun>}
   */
  async function runWorkflow(factoryId, workflowId, inputs = {}, trigger = 'manual') {
    const def = getWorkflow(workflowId);
    if (!def) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    // Verify factory exists and links this workflow
    if (factoryStore) {
      const factory = factoryStore.get(factoryId);
      if (!factory) {
        throw new Error(`Factory not found: ${factoryId}`);
      }
      if (!factory.workflows.includes(workflowId)) {
        throw new Error(`Factory ${factoryId} is not linked to workflow ${workflowId}`);
      }
    }

    const runId = randomUUID();
    const startedAt = Date.now();

    const run = {
      id: runId,
      factoryId,
      workflowId,
      status: 'running',
      currentStage: def.stages[0].id,
      stageResults: [],
      inputs,
      outputs: {},
      startedAt,
      completedAt: null
    };
    runs.set(runId, run);

    emit(UBUS_EVENTS['workflow.start'], {
      factoryId, workflowId, runId, trigger, stageCount: def.stages.length,
      timestamp: startedAt
    });

    let stageInputs = {}; // outputs from previous stages

    for (const stage of def.stages) {
      run.currentStage = stage.id;

      const agent = getAgent(stage.agentId);
      if (!agent) {
        const failed = {
          stageId: stage.id, name: stage.name, agentId: stage.agentId, model: 'n/a',
          turns: 0, cost: 0, messages: [], status: 'failed',
          startedAt: Date.now(), completedAt: Date.now(),
          error: { message: `Agent not found: ${stage.agentId}`, stage: 'agent' }
        };
        run.stageResults.push(failed);
        run.status = 'failed';
        run.completedAt = Date.now();
        emit(UBUS_EVENTS['workflow.end'], {
          factoryId, workflowId, runId, status: 'failed', stageId: stage.id,
          timestamp: run.completedAt
        });
        return run;
      }

      // If stage requires approval, check consent before proceeding
      if (stage.requiresApproval) {
        const capCtx = buildCapCtx(agent, { rooms: [], agentPositions: {} });
        const consentDecision = await capCtx.consent('workflow:approval', stage.id, { stageId: stage.id, agentId: agent.id });

        if (!consentDecision) {
          emit(UBUS_EVENTS['workflow.approval_required'], {
            factoryId, workflowId, runId, stageId: stage.id, stageName: stage.name,
            agentId: agent.id, status: 'denied', timestamp: Date.now()
          });
          const skipped = {
            stageId: stage.id, name: stage.name, agentId: stage.agentId, model: 'n/a',
            turns: 0, cost: 0, messages: [], status: 'skipped',
            startedAt: Date.now(), completedAt: Date.now(),
            error: { message: 'Stage requires human approval; consent denied', stage: 'consent' }
          };
          run.stageResults.push(skipped);
          continue;
        }

        emit(UBUS_EVENTS['workflow.approval_required'], {
          factoryId, workflowId, runId, stageId: stage.id, stageName: stage.name,
          agentId: agent.id, status: 'granted', timestamp: Date.now(), tier: consentDecision.tier
        });
      }

      const result = await runStage({
        stage, agent, runId, factoryId, workflowId, inputs, stageInputs
      });

      run.stageResults.push(result);

      // Store stage output for downstream stages
      if (result.status === 'completed' && result.messages.length > 0) {
        const lastMsg = result.messages[result.messages.length - 1];
        stageInputs[stage.id] = {
          agentId: result.agentId,
          model: result.model,
          turns: result.turns,
          cost: result.cost,
          lastMessage: lastMsg.content || lastMsg.tool_calls
        };
        run.outputs[stage.id] = stageInputs[stage.id];
      }

      if (result.status === 'failed') {
        run.status = 'failed';
        run.currentStage = stage.id;
        run.completedAt = Date.now();
        emit(UBUS_EVENTS['workflow.end'], {
          factoryId, workflowId, runId, status: 'failed', stageId: stage.id,
          timestamp: run.completedAt
        });
        return run;
      }
    }

    run.status = 'completed';
    run.currentStage = null;
    run.completedAt = Date.now();

    emit(UBUS_EVENTS['workflow.end'], {
      factoryId, workflowId, runId, status: 'completed',
      timestamp: run.completedAt, stageCount: def.stages.length
    });

    return run;
  }

  /**
   * Cancel/pause a running workflow.
   * @param {string} runId
   * @returns {boolean}
   */
  function cancelRun(runId) {
    const run = runs.get(runId);
    if (!run || run.status !== 'running') return false;
    run.status = 'paused';
    run.completedAt = Date.now();
    emit(UBUS_EVENTS['workflow.end'], {
      factoryId: run.factoryId, workflowId: run.workflowId, runId,
      status: 'paused', timestamp: run.completedAt
    });
    return true;
  }

  function randomUUID() {
    return typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : cryptoRandomUUID();
  }

  return {
    registerWorkflow,
    getWorkflow,
    listWorkflows,
    runWorkflow,
    getRun,
    listRunsForFactory,
    listRuns,
    cancelRun
  };
}

export default { createWorkflowEngine };
