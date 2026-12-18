/**
 * @fileoverview NEBULA STATION Sidecar — Agent Runtime Entry Point
 * @license MIT
 */

import { createServer } from 'http';
import { promises as fs } from 'fs';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';

import { createUBus, UBUS_EVENTS } from './ubus.js';
import { selectProvider } from './providers/factory.js';
import { makeRegistry, registerBuiltinFamilies } from './tools/registry.js';
import { createConsentBroker, createStandingGrantManager } from './permissions.js';
import { createWorkspaceLease } from './workspace-lease.js';
import { checkOperation, isHardlinePath, POSTURES } from './workspace-safety.js';
import { createTranscriptStore, ROW_KINDS } from './transcriptstore.js';
import { createMemCore } from './memcore.js';
import { createConcurrencyGate, createRunTable } from './concurrency.js';
import { resolveTools, createCapGate, attenuate } from './capability/resolve.js';
import { atomicRead, atomicWrite, ensureDir } from './persistence.js';
import { runAgentLoop } from './loop.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, '..');
const WORKSPACES_ROOT = resolve(PROJECT_ROOT, 'WORKSPACES');

// Global instances
const bus = createUBus();
let agentRoster = [];
let providerInstances = new Map();
let toolRegistry = null;
let consentBroker = null;
let standingGrants = null;
let workspaceLease = null;
let transcriptStore = null;
let concurrencyGate = null;
let runTable = null;

// Initialize all subsystems
async function initialize() {
  // Ensure workspaces directory
  await ensureDir(WORKSPACES_ROOT);
  
  // Load agent roster
  await loadAgentRoster();
  
  // Initialize tool registry
  toolRegistry = makeRegistry({
    clamp: { perResultPercent: 0.15, perTurnPercent: 0.30, perResultFloor: 8000, perTurnFloor: 16000 }
  });
  await registerBuiltinFamilies(toolRegistry, {
    // Tool implementations will be wired here
  });
  
  // Initialize consent broker
  consentBroker = createConsentBroker({
    workspaceRoot: WORKSPACES_ROOT,
    getFullAccess: () => false, // Will be overridden per-agent
    askHuman: async (dk, scope, args) => {
      // In autonomous mode, deny by default
      bus.emitValidated(UBUS_EVENTS['permission.ask'], { dangerKey: dk, scope, args });
      return false;
    },
    bus
  });
  
  // Initialize standing grants
  standingGrants = createStandingGrantManager({ workspaceRoot: WORKSPACES_ROOT, bus });
  await standingGrants.load();
  
  // Initialize workspace lease
  workspaceLease = createWorkspaceLease({ workspacesRoot: WORKSPACES_ROOT, bus });
  
  // Initialize transcript store
  transcriptStore = createTranscriptStore({ transcriptsRoot: join(WORKSPACES_ROOT, 'transcripts'), bus });
  
  // Initialize concurrency
  concurrencyGate = createConcurrencyGate({ globalMax: 10, perAgentMax: 2, bus });
  runTable = createRunTable(bus);
  
  console.log('[NEBULA STATION] Sidecar initialized');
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

// Get agent by ID
function getAgent(agentId) {
  return agentRoster.find(a => a.id === agentId);
}

// Create provider for agent
async function getProvider(agent) {
  const cacheKey = `${agent.provider}:${agent.key}:${agent.baseUrl}`;
  if (providerInstances.has(cacheKey)) {
    return providerInstances.get(cacheKey);
  }
  
  const provider = await selectProvider({
    provider: agent.provider,
    key: agent.key,
    baseUrl: agent.baseUrl,
    modelId: agent.model,
    reasoningEffort: agent.reasoningEffort,
    bus
  });
  
  providerInstances.set(cacheKey, provider);
  return provider;
}

// Build capability context for agent
function buildCapCtx(agent, station) {
  const allTools = toolRegistry.list().map(t => t.name);
  const resolved = resolveTools(agent.id, station, { CAP_REGISTRY: {} }, { allTools, disabledCaps: agent.disabledCaps });
  
  return {
    canUse: createCapGate(resolved),
    consent: async (capability, scope, args) => {
      const fullAccess = agent.approvalMode === 'full';
      return consentBroker.check(capability, scope, args);
    },
    beforeToolExecute: async (toolCall, ctx) => {
      // Pre-tool hook for logging, checkpoints, etc.
    },
    workspace: {
      path: workspaceLease.getWorkspacePath(agent.id),
      read: async (p) => fs.readFile(p, 'utf8'),
      write: async (p, c) => fs.writeFile(p, c),
      list: async (p) => fs.readdir(p)
    }
  };
}

// API handler
async function handleRequest(req, res) {
  const url = new URL(req.url, `http://localhost:8787`);
  const path = url.pathname;
  
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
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
      const { agentId, messages, trigger, station } = JSON.parse(body);
      
      const agent = getAgent(agentId);
      if (!agent) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Agent not found' }));
        return;
      }
      
      const runId = randomUUID();
      
      // Acquire concurrency
      const concurrency = await concurrencyGate.acquire(agentId);
      
      // Acquire workspace lease (for mutating operations)
      const hasMutatingTools = messages.some(m => m.role === 'assistant' && m.tool_calls?.length);
      const lease = await workspaceLease.acquire(agentId, hasMutatingTools);
      
      // Get provider
      const provider = await getProvider(agent);
      
      // Build capability context
      const capCtx = buildCapCtx(agent, station || { rooms: [], agentPositions: {} });
      
      // Create transcript stream
      const streamId = `${agentId}-${runId}`;
      
      // Run agent loop
      const result = await runAgentLoop({
        messages: messages || [],
        provider,
        emit: bus.emitValidated.bind(bus),
        tools: toolRegistry,
        limits: { maxTurns: 50, maxTokens: 100000, maxCost: 10 },
        signal: AbortSignal.none,
        clock: () => Date.now(),
        cost: { calculate: (usage, model) => 0 }, // Stub
        dispatch: toolRegistry.dispatch.bind(toolRegistry),
        capCtx,
        agentId,
        runId,
        model: agent.model,
        trigger: trigger || 'manual'
      });
      
      // Release resources
      concurrency.release();
      lease.release();
      
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ runId, messages: result.messages, cost: result.cost, turns: result.turns }));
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
      const agent = JSON.parse(body);
      agent.id = agent.id || randomUUID();
      agentRoster.push(agent);
      await saveAgentRoster();
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(agent));
      return;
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

start().catch(e => {
  console.error('[NEBULA STATION] Failed to start:', e);
  process.exit(1);
});

export { bus, toolRegistry, consentBroker, workspaceLease, transcriptStore, concurrencyGate, runTable };
