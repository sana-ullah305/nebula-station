/**
 * @fileoverview Multi-Agent Team Orchestration — Agents collaborate in sequence
 * to produce real business output. Each team has a workflow of agents that
 * hand off work to each other, producing deliverables that can be monetized.
 * @license MIT
 */

import { runAgentLoop } from './loop.js';
import { randomUUID } from 'crypto';
import { join } from 'path';
import { CONTENT_TYPES } from './content-pipeline.js';

export const TEAM_STATUS = {
  IDLE: 'idle',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  PAUSED: 'paused'
};

export const TEAM_TYPES = {
  CONTENT_CREATION: 'content_creation',      // Researcher → Writer → Editor → Publisher
  PRODUCT_LISTING: 'product_listing',        // Researcher → Copywriter → SEO → Publisher
  SOCIAL_MEDIA: 'social_media',              // Strategist → Writer → Designer → Scheduler
  CODE_GENERATION: 'code_generation',        // Architect → Coder → Reviewer → Deployer
  DATA_ANALYSIS: 'data_analysis'             // Researcher → Analyst → Reporter → Presenter
};

/**
 * Create a team orchestrator
 * @param {object} options
 * @param {object} options.agentRoster - Map of agentId -> agent config
 * @param {object} options.getProvider - (agent, model) => provider
 * @param {object} options.toolRegistry - Tool registry with dispatch
 * @param {object} options.bus - Event bus
 * @param {object} options.mem - Memory core
 * @param {object} options.transcriptStore - Transcript store
 * @param {object} options.fs - File system module (fs/promises)
 * @param {object} options.workspacesRoot - Path to WORKSPACES
 */
