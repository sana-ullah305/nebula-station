/**
 * @fileoverview NEBULA STATION Sidecar — Agent Runtime Entry Point
 * @license MIT
 */

import { createServer } from 'http';
import { promises as fs } from 'fs';
import { join, resolve, dirname, basename } from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';

import { createUBus, UBUS_EVENTS } from './ubus.js';
import { selectProvider, selectProviderWithFallback, logUsageReceipt } from './providers/factory.js';
import { DEFAULT_FALLBACK_CHAINS } from './providers/fallback-chain.js';
import { getCostSummary } from './providers/usage-receipts.js';
import { makeRegistry, registerBuiltinFamilies } from './tools/registry.js';
import { registerMCPTools } from './tools/builtin/mcp.js';
import { createMCPManager } from './mcp/manager.js';
import { createConsentBroker, createStandingGrantManager } from './permissions.js';
import { createApprovalsStore } from './approvals.js';
import { createNotificationsStore, NOTIFICATION_TYPE } from './notifications.js';
import { createWorkspaceLease } from './workspace-lease.js';
import { checkOperation, isHardlinePath, POSTURES, validateWorkspacePath } from './workspace-safety.js';
import { createTranscriptStore, ROW_KINDS } from './transcriptstore.js';
import { createMemCore } from './memcore.js';
import { createConcurrencyGate, createRunTable } from './concurrency.js';
import { resolveTools, createCapGate, attenuate } from './capability/resolve.js';
import { CAP_REGISTRY } from './capability/registry.js';
import { atomicRead, atomicWrite, ensureDir, listFiles } from './persistence.js';
import { createFactoryStore } from './factory-store.js';
import { createNightShift } from './nightshift.js';
import { createCronDriver } from './cron.js';
import { createDeliverableStore } from './deliverables/index.js';
import { runAgentLoop } from './loop.js';
import { createWorkflowEngine } from './workflow.js';
import { createMetricsStore } from './metrics-store.js';
import { CONTENT_FACTORY_WORKFLOW } from './workflows/content-factory.js';
import { SOFTWARE_FACTORY_WORKFLOW } from './workflows/software-factory.js';
import { createTeamOrchestrator, TEAM_TYPES, TEAM_STATUS } from './teams.js';
import { createContentPipeline, CONTENT_TYPES, generateFromTemplate } from './content-pipeline.js';
import { createRevenueTracker, REVENUE_SOURCE } from './revenue-tracker.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, '..');
const WORKSPACES_ROOT = resolve(PROJECT_ROOT, 'WORKSPACES');

// Global instances
const bus = createUBus();
let agentRoster = [];
let providerInstances = new Map();
let toolRegistry = null;
let mcpManager = null;
let consentBroker = null;
let standingGrants = null;
let approvals = null;
let notifications = null;
let workspaceLease = null;
let transcriptStore = null;
let memCore = null;
let concurrencyGate = null;
let runTable = null;
let factoryStore = null;
let deliverableStore = null;
// System settings state (security + autonomy + backup) — persisted to
// WORKSPACES/settings.json. This is real system state, not a simulation.
let settings = null;
const SETTINGS_PATH = join(WORKSPACES_ROOT, 'settings.json');
const BACKUPS_ROOT = join(WORKSPACES_ROOT, 'backups');
// Autonomy drivers behind the settings autonomy toggles (real system state).
let nightshift = null;
let cronDriver = null;
// Conversations (per-agent, per-task, delegation threads) — T039
let conversations = new Map();   // id -> conversation
let conversationSeq = 0;
const CONVERSATIONS_PATH = join(WORKSPACES_ROOT, 'conversations.json');
let workflowEngine = null;
let metricsStore = null;
// Revenue-generating subsystems
let teamOrchestrator = null;
let contentPipeline = null;
let revenueTracker = null;

// Provider management state (configured providers + health/models cache)
let providerConfigs = new Map();
let providerSeq = 0;
const PROVIDERS_PATH = join(WORKSPACES_ROOT, 'providers.json');

// Department / capability grant state (T041).
// NOTE: sidecar has no persistent world model (there is no sidecar/worldmodel.js
// and rooms/objects are passed per-run to resolveTools), so the department layout
// below is a minimal non-persistent seed mirroring the frontend station map (T011).
// Capability grants are tracked in memory only and are lost on restart.
const DEPARTMENTS = [
  { id: 'bridge', name: 'Command Center', type: 'bridge', objects: ['computer', 'orchestrator'] },
  { id: 'research', name: 'Research Laboratory', type: 'research', objects: ['dish', 'cabinet', 'notebook'] },
  { id: 'engineering', name: 'Factory Bay', type: 'engineering', objects: ['workbench', 'cabinet', 'notebook'] },
  { id: 'studio', name: 'Creative Studio', type: 'studio', objects: ['studio', 'cabinet', 'notebook'] },
  { id: 'mess', name: 'Comms Department', type: 'mess', objects: ['dish', 'cabinet', 'notebook'] },
  { id: 'quarters', name: 'Finance/Dev Lab', type: 'quarters', objects: ['computer', 'cabinet', 'notebook'] },
  { id: 'workshop', name: 'Storage/OUTBOX', type: 'workshop', objects: ['cabinet', 'notebook'] },
];

/** Capability ids granted by a single object type (from the capability registry). */
function capsForObject(objectType) {
  const grants = CAP_REGISTRY[objectType];
  if (!grants) return [];
  return grants.flatMap((g) => (typeof g === 'string' ? [g] : [g.capId]));
}

/** Capability ids granted by a department's placed objects (deduplicated). */
function capsForDepartment(dept) {
  const seen = new Set();
  for (const objectType of dept.objects || []) {
    for (const cap of capsForObject(objectType)) seen.add(cap);
  }
  return [...seen];
}

/** In-memory capability grants keyed by `{departmentId}:{objectType}:{capId}`. */
const capabilityGrants = new Map();
function grantKey(departmentId, objectType, capId) {
  return `${departmentId}:${objectType}:${capId}`;
}

// Normalize provider getModels() output into a flat array of { id, display_name }.
function normalizeModels(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object' && Array.isArray(raw.data)) return raw.data;
  return [];
}

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

// System-wide defaults used when neither a task override nor an agent
// config specifies a provider or model.
const DEFAULT_PROVIDER = 'openrouter';
const DEFAULT_MODEL = 'anthropic/claude-3.5-sonnet';

/**
 * Resolve the provider + model for a single run.
 * Resolution order: task override > agent config (roster) > default.
 * @param {object} agent - Agent record from the roster (may have .model)
 * @param {object} [taskOverride] - Per-task { provider, modelId, reasoningEffort }
 * @returns {{ provider: string, modelId: string, reasoningEffort: string|null }}
 */
function resolveRunModel(agent, taskOverride) {
  const agentModel = agent?.model || {};
  return {
    provider: taskOverride?.provider ?? agentModel?.provider ?? DEFAULT_PROVIDER,
    modelId: taskOverride?.modelId ?? agentModel?.modelId ?? DEFAULT_MODEL,
    reasoningEffort: taskOverride?.reasoningEffort ?? agentModel?.reasoningEffort ?? null
  };
}

/**
 * Look up stored provider credentials (API key, base URL) by provider name.
 * Provider configs are managed via the Provider Management UI (providers.json).
 * @param {string} providerName
 * @returns {object|null}
 */
function findProviderConfig(providerName) {
  if (!providerName) return null;
  for (const cfg of providerConfigs.values()) {
    if (cfg.provider === providerName) return cfg;
  }
  return null;
}

function listProviders() {
  const providers = [];
  for (const [id, cfg] of providerConfigs) {
    providers.push({
      id,
      provider: cfg.provider,
      keyMasked: maskKey(cfg.key),
      baseUrl: cfg.baseUrl || '',
      modelId: cfg.modelId || '',
      reasoningEffort: cfg.reasoningEffort || null,
      health: !!cfg.health,
      latencyMs: cfg.latencyMs || null,
      healthCheckedAt: cfg.healthCheckedAt || null,
      models: cfg.models || [],
      modelsCount: (cfg.models || []).length,
      modelsFetchedAt: cfg.modelsFetchedAt || null,
      createdAt: cfg.createdAt,
      updatedAt: cfg.updatedAt
    });
  }
  return providers;
}

async function loadProviders() {
  try {
    const data = await atomicRead(PROVIDERS_PATH, { providers: [] });
    providerSeq = 0;
    for (const cfg of data.providers || []) {
      cfg.id = cfg.id || `prov_${++providerSeq}`;
      if (cfg.id.match(/prov_(\d+)/)) {
        const n = Number(cfg.id.match(/prov_(\d+)/)[1]);
        if (n > providerSeq) providerSeq = n;
      }
      providerConfigs.set(cfg.id, cfg);
    }
  } catch {
    providerConfigs = new Map();
  }
}

async function saveProviders() {
  await atomicWrite(PROVIDERS_PATH, { providers: Array.from(providerConfigs.values()) });
}

// Instantiate a provider from stored config and run its health check.
async function healthCheckProvider(cfg) {
  const start = Date.now();
  try {
    const provider = await selectProvider({
      provider: cfg.provider,
      key: cfg.key,
      baseUrl: cfg.baseUrl,
      modelId: cfg.modelId,
      reasoningEffort: cfg.reasoningEffort,
      bus
    });
    const ok = await provider.healthCheck();
    return { ok: !!ok, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - start, error: e.message };
  }
}

// Fetch (and catalog-cache) models for a stored provider config.
async function fetchProviderModels(cfg) {
  try {
    const provider = await selectProvider({
      provider: cfg.provider,
      key: cfg.key,
      baseUrl: cfg.baseUrl,
      modelId: cfg.modelId,
      reasoningEffort: cfg.reasoningEffort,
      bus
    });
    const raw = await provider.getModels();
    const models = normalizeModels(raw).map(m => ({
      id: m.id || m.name || 'unknown',
      display_name: m.display_name || m.name || m.id || 'unknown'
    }));
    return { models, error: null };
  } catch (e) {
    return { models: [], error: e.message };
  }
}

// Initialize all subsystems
/**
 * Default system settings. Every field is real, persisted system state:
 * security (consent mode, E-STOP, budget caps) and autonomy (night shift,
 * scheduled execution, autonomous mode) plus backup bookkeeping.
 * @type {object}
 */
const DEFAULT_SETTINGS = {
  version: 1,
  updatedAt: 0,
  security: {
    // 'interactive' (ask/deny via consent ladder) | 'autonomous' (deny by
    // default, no human prompt) | 'full-access' (bypass tier).
    consentMode: 'interactive',
    estop: false,
    budgetCaps: { perRunUsd: 10.00, perDayUsd: 100.00, perAgentUsd: 10.00 }
  },
  autonomy: {
    nightShift: { enabled: false },
    scheduledExecution: false,
    autonomousMode: false
  },
  backup: {
    lastBackupAt: null,
    lastRestoreAt: null,
    backupCount: 0
  }
};

/**
 * Load settings from disk, falling back to defaults.
 * @returns {Promise<object>}
 */
async function loadSettings() {
  try {
    const data = await atomicRead(SETTINGS_PATH, null);
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return {
        ...DEFAULT_SETTINGS,
        ...data,
        security: { ...DEFAULT_SETTINGS.security, ...(data.security || {}) },
        autonomy: { ...DEFAULT_SETTINGS.autonomy, ...(data.autonomy || {}) },
        backup: { ...DEFAULT_SETTINGS.backup, ...(data.backup || {}) }
      };
    }
  } catch {
    // fall through to defaults
  }
  return { ...DEFAULT_SETTINGS };
}

/**
 * Persist settings to disk (atomic write).
 * @returns {Promise<void>}
 */
async function saveSettings() {
  settings.updatedAt = Date.now();
  await atomicWrite(SETTINGS_PATH, settings);
}

/**
 * Apply autonomy settings to the live night shift / cron drivers so the
 * settings toggle real system behaviour, not a UI-only flag.
 * @returns {Promise<void>}
 */
async function applySettings() {
  if (nightshift) {
    const ns = nightshift.getStatus();
    if (settings.security.estop && !ns.estop) await nightshift.estop();
    if (!settings.security.estop && ns.estop) await nightshift.resetEstop();
    if (settings.autonomy.nightShift.enabled) nightshift.start();
    else nightshift.stop();
  }
  if (cronDriver) {
    if (settings.autonomy.scheduledExecution) cronDriver.start();
    else cronDriver.stop();
  }
}
/**
 * (Test support) Load persisted settings and wire the autonomy drivers so the
 * settings API can be exercised without starting the HTTP server. Stops any
 * previously wired drivers first so re-initialization is safe in tests.
 * @returns {Promise<{ nightshift: object, cronDriver: object }>}
 */
export async function initSettingsForTest() {
  if (nightshift) nightshift.stop();
  if (cronDriver) cronDriver.stop();
  settings = await loadSettings();
  nightshift = createNightShift({
    workspacesRoot: WORKSPACES_ROOT,
    getAgentRoster: () => agentRoster,
    dispatchRun,
    bus
  });
  await nightshift.load();
  cronDriver = createCronDriver({
    workspacesRoot: WORKSPACES_ROOT,
    dispatchRun,
    bus
  });
  await applySettings();
  return { nightshift, cronDriver };
}

/**
 * (Test support) Stop the autonomy drivers wired by initSettingsForTest().
 * @returns {void}
 */
export function teardownSettingsForTest() {
  if (nightshift) nightshift.stop();
  if (cronDriver) cronDriver.stop();
}



/**
 * Run a single agent turn. Wires the autonomy settings (night shift, scheduled
 * execution) to real agent runs via the normal agent loop.
 * @param {string} agentId
 * @param {string} task - user task / instruction for the agent
 * @returns {Promise<void>}
 */
async function dispatchRun(agentId, task) {
  const agent = getAgent(agentId);
  if (!agent) throw new Error(`Agent not found: ${agentId}`);
  const runModel = resolveRunModel(agent, undefined);
  const provider = await getProvider(agent, runModel);
  const capCtx = buildCapCtx(agent, { rooms: [], agentPositions: {} });
  const runId = randomUUID();
  const streamId = `autonomy-${agentId}-${runId}`;
  const startedAt = Date.now();
  let runStatus = 'completed';
  let runResult;
  try {
    runResult = await runAgentLoop({
      messages: [{ role: 'user', content: String(task) }],
      provider,
      emit: bus.emitValidated.bind(bus),
      tools: toolRegistry,
      limits: { maxTurns: 10, maxTokens: 20000, maxCost: 2.00 },
      signal: AbortSignal.none,
      cost: {
        calculate: (usage, model) => {
          const receipt = logUsageReceipt(runModel.provider, model, usage);
          return receipt.costUsd;
        }
      },
      dispatch: toolRegistry.dispatch.bind(toolRegistry),
      capCtx,
      agentId,
      runId,
      model: runModel.modelId,
      trigger: 'autonomy',
      mem: memCore,
      transcript: transcriptStore,
      streamId
    });
  } catch (e) {
    runStatus = 'failed';
    throw e;
  } finally {
    if (metricsStore) {
      await metricsStore.recordRun({
        id: runId,
        agentId,
        runId,
        kind: 'loop',
        status: runStatus,
        cost: runResult ? runResult.cost : 0,
        turns: runResult ? runResult.turns : 0,
        tokens: runResult ? runResult.totalTokens : 0,
        startedAt,
        completedAt: Date.now(),
        model: runModel.modelId,
        trigger: 'autonomy'
      }).catch(() => {}); // metrics persistence must not fail a run
    }
  }
}

async function initialize() {
  // Ensure workspaces directory
  await ensureDir(WORKSPACES_ROOT);
  
  // Load system settings (persisted real state) before the consent broker so
  // consent mode can gate full access.
  settings = await loadSettings();
  
  // Load agent roster
  await loadAgentRoster();
  
  // Initialize factory store (WORKSPACES/factories.json)
  factoryStore = createFactoryStore({ workspacesRoot: WORKSPACES_ROOT, agentRoster });
  await factoryStore.load();

  // Initialize deliverable store (WORKSPACES/deliverables.library.json)
  deliverableStore = createDeliverableStore({ workspacesRoot: WORKSPACES_ROOT });
  await deliverableStore.load();

  // Initialize transcript store (per-workstream transcripts, incl. task streams)
  transcriptStore = createTranscriptStore({ transcriptsRoot: join(WORKSPACES_ROOT, 'transcripts'), bus });

  // Initialize metrics store (persisted agent-run KPI records) before the
  // workflow engine so stage runs can be attributed to agents.
  metricsStore = createMetricsStore({ workspacesRoot: WORKSPACES_ROOT });
  await metricsStore.load();

  // Initialize workflow engine and register the Content Factory workflow
  workflowEngine = createWorkflowEngine({
    bus,
    factoryStore,
    toolRegistry,
    getProvider,
    buildCapCtx,
    resolveRunModel,
    getAgent,
    transcript: transcriptStore,
    metricsStore,
    limits: { maxTurns: 25, maxTokens: 50000, maxCost: 5.00 }
  });
  workflowEngine.registerWorkflow(CONTENT_FACTORY_WORKFLOW);
  workflowEngine.registerWorkflow(SOFTWARE_FACTORY_WORKFLOW);

    // Initialize tool registry (must come before team orchestrator)
    toolRegistry = makeRegistry({
      clamp: { perResultPercent: 0.15, perTurnPercent: 0.30, perResultFloor: 8000, perTurnFloor: 16000 }
    });

    // Initialize revenue-generating subsystems
    revenueTracker = createRevenueTracker({ workspacesRoot: WORKSPACES_ROOT });
    await revenueTracker.load();

    contentPipeline = createContentPipeline({
      outputDir: join(WORKSPACES_ROOT, 'content-output'),
      deliverableStore,
      revenueTracker
    });
    await contentPipeline.init();

    teamOrchestrator = createTeamOrchestrator({
     agentRoster: new Map(agentRoster.map(a => [a.id, a])),
     getProvider: async (agent, runModel) => getProvider(agent, runModel),
     toolRegistry,
     bus,
     mem: memCore,
     transcriptStore,
     fs: await import('fs/promises'),
     workspacesRoot: WORKSPACES_ROOT,
     contentPipeline,
     revenueTracker
    });

    // Initialize MCP manager

  // Initialize MCP manager; discovered tools are registered into the registry
  // as mcp.<server>.<tool> entries whenever a server connects.
  mcpManager = createMCPManager(bus, {
    onTools: (serverId) => {
      try {
        registerMCPTools(toolRegistry, mcpManager);
      } catch {
        // Registration of discovered MCP tools must not break server connect
      }
    }
  });
  await registerBuiltinFamilies(toolRegistry, {
    mcp: mcpManager
    // Other family implementations (fs, web, code, ...) are wired here as
    // their backing services are adopted; missing deps fall back to stubs.
  });
  
  // Initialize approvals store (persistent queue of human consent decisions).
  // Created before the consent broker so consent decisions produce real records.
  approvals = createApprovalsStore({ workspacesRoot: WORKSPACES_ROOT, bus });
  await approvals.load();

  // Initialize notifications store (persistent queue of system + channel notifications).
  notifications = createNotificationsStore({ workspacesRoot: WORKSPACES_ROOT, bus });
  await notifications.load();

  // Wire real-time bus events to notifications so the frontend (via SSE) can
  // surface them in the Notifications Center panel. Every notification represents
  // real system/channel state; nothing is simulated.
  bus.on('approval.pending', (event) => {
   const a = event?.payload?.approval || {};
   notifications.create({
    type: NOTIFICATION_TYPE.APPROVAL,
    title: 'Approval pending',
    body: `${a.capability || '(unknown)'}:${a.scope || '(unknown)'}`,
    sourceId: a.id || null
   }).catch(() => {}); // best effort; persistence failures must not break the bus
  });

  bus.on('system.error', (event) => {
   notifications.create({
    type: NOTIFICATION_TYPE.SYSTEM,
    title: 'System error',
    body: event?.payload?.error || 'An error occurred',
    sourceId: null
   }).catch(() => {});
  });

  // Initialize consent broker
  consentBroker = createConsentBroker({
    workspaceRoot: WORKSPACES_ROOT,
    // 'full-access' consent mode grants the bypass tier (real, revocable);
    // 'interactive'/'autonomous' route through the 4-tier consent ladder.
    getFullAccess: () => settings.security.consentMode === 'full-access',
    askHuman: async (dk, scope, args) => {
      // In autonomous mode, deny by default
      bus.emitValidated(UBUS_EVENTS['permission.ask'], { dangerKey: dk, scope, args });
      return false;
    },
    bus,
    approvals
  });
  
  // Initialize standing grants
  standingGrants = createStandingGrantManager({ workspaceRoot: WORKSPACES_ROOT, bus });
  await standingGrants.load();
  
  // Initialize workspace lease
  workspaceLease = createWorkspaceLease({ workspacesRoot: WORKSPACES_ROOT, bus });

  // Load persisted conversations (per-agent, per-task, delegation threads)
  await loadConversations();

  // Initialize memory core (Cortex memcore)
  memCore = createMemCore({ workspaceRoot: WORKSPACES_ROOT, bus });
  await memCore.load();
  
  // Initialize concurrency
  concurrencyGate = createConcurrencyGate({ globalMax: 10, perAgentMax: 2, bus });
  runTable = createRunTable(bus);
  
  // Load persisted provider configs
  await loadProviders();

  // Autonomy drivers behind the settings autonomy toggles. Started/stopped
  // by applySettings() based on the persisted settings (off by default).
  nightshift = createNightShift({
    workspacesRoot: WORKSPACES_ROOT,
    getAgentRoster: () => agentRoster,
    dispatchRun,
    bus
  });
  await nightshift.load();

  cronDriver = createCronDriver({
    workspacesRoot: WORKSPACES_ROOT,
    dispatchRun,
    bus
  });

  // Apply persisted settings to the live drivers (E-STOP, night shift, cron).
  await applySettings();

  console.log('[NEBULA STATION] Sidecar initialized');
  console.log(`[NEBULA STATION] Providers configured: ${providerConfigs.size}`);
  console.log(`[NEBULA STATION] Workspaces: ${WORKSPACES_ROOT}`);
  console.log(`[NEBULA STATION] Agents loaded: ${agentRoster.length}`);
}