export function createTeamOrchestrator(options) {
  const {
    agentRoster,
    getProvider,
    toolRegistry,
    bus,
    mem,
    transcriptStore,
    fs,
    workspacesRoot,
    contentPipeline,
    revenueTracker
  } = options;

  const teams = new Map(); // teamId -> team
  const teamHistory = new Map(); // teamId -> array of runs

  /**
   * Create a new team
   * @param {object} params
   * @returns {object} team
   */
  function createTeam({ name, type, agentIds, budget = 0, revenueTarget = 0 }) {
    const teamId = randomUUID();
    const team = {
      id: teamId,
      name,
      type,
      agentIds, // ordered list of agent IDs that collaborate
      budget, // max spend for this team
      revenueTarget, // revenue goal
      status: TEAM_STATUS.IDLE,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      totalRuns: 0,
      totalRevenue: 0,
      totalCost: 0,
      deliverables: [] // array of deliverable IDs produced
    };
    teams.set(teamId, team);
    return team;
  }

  /**
   * Run a team workflow — agents execute in sequence, passing output forward
   * @param {string} teamId
   * @param {object} input - { task, context, variables }
   * @returns {object} result
   */
  async function runTeam(teamId, input) {
    const team = teams.get(teamId);
    if (!team) throw new Error(`Team not found: ${teamId}`);
    if (team.status === TEAM_STATUS.RUNNING) throw new Error(`Team already running: ${teamId}`);

    team.status = TEAM_STATUS.RUNNING;
    team.updatedAt = Date.now();

    const runId = randomUUID();
    const teamRun = {
      id: runId,
      teamId,
      teamName: team.name,
      input,
      output: null,
      status: TEAM_STATUS.RUNNING,
      startedAt: Date.now(),
      completedAt: null,
      agentOutputs: [], // each agent's output in sequence
      totalCost: 0,
      totalTokens: 0,
      deliverables: []
    };

    try {
      let context = input.task || '';
      let variables = { ...input.variables };

      for (const agentId of team.agentIds) {
        const agent = agentRoster.get(agentId);
        if (!agent) {
          bus.emitValidated('team.agent.missing', { teamId, agentId });
          continue;
        }

        const runModel = resolveRunModel(agent, undefined);
        const provider = await getProvider(agent, runModel);

        // Build messages: system prompt + context from previous agents
        const systemPrompt = buildSystemPrompt(agent, team.type, context);
        const messages = [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: context }
        ];

        let agentOutput = '';
        let agentTurns = 0;
        let agentCost = 0;

        try {
          const result = await runAgentLoop({
            messages,
            provider,
            emit: bus.emitValidated.bind(bus),
            tools: toolRegistry,
            limits: { maxTurns: 10, maxTokens: 20000, maxCost: 2.00 },
            signal: AbortSignal.none,
            cost: {
              calculate: (usage, model) => {
                // Track cost per agent
                return 0; // cost tracked via logUsageReceipt inside runAgentLoop
              }
            },
            dispatch: toolRegistry.dispatch.bind(toolRegistry),
            capCtx: { canUse: () => true, consent: () => 'granted' },
            agentId,
            runId: `${teamRun.id}-${agentId}`,
            model: runModel.modelId,
            trigger: 'team',
            mem,
            transcript: transcriptStore,
            streamId: `team-${teamId}-${agentId}-${runId}`
          });

          // Get the assistant's output (last assistant message)
          const assistantMsgs = result.messages.filter(m => m.role === 'assistant');
          if (assistantMsgs.length > 0) {
            agentOutput = assistantMsgs[assistantMsgs.length - 1].content || '';
          }
          agentTurns = result.turns || 0;
          agentCost = result.cost || 0;
        } catch (e) {
          bus.emitValidated('team.agent.error', { teamId, agentId, error: e.message });
          agentOutput = `[ERROR: ${e.message}]`;
        }

        teamRun.agentOutputs.push({
          agentId,
          agentName: agent.name,
          agentSpecialty: agent.specialty,
          output: agentOutput,
          turns: agentTurns,
          cost: agentCost,
          completedAt: Date.now()
        });

        teamRun.totalCost += agentCost;
        team.totalCost += agentCost;

        // Pass output to next agent as context
        context = `${context}\n\n---\nPrevious agent (${agent.name}, ${agent.specialty}) output:\n${agentOutput}`;
        variables[`${agentId}_output`] = agentOutput;
      }

      teamRun.output = context;
      teamRun.status = TEAM_STATUS.COMPLETED;
      teamRun.completedAt = Date.now();

      team.status = TEAM_STATUS.COMPLETED;
      team.totalRuns++;
      team.updatedAt = Date.now();

      // Produce deliverable from team output
      let deliverableResult = null;
      if (contentPipeline) {
        try {
          deliverableResult = await contentPipeline.produceTeamOutput({
            teamId,
            teamRunId: runId,
            title: input.task,
            content: teamRun.output,
            agentOutputs: teamRun.agentOutputs,
            type: team.type === TEAM_TYPES.CONTENT_CREATION ? CONTENT_TYPES.ARTICLE : CONTENT_TYPES.REPORT,
            price: team.revenueTarget > 0 ? team.revenueTarget / 10 : 0
          });
          teamRun.deliverables.push(deliverableResult);
          team.deliverables.push(deliverableResult.id);
        } catch (e) {
          bus.emitValidated('team.deliverable.error', { teamId, runId, error: e.message });
        }
      }

      // Emit team completion event
      bus.emitValidated('team.run.completed', {
        teamId,
        runId: teamRun.id,
        output: teamRun.output,
        agentOutputs: teamRun.agentOutputs,
        totalCost: teamRun.totalCost
      });

      return teamRun;
    } catch (e) {
      teamRun.status = TEAM_STATUS.FAILED;
      teamRun.completedAt = Date.now();
      team.status = TEAM_STATUS.FAILED;
      team.updatedAt = Date.now();
      bus.emitValidated('team.run.failed', { teamId, runId, error: e.message });
      throw e;
    }
  }

  /**
   * Get team by ID
   */
  function getTeam(teamId) {
    return teams.get(teamId);
  }

  /**
   * List all teams
   */
  function listTeams() {
    return Array.from(teams.values());
  }

  /**
   * Resolve model for an agent (helper)
   */
  function resolveRunModel(agent, taskOverride) {
    if (taskOverride && taskOverride.provider && taskOverride.modelId) {
      return { provider: taskOverride.provider, modelId: taskOverride.modelId };
    }
    if (agent.model) {
      return { provider: agent.model.provider || 'openai-compatible', modelId: agent.model.modelId };
    }
    return { provider: 'openai-compatible', modelId: 'kilo-auto/free' };
  }

  /**
   * Build system prompt for an agent in a team context
   */
  function buildSystemPrompt(agent, teamType, context) {
    const specialty = agent.specialty || 'generalist';
    const role = agent.role || agent.name;
    const basePrompt = `You are ${agent.name}, a ${specialty} in the NEBULA STATION team system.
Your role: ${role}.
Your task: Complete your assigned part of the team workflow and produce high-quality output.
Be thorough, specific, and actionable. Do not say "I cannot" — do the work.
Output only your final result, no meta-commentary.`;

    const teamTypePrompts = {
      [TEAM_TYPES.CONTENT_CREATION]: `\nTeam: Content Creation Pipeline.
You are part of a content team. Your output will be passed to the next agent.
Focus on high-quality, publishable content that can be sold or used for business.`,
      [TEAM_TYPES.PRODUCT_LISTING]: `\nTeam: Product Listing Pipeline.
You are part of an e-commerce team creating product listings.
Focus on compelling copy, SEO keywords, and conversion-oriented content.`,
      [TEAM_TYPES.SOCIAL_MEDIA]: `\nTeam: Social Media Pipeline.
You are part of a social media team.
Focus on engaging, shareable content with hashtags and calls to action.`,
      [TEAM_TYPES.CODE_GENERATION]: `\nTeam: Code Generation Pipeline.
You are part of a software team.
Focus on clean, production-ready code with documentation.`,
      [TEAM_TYPES.DATA_ANALYSIS]: `\nTeam: Data Analysis Pipeline.
You are part of an analytics team.
Focus on actionable insights, metrics, and recommendations.`
    };

    return basePrompt + (teamTypePrompts[teamType] || '');
  }

  return {
    createTeam,
    runTeam,
    getTeam,
    listTeams,
    TEAM_STATUS,
    TEAM_TYPES
  };
}