// Load agent roster
async function loadAgentRoster() {
  const rosterPath = join(WORKSPACES_ROOT, 'agent.roster.json');
  try {
    const data = await atomicRead(rosterPath, { agents: [] });
    agentRoster = data.agents || [];
  } catch {
    agentRoster = [];
    // Create default roster
    await saveAgentRoster();
  }
}

async function saveAgentRoster() {
  const rosterPath = join(WORKSPACES_ROOT, 'agent.roster.json');
  await atomicWrite(rosterPath, { agents: agentRoster });
}

/* ---------------------------------------------------------------- conversations (T039) */

const CONVERSATION_TYPES = ['agent', 'task', 'delegation'];

async function loadConversations() {
  try {
    const data = await atomicRead(CONVERSATIONS_PATH, { conversations: [], seq: 0 });
    conversationSeq = Number(data.seq || 0);
    if (!Number.isFinite(conversationSeq)) conversationSeq = 0;
    for (const c of data.conversations || []) {
      conversations.set(c.id, c);
    }
  } catch {
    conversations = new Map();
    conversationSeq = 0;
  }
}

async function saveConversations() {
  await atomicWrite(CONVERSATIONS_PATH, {
    seq: conversationSeq,
    conversations: Array.from(conversations.values())
  });
}

function validateConversationInput(input, isCreate = false) {
  const errors = [];
  const type = input.type;
  if (isCreate || type !== undefined) {
    if (!type || !CONVERSATION_TYPES.includes(type)) {
      errors.push(`type must be one of: ${CONVERSATION_TYPES.join(', ')}`);
    }
  }
  if (isCreate || input.title !== undefined) {
    const title = String(input.title || '').trim();
    if (!title) errors.push('title is required');
  }
  return errors;
}

function conversationStreamId(conversationId) {
  return `conversation:${conversationId}`;
}

// Get conversation by ID
function getConversation(id) {
  return conversations.get(id);
}

function listConversations(filters = {}) {
  let list = Array.from(conversations.values());
  if (filters.type) list = list.filter((c) => c.type === filters.type);
  if (filters.agentId) {
    list = list.filter((c) => c.agentId === filters.agentId || c.participants.includes(filters.agentId));
  }
  if (filters.taskId) list = list.filter((c) => c.taskId === filters.taskId);
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  return list;
}

// Get agent by ID
function getAgent(agentId) {
  return agentRoster.find(a => a.id === agentId);
}

// Specialties and providers accepted for agent configuration, derived from
// the T010 core agent roster (agent.roster.json).
const AGENT_SPECIALTIES = ['owner', 'chief', 'researcher', 'engineer', 'writer', 'marketer'];
const AGENT_PROVIDERS = ['openrouter', 'anthropic', 'openai-compatible', 'gemini', 'ollama', 'codex', 'claude-cli'];

/**
 * Validate agent create/update input.
 * @param {object} input
 * @param {boolean} isCreate
 * @returns {string[]} human-readable error messages (empty when valid)
 */
function validateAgentInput(input, isCreate = false) {
  const errors = [];
  const name = input.name !== undefined ? String(input.name).trim() : '';
  if (isCreate || input.name !== undefined) {
    if (!name) errors.push('name is required');
  }
  if (isCreate || input.specialty !== undefined) {
    if (!input.specialty || !AGENT_SPECIALTIES.includes(input.specialty)) {
      errors.push(`specialty must be one of: ${AGENT_SPECIALTIES.join(', ')}`);
    }
  }
  if (input.model !== undefined) {
    const m = input.model || {};
    if (m.provider !== undefined && !AGENT_PROVIDERS.includes(m.provider)) {
      errors.push(`model.provider must be one of: ${AGENT_PROVIDERS.join(', ')}`);
    }
    if ((isCreate || m.modelId !== undefined) && !String(m.modelId || '').trim()) {
      errors.push('model.modelId is required');
    }
  }
  if (input.budget !== undefined) {
    const b = input.budget;
    for (const key of ['runCapUsd', 'agentDailyCapUsd', 'globalDailyCapUsd']) {
      if (b[key] !== undefined && (typeof b[key] !== 'number' || !Number.isFinite(b[key]) || b[key] < 0)) {
        errors.push(`budget.${key} must be a non-negative number`);
      }
    }
    if (b.agentDailyCapUsd !== undefined && b.globalDailyCapUsd !== undefined && b.agentDailyCapUsd > b.globalDailyCapUsd) {
      errors.push('budget.agentDailyCapUsd must not exceed budget.globalDailyCapUsd');
    }
  }
  return errors;
}

// Create (or reuse) the provider for an agent run using the resolved model.
// Provider selection is wired through selectProvider/selectProviderWithFallback
// with the resolved provider+model per run; fallbacks use their own stored
// credentials from the provider config store.
async function getProvider(agent, runModel) {
  const model = runModel || resolveRunModel(agent);
  const providerCfg = findProviderConfig(model.provider);
  const key = providerCfg?.key || '';
  const baseUrl = providerCfg?.baseUrl || '';
  const cacheKey = `${model.provider}:${key}:${baseUrl}:${model.modelId}:${model.reasoningEffort || ''}`;

  if (providerInstances.has(cacheKey)) {
    return providerInstances.get(cacheKey);
  }

  const fallbackChain = (DEFAULT_FALLBACK_CHAINS[model.provider] || []).map(name => {
    const cfg = findProviderConfig(name);
    return { provider: name, key: cfg?.key || '', baseUrl: cfg?.baseUrl || '', modelId: cfg?.modelId || '' };
  });

  const provider = await selectProviderWithFallback({
    provider: model.provider,
    key,
    baseUrl,
    modelId: model.modelId,
    reasoningEffort: model.reasoningEffort,
    bus,
    fallbackChain
  });

  providerInstances.set(cacheKey, provider);
  return provider;
}

// Build capability context for agent
function buildCapCtx(agent, station) {
  const allTools = toolRegistry.list().map(t => t.name);
  const resolved = resolveTools(agent.id, station, { CAP_REGISTRY: {} }, { allTools, disabledCaps: agent.disabledCaps });
  const workspaceRoot = workspaceLease.getWorkspacePath(agent.id);
  function safeWorkspacePath(p) { return validateWorkspacePath(workspaceRoot, p); }
  
  return {
    canUse: createCapGate(resolved),
    consent: async (capability, scope, args) => {
      const decision = await consentBroker.check(capability, scope, args);
      return decision.granted;
    },
    beforeToolExecute: async (toolCall, ctx) => {
      // Pre-tool hook for logging, checkpoints, etc.
    },
    mcp: mcpManager,
    workspace: {
      path: workspaceRoot,
      read: async (p) => fs.readFile(safeWorkspacePath(p), 'utf8'),
      write: async (p, c) => fs.writeFile(safeWorkspacePath(p), c),
      list: async (p) => fs.readdir(safeWorkspacePath(p))
    }
  };
}

// Read request body as string
async function readBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
}

// Consent-gated mutations: in autonomous mode no human is in the loop to
// grant consent, so state-changing API calls are rejected until the operator
// switches back to interactive or full-access mode.
function consentBlocksMutation(settings) {
  return settings?.security?.consentMode === 'autonomous';
}

function mutationLocked(res) {
  res.writeHead(403, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Mutations locked in autonomous mode: human consent required' }));
}

// API handler
async function handleRequest(req, res) {
  const url = new URL(req.url, `http://localhost:8787`);
  const path = url.pathname;
  
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  
  try {
    if (path === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 
        ok: true, 
        version: '0.1.0', 
        uptime: process.uptime(),
        agents: agentRoster.length,
        timestamp: Date.now()
      }));
      return;
    }
    
    if (path === '/api/events') {
      // SSE endpoint
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive'
      });
      
      // Send initial connection event
      res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: Date.now() })}\n\n`);
      
      // Subscribe to bus events
      const listener = (event) => {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      bus.on('event', listener);
      
      req.on('close', () => {
        bus.off('event', listener);
      });
      return;
    }
    
    if (path === '/api/run' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { agentId, messages, trigger, station, model: taskModel } = JSON.parse(body || '{}');
      
      const agent = getAgent(agentId);
      if (!agent) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Agent not found' }));
        return;
      }

      // Task override: { provider, modelId, reasoningEffort } for this run only
      if (taskModel !== undefined && (!taskModel || typeof taskModel !== 'object' || Array.isArray(taskModel))) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'model override must be an object' }));
        return;
      }

      const runId = randomUUID();

      // Resolve model for this run: task override > agent config > default
      const runModel = resolveRunModel(agent, taskModel);
      
      // Acquire concurrency
      const concurrency = await concurrencyGate.acquire(agentId);
      
      // Acquire workspace lease (for mutating operations)
      const hasMutatingTools = messages.some(m => m.role === 'assistant' && m.tool_calls?.length);
      const lease = await workspaceLease.acquire(agentId, hasMutatingTools);
      
      // Get provider for the resolved model
      const provider = await getProvider(agent, runModel);
      
      // Build capability context
      const capCtx = buildCapCtx(agent, station || { rooms: [], agentPositions: {} });
      
      // Create transcript stream
      const streamId = `${agentId}-${runId}`;
      
      // Run agent loop — cost is accumulated from real usage receipts via
      // logUsageReceipt (wired in the cost option above).
      const startedAt = Date.now();
      let runStatus = 'completed';
      let runResult;
      try {
        runResult = await runAgentLoop({
          messages: messages || [],
          provider,
          emit: bus.emitValidated.bind(bus),
          tools: toolRegistry,
          limits: { maxTurns: 50, maxTokens: 100000, maxCost: 10 },
          signal: AbortSignal.none,
          clock: () => Date.now(),
          cost: {
            calculate: (usage, model) => {
              // Track usage receipts per model so the cost summary endpoint
              // can report per-model spend.
              const receipt = logUsageReceipt(runModel.provider, model, usage);
              return receipt.costUsd;
            }
          },
          dispatch: toolRegistry.dispatch.bind(toolRegistry),
          capCtx,
          agentId,
          runId,
          model: runModel.modelId,
          trigger: trigger || 'manual',
          mem: memCore,
          transcript: transcriptStore,
          streamId
        });
      } catch (e) {
        runStatus = 'failed';
        throw e;
      } finally {
        if (metricsStore) {
          await metricsStore.recordRun({
            id: runId,
            agentId,
            runId,
            kind: 'loop',
            status: runStatus,
            cost: runResult ? runResult.cost : 0,
            turns: runResult ? runResult.turns : 0,
            tokens: runResult ? runResult.totalTokens : 0,
            startedAt,
            completedAt: Date.now(),
            model: runModel.modelId,
            trigger: trigger || 'manual'
          }).catch(() => {}); // metrics persistence must not fail a run
        }
      }

      // Release resources
      concurrency.release();
      lease.release();
      
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ runId, messages: runResult.messages, cost: runResult.cost, turns: runResult.turns, model: runModel }));
      return;
    }

    // GET /api/departments — list departments/rooms with objects and capabilities
    if (path === '/api/departments' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        departments: DEPARTMENTS.map((d) => ({ ...d, capabilities: capsForDepartment(d) }))
      }));
      return;
    }

    // GET /api/capabilities — list capability grants (object type -> grants)
    if (path === '/api/capabilities' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        capabilities: Object.entries(CAP_REGISTRY).map(([objectType, grants]) => ({
          objectType,
          grants
        }))
      }));
      return;
    }

    // POST /api/capabilities/:id/grant — grant a capability to a department/object
    const grantMatch = path.match(/^\/api\/capabilities\/(.+)\/grant$/);
    if (grantMatch && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body || '{}');
      const { departmentId, objectType, capId } = input;
      if (!departmentId || !objectType || !capId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'departmentId, objectType and capId are required' }));
        return;
      }
      const dept = DEPARTMENTS.find((d) => d.id === departmentId);
      if (!dept) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Department not found' }));
        return;
      }
      if (consentBlocksMutation(settings)) {
        return mutationLocked(res);
      }
      const key = grantKey(departmentId, objectType, capId);
      const grant = {
        id: key,
        departmentId,
        objectType,
        capId,
        grantedAt: Date.now(),
        granted: true
      };
      capabilityGrants.set(key, grant);
      bus.emitValidated('capability.grant', { grant });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ grant }));
      return;
    }

    if (path === '/api/agents' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ agents: agentRoster }));
      return;
    }
    
    if (path === '/api/agents' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body || '{}');
      const errors = validateAgentInput(input, true);
      if (errors.length > 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Validation failed', errors }));
        return;
      }
      if (consentBlocksMutation(settings)) {
        return mutationLocked(res);
      }
      const id = input.id || randomUUID();
      const agent = {
        id,
        name: String(input.name).trim(),
        specialty: input.specialty,
        persona: input.persona || 'professional',
        skin: input.skin || 'default',
        model: {
          provider: input.model && input.model.provider ? input.model.provider : DEFAULT_PROVIDER,
          modelId: (input.model && input.model.modelId) ? String(input.model.modelId).trim() : DEFAULT_MODEL,
          tier: (input.model && input.model.tier) || 'balanced',
          reasoningEffort: (input.model && input.model.reasoningEffort) || 'medium'
        },
        approvalMode: input.approvalMode || 'ask',
        executionProfile: input.executionProfile || 'trusted-project',
        skills: Array.isArray(input.skills) ? input.skills : [],
        departmentId: input.departmentId || '',
        workspaceId: `WORKSPACES/${id}`,
        budget: {
          runCapUsd: Number(input.budget && input.budget.runCapUsd !== undefined ? input.budget.runCapUsd : 5),
          agentDailyCapUsd: Number(input.budget && input.budget.agentDailyCapUsd !== undefined ? input.budget.agentDailyCapUsd : 25),
          globalDailyCapUsd: Number(input.budget && input.budget.globalDailyCapUsd !== undefined ? input.budget.globalDailyCapUsd : 100)
        },
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      agentRoster.push(agent);
      await saveAgentRoster();
      bus.emitValidated(UBUS_EVENTS['agent.created'], { agent });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(agent));
      return;
    }

    // Agent CRUD: GET/PUT/DELETE /api/agents/:id (inspect, configure, delete)
    const agentsMatch = path.match(/^\/api\/agents(?:\/(.*))?$/);
    if (agentsMatch) {
      const tail = agentsMatch[1];
      const id = tail ? tail.split('/')[0] : undefined;

      // GET /api/agents/:id — inspect a single agent
      if (req.method === 'GET' && id) {
        const agent = getAgent(id);
        if (!agent) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Agent not found' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ agent }));
        return;
      }

      // PUT /api/agents/:id — configure (edit) an agent
      if (req.method === 'PUT' && id) {
        const agent = getAgent(id);
        if (!agent) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Agent not found' }));
          return;
        }
        let body = '';
        for await (const chunk of req) body += chunk;
        const patch = JSON.parse(body || '{}');
        const errors = validateAgentInput(patch, false);
        if (errors.length > 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Validation failed', errors }));
          return;
        }
        if (consentBlocksMutation(settings)) {
          return mutationLocked(res);
        }
        const updated = {
          ...agent,
          ...(patch.name !== undefined ? { name: String(patch.name).trim() } : {}),
          ...(patch.specialty !== undefined ? { specialty: patch.specialty } : {}),
          ...(patch.departmentId !== undefined ? { departmentId: patch.departmentId } : {}),
          ...(patch.persona !== undefined ? { persona: patch.persona } : {}),
          ...(patch.skin !== undefined ? { skin: patch.skin } : {}),
          ...(patch.approvalMode !== undefined ? { approvalMode: patch.approvalMode } : {}),
          ...(patch.executionProfile !== undefined ? { executionProfile: patch.executionProfile } : {}),
          ...(patch.skills !== undefined ? { skills: Array.isArray(patch.skills) ? patch.skills : agent.skills } : {}),
          ...(patch.model !== undefined ? {
            model: {
              provider: patch.model.provider !== undefined ? patch.model.provider : agent.model.provider,
              modelId: patch.model.modelId !== undefined ? String(patch.model.modelId).trim() : agent.model.modelId,
              tier: patch.model.tier !== undefined ? patch.model.tier : agent.model.tier,
              reasoningEffort: patch.model.reasoningEffort !== undefined ? patch.model.reasoningEffort : agent.model.reasoningEffort
            }
          } : {}),
          ...(patch.budget !== undefined ? {
            budget: {
              runCapUsd: patch.budget.runCapUsd !== undefined ? Number(patch.budget.runCapUsd) : agent.budget.runCapUsd,
              agentDailyCapUsd: patch.budget.agentDailyCapUsd !== undefined ? Number(patch.budget.agentDailyCapUsd) : agent.budget.agentDailyCapUsd,
              globalDailyCapUsd: patch.budget.globalDailyCapUsd !== undefined ? Number(patch.budget.globalDailyCapUsd) : agent.budget.globalDailyCapUsd
            }
          } : {}),
          updatedAt: Date.now()
        };
        const idx = agentRoster.findIndex(a => a.id === id);
        agentRoster[idx] = updated;
        await saveAgentRoster();
        bus.emitValidated(UBUS_EVENTS['agent.updated'], { agent: updated });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ agent: updated }));
        return;
      }

      // DELETE /api/agents/:id — delete an agent
      if (req.method === 'DELETE' && id) {
        const idx = agentRoster.findIndex(a => a.id === id);
        if (idx === -1) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Agent not found' }));
          return;
        }
        if (consentBlocksMutation(settings)) {
          return mutationLocked(res);
        }
        const deleted = agentRoster.splice(idx, 1)[0];
        await saveAgentRoster();
        bus.emitValidated(UBUS_EVENTS['agent.deleted'], { agent: deleted, id });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
    }

    // Metrics API:
    //   GET /api/metrics                — system-wide KPI totals
    //   GET /api/metrics/agents         — every roster agent with its KPIs
    //   GET /api/metrics/agents/:id     — single agent KPI detail
    const metricsMatch = path.match(/^\/api\/metrics(?:\/(.*))?$/);
    if (metricsMatch) {
      const tail = metricsMatch[1];
      const parts = tail ? tail.split('/') : [];
      const id = parts[0];
      const sub = parts[1];

      // GET /api/metrics — system-wide totals
      if (req.method === 'GET' && !id) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ metrics: metricsStore ? metricsStore.computeSystemKPIs() : { totalTasks: 0 } }));
        return;
      }

      // GET /api/metrics/agents — list all agents with KPIs
      if (req.method === 'GET' && id === 'agents' && !sub) {
        const agentsWithKPIs = agentRoster.map((agent) => ({
          agent: {
            id: agent.id,
            name: agent.name,
            specialty: agent.specialty,
            departmentId: agent.departmentId
          },
          kpis: metricsStore ? metricsStore.computeAgentKPIs(agent.id) : {
            totalTasks: 0, tasksCompleted: 0, tasksFailed: 0, tasksSkipped: 0,
            totalCost: 0, avgCostPerTask: 0, successRate: 0, failureRate: 0,
            totalTurns: 0, avgTurnsPerTask: 0, lastRunAt: null
          }
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ agents: agentsWithKPIs }));
        return;
      }

      // GET /api/metrics/agents/:id — single agent KPI detail
      if (req.method === 'GET' && id === 'agents' && sub && !parts[2]) {
        const agentId = sub;
        const agent = getAgent(agentId);
        if (!agent) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Agent not found' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          agent: { id: agent.id, name: agent.name, specialty: agent.specialty, departmentId: agent.departmentId },
          kpis: metricsStore ? metricsStore.computeAgentKPIs(agentId) : {
            totalTasks: 0, tasksCompleted: 0, tasksFailed: 0, tasksSkipped: 0,
            totalCost: 0, avgCostPerTask: 0, successRate: 0, failureRate: 0,
            totalTurns: 0, avgTurnsPerTask: 0, lastRunAt: null
          }
        }));
        return;
      }
    }

    // GET /api/providers/cost — per-model spend summary from tracked usage receipts
    if (path === '/api/providers/cost' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(getCostSummary()));
      return;
    }

    // Provider management API: GET/POST /api/providers, GET/PUT/DELETE /api/providers/:id,
    // GET /api/providers/:id/models, POST /api/providers/:id/test, GET /api/providers/cost
    const providerMatch = path.match(/^\/api\/providers(?:\/(.*))?$/);
    if (providerMatch) {
     const tail = providerMatch[1];
     const id = tail ? tail.split('/')[0] : undefined;
     const sub = tail ? tail.split('/')[1] : undefined;

     // GET /api/providers — list configured providers (with cached health + models)
     if (req.method === 'GET' && !id) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ providers: listProviders() }));
      return;
     }

     // POST /api/providers — create a new provider config
     if (req.method === 'POST' && !id) {
      let body = '';
      for await (const chunk of req) body += chunk;
      const cfg = JSON.parse(body || '{}');
      if (!cfg.provider) {
       res.writeHead(400, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'provider is required' }));
       return;
      }
      const newId = `prov_${++providerSeq}`;
      const entry = {
       id: newId,
       provider: cfg.provider,
       key: cfg.key || '',
       baseUrl: cfg.baseUrl || '',
       modelId: cfg.modelId || '',
       reasoningEffort: cfg.reasoningEffort || null,
       createdAt: Date.now(),
       updatedAt: Date.now()
      };
      providerConfigs.set(newId, entry);
      await saveProviders();
      bus.emitValidated(UBUS_EVENTS['provider.fallback'], { provider: cfg.provider, id: newId, action: 'created' });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ provider: { id: newId, provider: cfg.provider, keyMasked: maskKey(cfg.key || ''), baseUrl: entry.baseUrl, modelId: entry.modelId } }));
      return;
     }

     // GET /api/providers/:id/models — fetch + catalog-cache models for a provider
     if (req.method === 'GET' && id && sub === 'models') {
      const cfg = providerConfigs.get(id);
      if (!cfg) {
       res.writeHead(404, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Provider not found' }));
       return;
      }
      const result = await fetchProviderModels(cfg);
      cfg.models = result.models;
      cfg.modelsFetchedAt = Date.now();
      cfg.modelsError = result.error;
      providerConfigs.set(id, cfg);
      await saveProviders();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: result.models, error: result.error }));
      return;
     }

     // POST /api/providers/:id/test — run healthCheck against the provider
     if (req.method === 'POST' && id && sub === 'test') {
      const cfg = providerConfigs.get(id);
      if (!cfg) {
       res.writeHead(404, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Provider not found' }));
       return;
      }
      const result = await healthCheckProvider(cfg);
      cfg.health = result.ok;
      cfg.latencyMs = result.latencyMs;
      cfg.healthCheckedAt = Date.now();
      cfg.healthError = result.error;
      providerConfigs.set(id, cfg);
      await saveProviders();
      bus.emitValidated(UBUS_EVENTS['provider.fallback'], { provider: cfg.provider, id, action: result.ok ? 'healthy' : 'unhealthy' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
      return;
     }

     // PUT /api/providers/:id — update a provider config
     if (req.method === 'PUT' && id) {
      const cfg = providerConfigs.get(id);
      if (!cfg) {
       res.writeHead(404, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Provider not found' }));
       return;
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      const patch = JSON.parse(body || '{}');
      const updated = {
       ...cfg,
       provider: patch.provider !== undefined ? patch.provider : cfg.provider,
       key: patch.key !== undefined ? patch.key : cfg.key,
       baseUrl: patch.baseUrl !== undefined ? patch.baseUrl : cfg.baseUrl,
       modelId: patch.modelId !== undefined ? patch.modelId : cfg.modelId,
       reasoningEffort: patch.reasoningEffort !== undefined ? patch.reasoningEffort : cfg.reasoningEffort,
       updatedAt: Date.now()
      };
      providerConfigs.set(id, updated);
      await saveProviders();
      bus.emitValidated(UBUS_EVENTS['provider.fallback'], { provider: updated.provider, id, action: 'updated' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ provider: { id, provider: updated.provider, keyMasked: maskKey(updated.key), baseUrl: updated.baseUrl, modelId: updated.modelId } }));
      return;
     }

     // DELETE /api/providers/:id — remove a provider config
     if (req.method === 'DELETE' && id) {
      if (!providerConfigs.has(id)) {
       res.writeHead(404, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Provider not found' }));
       return;
      }
      providerConfigs.delete(id);
      await saveProviders();
      bus.emitValidated(UBUS_EVENTS['provider.fallback'], { provider: '', id, action: 'deleted' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
     }
    }

    // Factory management API: GET/POST /api/factories, GET/PUT/DELETE /api/factories/:id
    const factoryMatch = path.match(/^\/api\/factories(?:\/(.*))?$/);
    if (factoryMatch) {
     const tail = factoryMatch[1];
     const id = tail ? tail.split('/')[0] : undefined;

     // GET /api/factories — list factories (optional ?type=, ?status=, ?owner=, ?agentId=)
     if (req.method === 'GET' && !id) {
      const filters = {};
      if (url.searchParams.get('type')) filters.type = url.searchParams.get('type');
      if (url.searchParams.get('status')) filters.status = url.searchParams.get('status');
      if (url.searchParams.get('owner')) filters.owner = url.searchParams.get('owner');
      if (url.searchParams.get('agentId')) filters.agentId = url.searchParams.get('agentId');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ factories: factoryStore.list(filters) }));
      return;
     }

     // POST /api/factories — create a new factory
     if (req.method === 'POST' && !id) {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
       const factory = await factoryStore.create(body);
       res.writeHead(201, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ factory }));
      } catch (e) {
       res.writeHead(400, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: e.message }));
      }
      return;
     }

     // GET /api/factories/:id — get a factory
     if (req.method === 'GET' && id) {
      const factory = factoryStore.get(id);
      if (!factory) {
       res.writeHead(404, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Factory not found' }));
       return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ factory }));
      return;
     }

     // PUT /api/factories/:id — update a factory
     if (req.method === 'PUT' && id) {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
       const updated = await factoryStore.update(id, body);
       if (!updated) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Factory not found' }));
        return;
       }
       res.writeHead(200, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ factory: updated }));
      } catch (e) {
       res.writeHead(400, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: e.message }));
      }
      return;
     }

     // DELETE /api/factories/:id — delete a factory
     if (req.method === 'DELETE' && id) {
     const ok = await factoryStore.delete(id);
     if (!ok) {
     res.writeHead(404, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'Factory not found' }));
     return;
     }
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ ok: true }));
     return;
     }
    }

    // Deliverable API: GET/POST /api/deliverables, GET /api/deliverables/:id,
    // POST /api/deliverables/:id/version|approve|reject, GET /api/deliverables/:id/audit
    const delMatch = path.match(/^\/api\/deliverables(?:\/(.*))?$/);
    if (delMatch) {
     const tail = delMatch[1];
     const id = tail ? tail.split('/')[0] : undefined;
     const sub = tail ? tail.split('/')[1] : undefined;

     // GET /api/deliverables — list (?type=&status=&agentId=&q=)
     if (req.method === 'GET' && !id) {
      const agentId = url.searchParams.get('agentId') || undefined;
      const decision = await consentBroker.check('compute:deliverable', 'read', { agentId });
      if (!decision.granted) {
       res.writeHead(403, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Consent denied', reason: decision.reason, tier: decision.tier }));
       return;
      }
      const filters = {};
      if (url.searchParams.get('type')) filters.type = url.searchParams.get('type');
      if (url.searchParams.get('status')) filters.status = url.searchParams.get('status');
      if (agentId) filters.agentId = agentId;
      if (url.searchParams.get('q')) filters.q = url.searchParams.get('q');
      if (url.searchParams.get('since')) filters.since = url.searchParams.get('since');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ deliverables: deliverableStore.list(filters) }));
      return;
     }

     if (id) {
      const deliverable = await deliverableStore.get(id);
      if (!deliverable) {
       res.writeHead(404, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Deliverable not found' }));
       return;
      }

      // GET /api/deliverables/:id/audit — audit trail
      if (req.method === 'GET' && sub === 'audit') {
       const readDecision = await consentBroker.check('compute:deliverable', 'read', { agentId: deliverable.agentId, deliverableId: id });
       if (!readDecision.granted) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Consent denied', reason: readDecision.reason, tier: readDecision.tier }));
        return;
       }
       const trail = await deliverableStore.audit(id);
       res.writeHead(200, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ id, audit: trail ? trail.audit : [] }));
       return;
      }

      // GET /api/deliverables/:id — get with versions
      if (req.method === 'GET') {
       const readDecision = await consentBroker.check('compute:deliverable', 'read', { agentId: deliverable.agentId, deliverableId: id });
       if (!readDecision.granted) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Consent denied', reason: readDecision.reason, tier: readDecision.tier }));
        return;
       }
       res.writeHead(200, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ deliverable }));
       return;
      }

      // Mutations require write consent
      const writeDecision = await consentBroker.check('compute:deliverable', 'write', { agentId: deliverable.agentId, deliverableId: id });
      if (!writeDecision.granted) {
       res.writeHead(403, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Consent denied', reason: writeDecision.reason, tier: writeDecision.tier }));
       return;
      }

      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body || '{}');

      // POST /api/deliverables/:id/version — create new version
      if (req.method === 'POST' && sub === 'version') {
       try {
        const updated = await deliverableStore.version(id, {
         actor: payload.actor,
         title: payload.title,
         content: payload.content,
         type: payload.type,
         reason: payload.reason
        });
        if (!updated) {
         res.writeHead(404, { 'Content-Type': 'application/json' });
         res.end(JSON.stringify({ error: 'Deliverable not found' }));
         return;
        }
        bus.emitValidated(UBUS_EVENTS['workflow.approval_required'], { deliverableId: id, version: updated.currentVersion, action: 'versioned', actor: payload.actor });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ deliverable: updated, version: updated.currentVersion }));
        return;
       } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
        return;
       }
      }

      // POST /api/deliverables/:id/approve — approve (with reason)
      if (req.method === 'POST' && sub === 'approve') {
       try {
        const updated = await deliverableStore.approve(id, { actor: payload.actor, reason: payload.reason });
        if (!updated) {
         res.writeHead(404, { 'Content-Type': 'application/json' });
         res.end(JSON.stringify({ error: 'Deliverable not found' }));
         return;
        }
        bus.emitValidated(UBUS_EVENTS['workflow.approval_required'], { deliverableId: id, version: updated.currentVersion, action: 'approved', actor: payload.actor, reason: payload.reason });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ deliverable: updated }));
        return;
       } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
        return;
       }
      }

      // POST /api/deliverables/:id/reject — reject (with reason)
      if (req.method === 'POST' && sub === 'reject') {
       try {
        const updated = await deliverableStore.reject(id, { actor: payload.actor, reason: payload.reason });
        if (!updated) {
         res.writeHead(404, { 'Content-Type': 'application/json' });
         res.end(JSON.stringify({ error: 'Deliverable not found' }));
         return;
        }
        bus.emitValidated(UBUS_EVENTS['workflow.approval_required'], { deliverableId: id, version: updated.currentVersion, action: 'rejected', actor: payload.actor, reason: payload.reason });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ deliverable: updated }));
        return;
       } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
        return;
       }
      }
     }

     // POST /api/deliverables — create
     if (req.method === 'POST' && !id) {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body || '{}');
      const createDecision = await consentBroker.check('compute:deliverable', 'write', { agentId: payload.agentId });
      if (!createDecision.granted) {
       res.writeHead(403, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Consent denied', reason: createDecision.reason, tier: createDecision.tier }));
       return;
      }
      try {
       const deliverable = await deliverableStore.note({
        agentId: payload.agentId,
        runId: payload.runId,
        title: payload.title,
        content: payload.content,
        type: payload.type,
        filePath: payload.filePath,
        metadata: payload.metadata,
        actor: payload.actor || payload.agentId || 'system'
       });
       bus.emitValidated(UBUS_EVENTS['workflow.approval_required'], { deliverableId: deliverable.id, version: 1, action: 'created', actor: deliverable.audit[0]?.actor });
       res.writeHead(201, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ deliverable }));
       return;
      } catch (e) {
       res.writeHead(400, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: e.message }));
       return;
      }
     }
    }

    // Approvals API: GET /api/approvals (?status=&type=&agentId=)
    // POST /api/approvals/:id/approve|reject (body: { actor, reason })
    // POST /api/approvals (body: { type, capability, scope, args, agentId })
    const apvMatch = path.match(/^\/api\/approvals(?:\/(.*))?$/);
    if (apvMatch) {
     const tail = apvMatch[1];
     const id = tail ? tail.split('/')[0] : undefined;
     const sub = tail ? tail.split('/')[1] : undefined;

     // GET /api/approvals — list (?status=&type=&agentId=)
     if (req.method === 'GET' && !id) {
      const agentId = url.searchParams.get('agentId') || undefined;
      const decision = await consentBroker.check('compute:approval', 'read', { agentId });
      if (!decision.granted) {
       res.writeHead(403, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Consent denied', reason: decision.reason, tier: decision.tier }));
       return;
      }
      const filters = {};
      if (url.searchParams.get('status')) filters.status = url.searchParams.get('status');
      if (url.searchParams.get('type')) filters.type = url.searchParams.get('type');
      if (agentId) filters.agentId = agentId;
      const list = approvals.list(filters);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ approvals: list, count: list.length }));
      return;
     }

     if (id) {
      const approval = approvals.get(id);
      if (!approval) {
       res.writeHead(404, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Approval not found' }));
       return;
      }

      // Mutations require write consent on the approval
      const writeDecision = await consentBroker.check('compute:approval', 'write', { agentId: approval.agentId });
      if (!writeDecision.granted) {
       res.writeHead(403, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Consent denied', reason: writeDecision.reason, tier: writeDecision.tier }));
       return;
      }

      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body || '{}');

      // POST /api/approvals/:id/approve — approve (body: actor, reason)
      if (req.method === 'POST' && sub === 'approve') {
       try {
        const updated = await approvals.approve(id, { actor: payload.actor, reason: payload.reason });
        if (!updated) {
         res.writeHead(404, { 'Content-Type': 'application/json' });
         res.end(JSON.stringify({ error: 'Approval not found' }));
         return;
        }
        bus.emitValidated(UBUS_EVENTS['approval.approved'], { approval: updated });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ approval: updated }));
        return;
       } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
        return;
       }
      }

      // POST /api/approvals/:id/reject — reject (body: actor, reason)
      if (req.method === 'POST' && sub === 'reject') {
       try {
        const updated = await approvals.reject(id, { actor: payload.actor, reason: payload.reason });
        if (!updated) {
         res.writeHead(404, { 'Content-Type': 'application/json' });
         res.end(JSON.stringify({ error: 'Approval not found' }));
         return;
        }
        bus.emitValidated(UBUS_EVENTS['approval.rejected'], { approval: updated });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ approval: updated }));
        return;
       } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
        return;
       }
      }
     }

     // POST /api/approvals — create a pending approval (real consent request)
     if (req.method === 'POST' && !id) {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body || '{}');
      const createDecision = await consentBroker.check('compute:approval', 'write', { agentId: payload.agentId });
      if (!createDecision.granted) {
       res.writeHead(403, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Consent denied', reason: createDecision.reason, tier: createDecision.tier }));
       return;
      }
      try {
       const created = await approvals.create({
        type: payload.type || 'consent',
        capability: payload.capability,
        scope: payload.scope,
        args: payload.args || {},
        agentId: payload.agentId
       });
       res.writeHead(201, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ approval: created }));
       return;
      } catch (e) {
       res.writeHead(400, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: e.message }));
       return;
      }
     }
    }

    // Grants API: GET /api/grants — list standing capability grants
    // POST /api/grants/grant (body: { capability, scope, provenance })
    // POST /api/grants/revoke (body: { capability, scope })
    const grtMatch = path.match(/^\/api\/grants(?:\/(.*))?$/);
    if (grtMatch) {
     const sub = grtMatch[1];

     // GET /api/grants
     if (req.method === 'GET' && !sub) {
      const decision = await consentBroker.check('compute:approval', 'read', { agentId: undefined });
      if (!decision.granted) {
       res.writeHead(403, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Consent denied', reason: decision.reason, tier: decision.tier }));
       return;
      }
      const list = standingGrants.list();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ grants: list, count: list.length }));
      return;
     }

     // POST /api/grants/grant — create a standing capability grant
     if (sub === 'grant' && req.method === 'POST') {
      const writeDecision = await consentBroker.check('compute:approval', 'write', { agentId: undefined });
      if (!writeDecision.granted) {
       res.writeHead(403, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: 'Consent denied', reason: writeDecision.reason, tier: writeDecision.tier }));
       return;
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body || '{}');
      try {
       const ok = await standingGrants.grant(payload.capability, payload.scope, payload.provenance || 'commander');
       bus.emitValidated(UBUS_EVENTS['grant.updated'], { action: 'grant', capability: payload.capability, scope: payload.scope });
       res.writeHead(200, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ granted: ok }));
       return;
      } catch (e) {
       res.writeHead(400, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: e.message }));
       return;
      }
     }

     // POST /api/grants/revoke — revoke a standing capability grant
     if (sub === 'revoke' && req.method === 'POST') {
     const writeDecision = await consentBroker.check('compute:approval', 'write', { agentId: undefined });
     if (!writeDecision.granted) {
     res.writeHead(403, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'Consent denied', reason: writeDecision.reason, tier: writeDecision.tier }));
     return;
     }
     let body = '';
     for await (const chunk of req) body += chunk;
     const payload = JSON.parse(body || '{}');
     await standingGrants.revoke(payload.capability, payload.scope);
     bus.emitValidated(UBUS_EVENTS['grant.updated'], { action: 'revoke', capability: payload.capability, scope: payload.scope });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ revoked: true }));
     return;
     }
     }

     // Notifications API: GET /api/notifications (?unread=&type=&limit=)
     // POST /api/notifications/:id/dismiss
     const ntfMatch = path.match(/^\/api\/notifications(?:\/(.*))?$/);
     if (ntfMatch) {
     const tail = ntfMatch[1];
     const id = tail ? tail.split('/')[0] : undefined;
     const sub = tail ? tail.split('/')[1] : undefined;

     // GET /api/notifications — list (?unread=&type=&limit=)
     if (req.method === 'GET' && !id) {
     const filters = {};
     if (url.searchParams.get('unread') !== null) filters.unread = url.searchParams.get('unread') === 'true';
     if (url.searchParams.get('type')) filters.type = url.searchParams.get('type');
     if (url.searchParams.get('limit')) filters.limit = url.searchParams.get('limit');
     const list = notifications.list(filters);
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ notifications: list, count: list.length, unread: notifications.unreadCount() }));
     return;
     }

     // POST /api/notifications/:id/dismiss — dismiss a notification
     if (id && req.method === 'POST' && sub === 'dismiss') {
     const dismissed = await notifications.dismiss(id);
     if (!dismissed) {
     res.writeHead(404, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'Notification not found' }));
     return;
     }
     bus.emitValidated(UBUS_EVENTS['notification.dismissed'], { notification: dismissed });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ notification: dismissed }));
     return;
     }
     }

    // Workflow API: GET /api/workflows — list registered workflows
    if (path === '/api/workflows' && req.method === 'GET') {
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ workflows: workflowEngine.listWorkflows() }));
     return;
    }

    // Workflow API: POST /api/factories/:id/workflows/:workflowId/run — run a workflow
    const wfRunMatch = path.match(/^\/api\/factories\/(.*?)\/workflows\/(.*?)\/run$/);
    if (wfRunMatch && req.method === 'POST') {
     const factoryId = wfRunMatch[1];
     const workflowId = wfRunMatch[2];
     let body = '';
     for await (const chunk of req) body += chunk;
     const { inputs, trigger } = JSON.parse(body || '{}');
     try {
     const run = await workflowEngine.runWorkflow(factoryId, workflowId, inputs || {}, trigger || 'manual');
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ run }));
     return;
     } catch (e) {
     res.writeHead(400, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: e.message }));
     return;
     }
    }

    // Workflow API: GET /api/factories/:id/workflows — list runs for a factory
    const wfListMatch = path.match(/^\/api\/factories\/(.*?)\/workflows$/);
    if (wfListMatch && req.method === 'GET') {
     const factoryId = wfListMatch[1];
     const runs = workflowEngine.listRunsForFactory(factoryId);
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ runs }));
     return;
    }

    // Workflow API: GET /api/factories/:id/workflows/:runId — get a run
    const wfGetMatch = path.match(/^\/api\/factories\/(.*?)\/workflows\/(.*?)$/);
    if (wfGetMatch && req.method === 'GET') {
     const factoryId = wfGetMatch[1];
     const runId = wfGetMatch[2];
     const run = workflowEngine.getRun(runId);
     if (!run) {
     res.writeHead(404, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'Workflow run not found' }));
     return;
     }
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ run }));
     return;
     }

     // ── Revenue API ──────────────────────────────────────────────
     // GET /api/revenue/summary — total earnings, by agent, by team, by source
     if (path === '/api/revenue/summary' && req.method === 'GET') {
     const summary = await revenueTracker.getSummary();
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify(summary));
     return;
     }

     // GET /api/revenue/transactions — list revenue transactions (?agentId=&teamId=&source=&limit=)
     if (path === '/api/revenue/transactions' && req.method === 'GET') {
     const agentId = url.searchParams.get('agentId') || undefined;
     const teamId = url.searchParams.get('teamId') || undefined;
     const source = url.searchParams.get('source') || undefined;
     const limit = url.searchParams.get('limit') || '100';
     const txs = await revenueTracker.listTransactions({ agentId, teamId, source, limit: Number(limit) });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ transactions: txs, count: txs.length }));
     return;
     }

     // POST /api/revenue/record — record a revenue transaction
     if (path === '/api/revenue/record' && req.method === 'POST') {
     let body = '';
     for await (const chunk of req) body += chunk;
     const { source, amount, currency, agentId, teamId, runId, deliverableId, description, metadata } = JSON.parse(body || '{}');
     if (!source || !amount) {
     res.writeHead(400, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'source and amount are required' }));
     return;
     }
     const tx = await revenueTracker.recordTransaction({ source, amount, currency, agentId, teamId, runId, deliverableId, description, metadata });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ transaction: tx }));
     return;
     }

     // ── Team API ─────────────────────────────────────────────────
     // GET /api/teams — list all teams
     if (path === '/api/teams' && req.method === 'GET') {
     const teams = teamOrchestrator.listTeams();
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ teams }));
     return;
     }

     // POST /api/teams — create a new team
     if (path === '/api/teams' && req.method === 'POST') {
     let body = '';
     for await (const chunk of req) body += chunk;
     const { name, type, agentIds, budget, revenueTarget } = JSON.parse(body || '{}');
     if (!name || !type || !agentIds || !Array.isArray(agentIds)) {
     res.writeHead(400, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'name, type, and agentIds array are required' }));
     return;
     }
     const team = teamOrchestrator.createTeam({ name, type, agentIds, budget: budget || 0, revenueTarget: revenueTarget || 0 });
     res.writeHead(201, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ team }));
     return;
     }

     // POST /api/teams/:id/run — run a team workflow
     const teamRunMatch = path.match(/^\/api\/teams\/(.*?)\/run$/);
     if (teamRunMatch && req.method === 'POST') {
     const teamId = teamRunMatch[1];
     let body = '';
     for await (const chunk of req) body += chunk;
     const { task, variables } = JSON.parse(body || '{}');
     if (!task) {
     res.writeHead(400, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'task is required' }));
     return;
     }
     try {
     const result = await teamOrchestrator.runTeam(teamId, { task, variables: variables || {} });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ result }));
     return;
     } catch (e) {
     res.writeHead(500, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: e.message }));
     return;
     }
     }

     // GET /api/teams/:id — get team details
     const teamGetMatch = path.match(/^\/api\/teams\/(.*?)$/);
     if (teamGetMatch && req.method === 'GET') {
     const teamId = teamGetMatch[1];
     const team = teamOrchestrator.getTeam(teamId);
     if (!team) {
     res.writeHead(404, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'Team not found' }));
     return;
     }
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ team }));
     return;
     }

     // ── Content Pipeline API ─────────────────────────────────────
     // POST /api/content/produce — produce content from agent output
     if (path === '/api/content/produce' && req.method === 'POST') {
     let body = '';
     for await (const chunk of req) body += chunk;
     const { title, content, type, agentId, runId, price, metadata } = JSON.parse(body || '{}');
     if (!title || !content) {
     res.writeHead(400, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'title and content are required' }));
     return;
     }
     try {
     const result = await contentPipeline.produceContent({ title, content, type, agentId, runId, price: price || 0, metadata: metadata || {} });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ result }));
     return;
     } catch (e) {
     res.writeHead(500, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: e.message }));
     return;
     }
     }

     // POST /api/content/produce-team — produce team output as deliverable
     if (path === '/api/content/produce-team' && req.method === 'POST') {
     let body = '';
     for await (const chunk of req) body += chunk;
     const { teamId, teamRunId, title, content, agentOutputs, type, price } = JSON.parse(body || '{}');
     if (!title || !content) {
     res.writeHead(400, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'title and content are required' }));
     return;
     }
     try {
     const result = await contentPipeline.produceTeamOutput({ teamId, teamRunId, title, content, agentOutputs: agentOutputs || [], type, price: price || 0 });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ result }));
     return;
     } catch (e) {
     res.writeHead(500, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: e.message }));
     return;
     }
     }

     // GET /api/content/list — list all produced content files
     if (path === '/api/content/list' && req.method === 'GET') {
     const type = url.searchParams.get('type') || undefined;
     const agentId = url.searchParams.get('agentId') || undefined;
     const limit = url.searchParams.get('limit') || '50';
     const files = await contentPipeline.listContent({ type, agentId, limit: Number(limit) });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ files, count: files.length }));
     return;
     }

     // POST /api/content/generate-from-template — produce content from template (no API key needed)
     if (path === '/api/content/generate-from-template' && req.method === 'POST') {
     let body = '';
     for await (const chunk of req) body += chunk;
     const { title, topic, type, agentId, price, metadata } = JSON.parse(body || '{}');
     if (!title || !topic || !type) {
     res.writeHead(400, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'title, topic, and type are required' }));
     return;
     }
     try {
     const content = generateFromTemplate(type, topic);
     const result = await contentPipeline.produceContent({ title, content, type, agentId: agentId || 'system', runId: 'template-' + randomUUID(), price: price || 0, metadata: metadata || {} });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ result, content }));
     return;
     } catch (e) {
     res.writeHead(500, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: e.message }));
     return;
     }
     }

     // Memory API: GET /api/memory/search — cross-agent search within a scope
     // Query: ?agentId=&q=&scope=&kind=&minTrust=&limit=
     if (path === '/api/memory/search' && req.method === 'GET') {
     const agentId = url.searchParams.get('agentId') || undefined;
     const q = url.searchParams.get('q') || undefined;
     const scope = url.searchParams.get('scope') || undefined;
     const kind = url.searchParams.get('kind') || undefined;
     const minTrust = url.searchParams.get('minTrust');
     const limit = url.searchParams.get('limit');
     try {
      const results = await memCore.search({
      query: q,
      scope,
      kind,
      minTrust: minTrust !== undefined ? Number(minTrust) : 0,
      limit: limit !== undefined ? Number(limit) : 50
      }, { agentId });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ memories: results, count: results.length }));
      return;
     } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
      return;
     }
     }

     // Memory API: POST /api/memory/write — write a scope-enforced record
     if (path === '/api/memory/write' && req.method === 'POST') {
     const body = JSON.parse(await readBody(req) || '{}');
     const { agentId, ...record } = body;
     try {
      const written = await memCore.write(record, { agentId: agentId || undefined });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ memory: written }));
      return;
     } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
      return;
     }
     }

     // Memory API: GET /api/memory/:id — read a record (scope-enforced)
     const memGetMatch = path.match(/^\/api\/memory\/(.*?)$/);
     if (memGetMatch && req.method === 'GET') {
     const memoryId = memGetMatch[1];
     const agentId = url.searchParams.get('agentId') || undefined;
     try {
      const record = await memCore.read(memoryId, { agentId });
      if (!record) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Memory not found' }));
      return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ memory: record }));
      return;
     } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
      return;
     }
     }

     // Conversation API: GET/POST /api/conversations
     const convMatch = path.match(/^\/api\/conversations(?:\/(.*))?$/);
     if (convMatch) {
     const tail = convMatch[1];
     const id = tail ? tail.split('/')[0] : undefined;
     const sub = tail ? tail.split('/')[1] : undefined;

     // GET /api/conversations — list (?type=&agentId=&taskId=)
     if (req.method === 'GET' && !id) {
      const filters = {};
      if (url.searchParams.get('type')) filters.type = url.searchParams.get('type');
      if (url.searchParams.get('agentId')) filters.agentId = url.searchParams.get('agentId');
      if (url.searchParams.get('taskId')) filters.taskId = url.searchParams.get('taskId');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ conversations: listConversations(filters) }));
      return;
     }

     // POST /api/conversations — create a conversation
     if (req.method === 'POST' && !id) {
      let body = '';
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body || '{}');
      const errors = validateConversationInput(input, true);
      if (errors.length > 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Validation failed', errors }));
      return;
      }
      const id = `conv_${++conversationSeq}`;
      const now = Date.now();
      const participants = Array.isArray(input.participants) ? input.participants.slice() : [];
      const conversation = {
      id,
      type: input.type,
      title: String(input.title).trim(),
      agentId: input.agentId || null,
      taskId: input.taskId || null,
      participants,
      delegations: [],
      messageCount: 0,
      createdAt: now,
      updatedAt: now
      };
      conversations.set(id, conversation);
      await saveConversations();
      bus.emitValidated(UBUS_EVENTS['conversation.created'], { conversation });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ conversation }));
      return;
     }

     // GET /api/conversations/:id — get conversation (+ messages)
     if (req.method === 'GET' && id) {
      const conversation = getConversation(id);
      if (!conversation) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Conversation not found' }));
      return;
      }
      const limit = Number(url.searchParams.get('limit') || 50);
      const after = url.searchParams.get('after') || undefined;
      const messages = await transcriptStore.pageAfter(conversationStreamId(id), {
      afterRowId: after,
      limit: Number.isFinite(limit) && limit > 0 ? limit : 50
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ conversation, messages }));
      return;
     }

     // POST /api/conversations/:id/messages — send a message
     if (req.method === 'POST' && id && sub === 'messages') {
     // Lazily initialise the transcript store when the sidecar is used
     // without initialize() (e.g. in tests); normally set in initialize().
     if (!transcriptStore) {
     transcriptStore = createTranscriptStore({ transcriptsRoot: join(WORKSPACES_ROOT, 'transcripts'), bus });
     }
     const conversation = getConversation(id);
      if (!conversation) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Conversation not found' }));
      return;
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body || '{}');
      const actor = String(input.actor || 'system').trim();
      const text = String(input.text || '').trim();
      if (!text) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'text is required' }));
      return;
      }
      const kind = input.kind && ROW_KINDS[input.kind] ? input.kind : ROW_KINDS.USER;
      const delegation = input.delegation && input.delegation.from && input.delegation.to
      ? { from: String(input.delegation.from), to: String(input.delegation.to) }
      : null;

      const message = await transcriptStore.append(conversationStreamId(id), {
      kind,
      content: { text, actor, ...(delegation ? { delegation } : {}) },
      turnId: input.turnId || undefined,
      meta: input.meta || undefined
      });

      conversation.messageCount += 1;
      conversation.updatedAt = Date.now();
      if (delegation) {
      conversation.delegations.push({ from: delegation.from, to: delegation.to, at: conversation.updatedAt });
      if (!conversation.participants.includes(delegation.from)) conversation.participants.push(delegation.from);
      if (!conversation.participants.includes(delegation.to)) conversation.participants.push(delegation.to);
      }
      await saveConversations();

      bus.emitValidated(UBUS_EVENTS['message.sent'], { conversation, message });
      if (delegation) {
      bus.emitValidated(UBUS_EVENTS['delegation.started'], {
       conversation,
       delegation: { from: delegation.from, to: delegation.to, at: conversation.updatedAt },
       message
      });
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ conversation, message }));
      return;
     }
     }

     // Task API: GET /api/tasks, GET /api/tasks/:id, GET /api/tasks/:id/transcript
     // A task is a workflow run (factory production run) — real application state
     // produced by running a factory workflow, with a per-run transcript stream.
     const taskMatch = path.match(/^\/api\/tasks(?:\/(.*))?$/);
     if (taskMatch) {
     const tail = taskMatch[1];
     const id = tail ? tail.split('/')[0] : undefined;
     const sub = tail ? tail.split('/')[1] : undefined;

     // GET /api/tasks — list (?status=&agentId=&factoryId=&q=)
     if (req.method === 'GET' && !id) {
     const status = url.searchParams.get('status') || undefined;
     const agentId = url.searchParams.get('agentId') || undefined;
     const factoryId = url.searchParams.get('factoryId') || undefined;
     const q = url.searchParams.get('q') || undefined;
     const all = workflowEngine.listRuns().map((run) => {
      const agentIds = new Set();
      let turns = 0;
      let cost = 0;
      for (const stage of run.stageResults || []) {
      if (stage.agentId) agentIds.add(stage.agentId);
      turns += Number(stage.turns || 0);
      cost += Number(stage.cost || 0);
      }
      const currentStageResult = run.currentStage
      ? (run.stageResults || []).find((s) => s.stageId === run.currentStage)
      : undefined;
      const primaryAgent = currentStageResult?.agentId
      || (run.stageResults?.[0]?.agentId) || '';
      const workflow = workflowEngine.listWorkflows().find((w) => w.id === run.workflowId);
      return {
      id: run.id,
      factoryId: run.factoryId,
      workflowId: run.workflowId,
      workflowName: workflow ? workflow.name : run.workflowId,
      status: run.status,
      agentId: primaryAgent,
      agentIds: Array.from(agentIds),
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      currentStage: run.currentStage,
      turns,
      cost
      };
     });
     let filtered = all;
     if (status) filtered = filtered.filter((t) => t.status === status);
     if (factoryId) filtered = filtered.filter((t) => t.factoryId === factoryId);
     if (agentId) filtered = filtered.filter((t) => t.agentIds.includes(agentId));
     if (q) {
      const needle = String(q).toLowerCase();
      filtered = filtered.filter((t) =>
      String(t.id).toLowerCase().includes(needle)
      || String(t.factoryId).toLowerCase().includes(needle)
      || String(t.workflowId).toLowerCase().includes(needle)
      || String(t.workflowName).toLowerCase().includes(needle)
      || String(t.status).toLowerCase().includes(needle)
      );
     }
     filtered.sort((a, b) => b.startedAt - a.startedAt);
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ tasks: filtered, count: filtered.length }));
     return;
     }

     // GET /api/tasks/:id — task detail
     if (req.method === 'GET' && id && !sub) {
     const run = workflowEngine.getRun(id);
     if (!run) {
     res.writeHead(404, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'Task not found' }));
     return;
     }
     const agentIds = new Set((run.stageResults || []).map((s) => s.agentId).filter(Boolean));
     const workflow = workflowEngine.listWorkflows().find((w) => w.id === run.workflowId);
     const factory = factoryStore ? factoryStore.get(run.factoryId) : null;
     const task = {
      id: run.id,
      factoryId: run.factoryId,
      factoryName: factory ? factory.name : run.factoryId,
      workflowId: run.workflowId,
      workflowName: workflow ? workflow.name : run.workflowId,
      status: run.status,
      agentIds: Array.from(agentIds),
      currentStage: run.currentStage,
      stageResults: run.stageResults || [],
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      inputs: run.inputs,
      outputs: run.outputs
     };
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ task }));
     return;
     }

     // GET /api/tasks/:id/transcript — transcript for drill-down
     if (req.method === 'GET' && id && sub === 'transcript') {
     const run = workflowEngine.getRun(id);
     if (!run) {
     res.writeHead(404, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'Task not found' }));
     return;
     }
     if (!transcriptStore) {
     res.writeHead(500, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'Transcript store unavailable' }));
     return;
     }
     const limit = Number(url.searchParams.get('limit') || 200);
     const rows = await transcriptStore.pageAfter(`task:${id}`, {
     limit: Number.isFinite(limit) && limit > 0 ? limit : 200
     });
     res.writeHead(200, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ taskId: id, streamId: `task:${id}`, rows, count: rows.length }));
     return;
     }
     }

     // Settings API:
     //   GET    /api/settings              — list all settings (security, autonomy, backup)
     //   PUT    /api/settings              — update settings (merged, persisted)
     //   POST   /api/settings/backup       — trigger a real backup
     //   POST   /api/settings/restore      — trigger a restore from the latest backup
     const stMatch = path.match(/^\/api\/settings(?:\/(.*))?$/);
     if (stMatch) {
     const sub = stMatch[1];

     // GET /api/settings — list all settings (+ live autonomy driver status)
     if (req.method === 'GET' && !sub) {
      const nsStatus = nightshift ? nightshift.getStatus() : null;
      const payload = {
      settings,
      live: {
       nightShift: nsStatus ? {
       enabled: nsStatus.enabled,
       estop: nsStatus.estop,
       beatsUsed: nsStatus.beatsUsed,
       beatsPerDay: nsStatus.beatsPerDay
       } : null,
       cron: cronDriver ? { jobs: (cronDriver.jobs || (() => []))().length } : null
      }
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
     }

     // PUT /api/settings — update settings
     if (req.method === 'PUT' && !sub) {
      let body = '';
      for await (const chunk of req) body += chunk;
      let patch;
      try {
      patch = JSON.parse(body || '{}');
      } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON body' }));
      return;
      }
      if (consentBlocksMutation(settings)) {
        return mutationLocked(res);
      }
      if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
      settings = {
       ...settings,
       ...patch,
       security: { ...settings.security, ...(patch.security || {}) },
       autonomy: { ...settings.autonomy, ...(patch.autonomy || {}) },
       backup: { ...settings.backup, ...(patch.backup || {}) }
      };
      try {
       await saveSettings();
       await applySettings();
       bus.emitValidated('settings.updated', { settings });
       res.writeHead(200, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ ok: true, settings }));
       return;
      } catch (e) {
       bus.emitValidated('settings.error', { error: e.message, source: 'save' });
       res.writeHead(500, { 'Content-Type': 'application/json' });
       res.end(JSON.stringify({ error: e.message }));
       return;
      }
      }
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Settings body must be an object' }));
      return;
     }

     // POST /api/settings/backup — trigger a real backup of settings + state
     if (sub === 'backup' && req.method === 'POST') {
      bus.emitValidated('backup.started', { timestamp: Date.now() });
      try {
      await ensureDir(BACKUPS_ROOT);
      const stamp = new Date(Date.now()).toISOString().replace(/[:.]/g, '-');
      const backupDir = join(BACKUPS_ROOT, `backup-${stamp}`);
      await ensureDir(backupDir);

      const sources = [SETTINGS_PATH,
       join(WORKSPACES_ROOT, 'nightshift.state.json'),
       join(WORKSPACES_ROOT, 'cron.jobs.json'),
       join(WORKSPACES_ROOT, '.standing-grants.json')];
      let copied = 0;
      for (const src of sources) {
       try {
       await fs.copyFile(src, join(backupDir, basename(src)));
       copied += 1;
       } catch (e) {
       if (e.code !== 'ENOENT') throw e;
       }
      }

      settings.backup.lastBackupAt = Date.now();
      settings.backup.backupCount = Number(settings.backup.backupCount) + 1;
      await saveSettings();

      bus.emitValidated('backup.completed', {
       backupDir, copied, count: settings.backup.backupCount, at: settings.backup.lastBackupAt
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
       ok: true, backupDir, copied, count: settings.backup.backupCount,
       at: settings.backup.lastBackupAt
      }));
      return;
      } catch (e) {
      bus.emitValidated('settings.error', { error: e.message, source: 'backup' });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
      return;
      }
     }

     // POST /api/settings/restore — restore from the latest backup
     if (sub === 'restore' && req.method === 'POST') {
      bus.emitValidated('restore.started', { timestamp: Date.now() });
      try {
      let dirs = [];
      try {
       dirs = await listFiles(BACKUPS_ROOT);
      } catch {
       dirs = [];
      }
      const backups = dirs
       .filter((d) => d.startsWith('backup-'))
       .sort();
      if (!backups.length) {
       throw new Error('No backups found');
      }
      const backupDir = join(BACKUPS_ROOT, backups[backups.length - 1]);
      const data = await atomicRead(join(backupDir, 'settings.json'), null);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
       throw new Error('Backup contains no settings');
      }

      settings = {
       ...DEFAULT_SETTINGS,
       ...data,
       security: { ...DEFAULT_SETTINGS.security, ...(data.security || {}) },
       autonomy: { ...DEFAULT_SETTINGS.autonomy, ...(data.autonomy || {}) },
       backup: { ...DEFAULT_SETTINGS.backup, ...(data.backup || {}) }
      };
      await saveSettings();
      await applySettings();

      settings.backup.lastRestoreAt = Date.now();
      await saveSettings();

      bus.emitValidated('restore.completed', {
       backupDir, at: settings.backup.lastRestoreAt
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
       ok: true, restoredFrom: backupDir, settings,
       at: settings.backup.lastRestoreAt
      }));
      return;
      } catch (e) {
      bus.emitValidated('settings.error', { error: e.message, source: 'restore' });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
      return;
      }
     }
     }

     // 404
     res.writeHead(404, { 'Content-Type': 'application/json' });
     res.end(JSON.stringify({ error: 'Not found' }));

     } catch (e) {
    console.error('[NEBULA STATION] Request error:', e);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
    }
   }

// Start server
async function start() {
  await initialize();
  
  const server = createServer(handleRequest);
  const PORT = process.env.PORT || 8787;
  
  server.listen(PORT, () => {
    console.log(`[NEBULA STATION] Sidecar running on http://localhost:${PORT}`);
    console.log(`[NEBULA STATION] SSE: http://localhost:${PORT}/api/events`);
    console.log(`[NEBULA STATION] API: http://localhost:${PORT}/api/run`);
  });
  
  // Graceful shutdown
  process.on('SIGINT', async () => {
    console.log('[NEBULA STATION] Shutting down...');
    bus.emitValidated(UBUS_EVENTS['system.shutdown'], { reason: 'SIGINT' });
    server.close();
    process.exit(0);
  });
}

// Only start the HTTP server when run directly (`node index.js`), so the
// module can be imported in tests without opening a listening port.
if (fileURLToPath(import.meta.url) === process.argv[1]) {
  start().catch(e => {
    console.error('[NEBULA STATION] Failed to start:', e);
    process.exit(1);
  });
}

export { bus, toolRegistry, consentBroker, standingGrants, approvals, notifications, workspaceLease, transcriptStore, memCore, concurrencyGate, runTable, resolveRunModel, getProvider, workflowEngine, teamOrchestrator, contentPipeline, revenueTracker, handleRequest, consentBlocksMutation, loadAgentRoster, conversations, conversationSeq };
