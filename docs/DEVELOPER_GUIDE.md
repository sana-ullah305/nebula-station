# NEBULA STATION — Developer Guide

Extending agents, tools, factories, providers, and the frontend.

**Project:** NEBULA STATION
**Sidecar:** Node.js ESM HTTP API on `:8787` (`sidecar/`)
**Frontend:** Vanilla JS + U.bus + SSE (`frontend/app/`)
**Tests:** `npm run test:fast` / `npm test` (run from `sidecar/`)

---

## 1. Architecture Overview

NEBULA STATION is split into two parts that communicate over HTTP + Server-Sent Events:

| Layer | Responsibility | Entry point |
|-------|---------------|-------------|
| **Sidecar** | Agent runtime: LLM providers, tool dispatch, consent, memory, transcripts, factories, workflows, metrics | `sidecar/index.js` (`npm start`) |
| **Frontend** | Browser UI: station map, panels, agent management, command center | `frontend/index.html` → `frontend/app/main.js` |

### U.bus event bus

Both sides share a lightweight publish/subscribe bus called **U.bus**:

- Sidecar: `sidecar/ubus.js` — `createUBus()`, `UBUS_EVENTS`
- Frontend: `frontend/app/bus.js` — `UBus` class, shared `bus` instance

The sidecar publishes runtime events (agent created, task started, approval pending, etc.) onto its bus. The frontend connects to `GET /api/events` (SSE) and every sidecar bus event is re-dispatched onto the frontend bus so panels react to real state, not simulated state.

### SSE streaming

`GET /api/events` returns `text/event-stream`. Each bus event is written as:

```
data: {"type":"agent.created","payload":{...},"timestamp":...}

```

The frontend (`frontend/app/events.js`) opens an `EventSource`, parses each `data:` line, and calls `bus.emit(type, payload)`. Panels subscribe with `bus.on('event.type', handler)`.

### Persistence

All state lives under `WORKSPACES/` and is written with **atomic write** (`atomicWrite` in `sidecar/persistence.js`): temp file → `fsync` → atomic rename, with a `.bak` fallback on read (`atomicRead`). Files include:

- `WORKSPACES/agent.roster.json` — agents
- `WORKSPACES/factories.json` — factories
- `WORKSPACES/providers.json` — provider configs
- `WORKSPACES/settings.json` — system settings (security, autonomy, backup)
- `WORKSPACES/conversations.json` — conversations
- `WORKSPACES/transcripts/<stream>/transcript.jsonl` — per-stream append-only transcripts
- `WORKSPACES/notebook.json` — memory core records
- `WORKSPACES/.standing-grants.json` — consent standing grants

---

## 2. Adding a New LLM Provider

Providers live in `sidecar/providers/`. Every provider extends `LLMProvider` (`sidecar/providers/base-provider.js`) and implements three methods: `stream`, `getModels`, `healthCheck`.

### 2.1 Base interface

```js
// sidecar/providers/base-provider.js
export class LLMProvider {
  async *stream(messages, tools, options) {
    throw new Error('Not implemented');
  }
  async getModels() {
    throw new Error('Not implemented');
  }
  async healthCheck() {
    throw new Error('Not implemented');
  }
}
```

### 2.2 Create the adapter

Example: a minimal `example-provider.js`:

```js
// sidecar/providers/example.js
import { LLMProvider } from './base-provider.js';

export class ExampleProvider extends LLMProvider {
  constructor({ key, baseUrl, modelId, fetch, bus, rateLimiter, usageTracker }) {
    super();
    this.key = key;
    this.baseUrl = baseUrl || 'https://api.example.com/v1';
    this.modelId = modelId;
    this.fetch = fetch || globalThis.fetch;
    this.bus = bus;
  }

  async *stream(messages, tools, options = {}) {
    // Yield text chunks as they arrive from the model.
    // Emit progress events via this.bus?.emitValidated(...) if you want
    // frontend panels to observe streaming.
    yield { type: 'text', text: 'Hello from ExampleProvider' };
  }

  async getModels() {
    const res = await this.fetch(`${this.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${this.key}` }
    });
    const data = await res.json();
    return data.data?.map(m => ({ id: m.id, display_name: m.id })) ?? [];
  }

  async healthCheck() {
    try {
      await this.getModels();
      return true;
    } catch {
      return false;
    }
  }
}
```

### 2.3 Register in the factory

Edit `sidecar/providers/factory.js`:

1. Import the adapter:

```js
import { ExampleProvider } from './example.js';
```

2. Add a `case` to `selectProvider`:

```js
switch (provider?.toLowerCase()) {
  // ... existing cases
  case 'example':
    return new ExampleProvider(commonOpts);
  default:
    throw new Error(`Unknown provider: ${provider}`);
}
```

3. (Optional) Add fallback chains in `sidecar/providers/fallback-chain.js` (`DEFAULT_FALLBACK_CHAINS`) if your provider should have automatic fallbacks.

4. (Optional) Add the provider name to `AGENT_PROVIDERS` in `sidecar/index.js` so the agent management UI accepts it:

```js
const AGENT_PROVIDERS = ['openrouter', 'anthropic', 'openai-compatible', 'gemini', 'ollama', 'codex', 'claude-cli', 'example'];
```

### 2.4 Configure via the API

Providers are configured at runtime through `POST /api/providers`:

```http
POST /api/providers
Content-Type: application/json

{ "provider": "example", "key": "sk-...", "baseUrl": "https://api.example.com/v1", "modelId": "example-1" }
```

Then `GET /api/providers/:id/test` runs `healthCheck()`, and `GET /api/providers/:id/models` runs `getModels()`.

---

## 3. Adding a New Tool Family

Tools live in `sidecar/tools/builtin/`. Each family is a module exporting `{ family, tools }` and is registered through `registerBuiltinFamilies(registry)` in `sidecar/tools/builtin/index.js`.

### 3.1 Tool definition shape

From `sidecar/tools/registry.js` (ToolDef):

```js
{
  name: 'fs.read',                 // unique tool name
  description: 'Read a file',      // shown to the model
  inputSchema: { ... },            // JSON Schema for arguments
  outputSchema: { ... },           // optional
  capability: 'cabinet',           // required capability (gated by capCtx.canUse)
  scope: 'read',                   // 'read' | 'write' | 'execute'
  requiresConsent: true,           // consent gate (default true)
  network: false,                  // whether the tool makes network calls
  deferred: false,                 // hidden from wire format unless family enabled
  execute: async (args, ctx) => { ... }  // (args, ToolContext) => Promise<any>
}
```

### 3.2 Create the family module

Example: a new `sidecar/tools/builtin/weather.js` family:

```js
// sidecar/tools/builtin/weather.js
export const family = 'weather';

export const tools = [
  {
    name: 'weather.forecast',
    description: 'Get weather forecast for a location',
    inputSchema: {
      type: 'object',
      properties: {
        location: { type: 'string', description: 'City or coordinates' },
        units: { type: 'string', enum: ['c', 'f'], default: 'c' }
      },
      required: ['location']
    },
    capability: 'computer',
    scope: 'read',
    requiresConsent: false,
    network: true,
    execute: async (args, ctx) => {
      // ctx carries canUse, consent, mcp, workspace, emit, signal, etc.
      const { location, units = 'c' } = args;
      const res = await fetch(`https://api.weather.example.com/forecast?q=${encodeURIComponent(location)}&units=${units}`);
      const data = await res.json();
      return { location, units, forecast: data };
    }
  }
];

export default { family, tools };
```

### 3.3 Register the family

Edit `sidecar/tools/builtin/index.js`:

```js
import weatherFamily from './weather.js';

const FAMILIES = [
  fsFamily,
  webFamily,
  // ...
  mcpFamily,
  weatherFamily   // <-- add here
];
```

`registerBuiltinFamilies(registry, dependencies)` iterates `FAMILIES`, wraps each tool's `execute` with injected dependencies, and calls `registry.registerFamily(mod.family, tools)`.

### 3.4 Consent gate

Tools with `requiresConsent: true` (default) run through the 4-tier consent ladder in `sidecar/permissions.js`:

1. **Hardline** — unconditional deny (e.g. writing to `.env`, `.git`, `.ssh`)
2. **Bypass** — full-access mode (live predicate, revocable)
3. **Cache** — session / permanent standing grants
4. **Resolve** — read-only/non-network auto-allowed; mutations ask the human

The consent check happens inside `registry.dispatch(toolCall, ctx)` — the `ctx.consent(capability, scope, args)` function is provided by `buildCapCtx` in `sidecar/index.js`.

---

## 4. Adding a New MCP Server

MCP (Model Context Protocol) servers are managed by `sidecar/mcp/manager.js`. Discovered tools are registered into the tool registry as `mcp.<server>.<tool>` entries via `registerMCPTools`.

### 4.1 Create and connect a server

```js
import { createMCPManager } from './mcp/manager.js';

const mcpManager = createMCPManager(bus);

await mcpManager.addServer({
  id: 'mcp-filesystem',
  name: 'Local Filesystem',
  transport: 'stdio',
  command: 'npx',
  args: ['-y', '@modelcontextprotocol/server-filesystem', '/allowed/path'],
  env: {}
});

// or HTTP transport
await mcpManager.addServer({
  id: 'mcp-remote',
  name: 'Remote MCP',
  transport: 'http',
  url: 'https://mcp.example.com/sse',
  oauthToken: 'optional-oauth-token'
});
```

### 4.2 Register discovered tools

When a server connects, `onTools(serverId, tools)` fires. In `sidecar/index.js` `initialize()`:

```js
mcpManager = createMCPManager(bus, {
  onTools: (serverId) => {
    try {
      registerMCPTools(toolRegistry, mcpManager);
    } catch {
      // registration failures must not break server connect
    }
  }
});
```

`registerMCPTools` (in `sidecar/tools/builtin/mcp.js`) pulls `mcpManager.getTools(serverIds)` and registers each as `mcp.<serverId>.<toolName>` into the registry.

### 4.3 Call an MCP tool

```js
const result = await mcpManager.callTool('mcp-filesystem', 'read_file', { path: '/allowed/path/README.md' });
```

MCP tools appear in `registry.wireFormat()` and can be dispatched like any builtin tool through `toolRegistry.dispatch(toolCall, ctx)`.

---

## 5. Adding a New Factory Workflow

Factories are business units (e-commerce, freelance, content, software) defined in `sidecar/factory-store.js`. Workflows run through `sidecar/workflow.js` — sequential stages, each stage runs `runAgentLoop` with an agent, model, tools, and consent requirements.

### 5.1 Workflow definition shape

```js
/**
 * @typedef {object} StageDef
 * @property {string} id          - unique stage id
 * @property {string} name        - human-readable name
 * @property {string} agentId     - agent to run this stage
 * @property {string} model       - model override (optional)
 * @property {string} prompt      - system/user prompt for this stage
 * @property {string[]} tools     - tool names allowed in this stage
 * @property {boolean} requiresApproval - pause before execution
 * @property {number} maxTurns    - max agent turns
 */

/**
 * @typedef {object} WorkflowDef
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} factoryType - 'e-commerce' | 'freelance' | 'content' | 'software'
 * @property {StageDef[]} stages
 */
```

### 5.2 Define the workflow

Example: `sidecar/workflows/my-factory.js`:

```js
export const MY_FACTORY_WORKFLOW = {
  id: 'my-factory',
  name: 'My Custom Factory',
  description: 'A 3-stage custom production workflow',
  factoryType: 'e-commerce',
  stages: [
    {
      id: 'research',
      name: 'Research',
      agentId: 'agent-nova',
      prompt: 'Research the market opportunity for {{inputs.topic}}. Summarize findings.',
      tools: ['web.search', 'recall.read'],
      requiresApproval: false,
      maxTurns: 5
    },
    {
      id: 'draft',
      name: 'Draft',
      agentId: 'agent-pixel',
      prompt: 'Write a draft based on the research: {{stageOutputs.research}}',
      tools: ['notebook.write'],
      requiresApproval: true,
      maxTurns: 8
    },
    {
      id: 'publish',
      name: 'Publish',
      agentId: 'agent-cipher',
      prompt: 'Finalize and prepare for delivery: {{stageOutputs.draft}}',
      tools: ['deliverable.note'],
      requiresApproval: false,
      maxTurns: 5
    }
  ]
};
```

Stage prompts can reference `{{inputs.key}}` (workflow inputs) and `{{stageOutputs.<stageId>}}` (prior stage outputs) depending on how `runAgentLoop`/the workflow engine substitutes them — check `sidecar/loop.js` for the exact substitution used by your version.

### 5.3 Register the workflow

In `sidecar/index.js` `initialize()`, after creating the workflow engine:

```js
import { MY_FACTORY_WORKFLOW } from './workflows/my-factory.js';

// ...

workflowEngine.registerWorkflow(MY_FACTORY_WORKFLOW);
```

### 5.4 Run a workflow

First create a factory (POST /api/factories), then run:

```http
POST /api/factories/:factoryId/workflows/:workflowId/run
Content-Type: application/json

{ "inputs": { "topic": "NEBULA STATION launch" }, "trigger": "manual" }
```

Response includes the `run` with `stageResults`. List runs with `GET /api/factories/:id/workflows` and get a single run with `GET /api/factories/:id/workflows/:runId`.

Workflows emit `workflow.step` events on the sidecar bus, which flow to the frontend over SSE.

---

## 6. Adding a New Agent

Agents are defined in `WORKSPACES/agent.roster.json`, loaded by `sidecar/index.js` (`loadAgentRoster`), and exposed via `GET /api/agents`.

### 6.1 Agent record shape

```json
{
  "id": "agent-nova",
  "name": "NOVA",
  "specialty": "researcher",
  "persona": "analytical",
  "skin": "nova",
  "model": {
    "provider": "openrouter",
    "modelId": "anthropic/claude-3.5-sonnet",
    "tier": "balanced",
    "reasoningEffort": "medium"
  },
  "approvalMode": "ask",
  "executionProfile": "trusted-project",
  "skills": ["web-research", "arxiv-research"],
  "departmentId": "research",
  "workspaceId": "WORKSPACES/agent-nova",
  "budget": {
    "runCapUsd": 5,
    "agentDailyCapUsd": 25,
    "globalDailyCapUsd": 100
  },
  "createdAt": 1734567890000,
  "updatedAt": 1734567890000
}
```

Fields:
- `id` — unique agent id (used in `buildCapCtx`, `resolveRunModel`, metrics)
- `specialty` — one of `owner`, `chief`, `researcher`, `engineer`, `writer`, `marketer` (validated by `validateAgentInput`)
- `model.provider` — one of `AGENT_PROVIDERS` in `sidecar/index.js`
- `approvalMode` — `ask`, `full`, etc. Feeds the consent broker's `getFullAccess` / bypass tier
- `budget.runCapUsd` / `agentDailyCapUsd` / `globalDailyCapUsd` — per-agent cost caps
- `departmentId` — department the agent belongs to (used for scope enforcement)

### 6.2 Add via API

```http
POST /api/agents
Content-Type: application/json

{
  "name": "Agent Name",
  "specialty": "engineer",
  "departmentId": "factory",
  "model": { "provider": "openrouter", "modelId": "anthropic/claude-3.5-sonnet" },
  "budget": { "runCapUsd": 8, "agentDailyCapUsd": 40, "globalDailyCapUsd": 150 }
}
```

### 6.3 Edit the roster file directly

Edit `WORKSPACES/agent.roster.json` and restart the sidecar, or use `POST /api/agents` (persisted automatically via `saveAgentRoster()`).

---

## 7. Adding a New Frontend Panel

Panels live in `frontend/app/`. The established pattern (see `frontend/app/tasks.js`, `frontend/app/deliverables.js`) is:

1. A class that imports `bus` from `./bus.js`
2. Constructor calls `_createPanel()`, appends to container, calls `_bind()`, then fetches data
3. `_createPanel()` builds a `<div>` with `class="panel <name>-panel"` and `pointer-events="auto"`
4. `_bind()` wires buttons/filters to fetch methods
5. Fetch methods call `fetch(\`${this.apiBase}/api/...\`)`, update internal state, re-render, and `bus.emit('<panel>.event', ...)`
6. `toggle()` shows/hides and refreshes on show
7. Registered and instantiated in `frontend/app/main.js`

### 7.1 Example panel

`frontend/app/example-panel.js`:

```js
import { bus } from './bus.js';

const API_BASE = 'http://localhost:8787';

export class ExamplePanel {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.items = [];

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this.fetchItems(); // best effort
  }

  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) this.fetchItems();
    return this;
  }

  async fetchItems() {
    try {
      const res = await fetch(`${this.apiBase}/api/example`);
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      const data = await res.json();
      this.items = Array.isArray(data.items) ? data.items : [];
      this._render();
      bus.emit('example.list.fetched', { items: this.items });
    } catch (e) {
      this._notify(`Sidecar unreachable at ${this.apiBase}`, 'bad');
      bus.emit('example.error', { error: e.message });
    }
  }

  _notify(message, kind = 'ok') {
    const el = this.el.querySelector('#example-msg');
    if (el) {
      el.textContent = message;
      el.className = `msg ${kind}`;
    }
  }

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'example-panel';
    panel.className = 'panel example-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">EXAMPLE</div>
        <div class="panel-actions">
          <button id="example-refresh" class="btn btn-sm" title="Refresh">↻</button>
        </div>
      </div>
      <div id="example-msg" class="msg"></div>
      <div id="example-list"></div>
    `;
    return panel;
  }

  _bind() {
    const btn = this.el.querySelector('#example-refresh');
    if (btn) btn.addEventListener('click', () => this.fetchItems());
  }

  _render() {
    const list = this.el.querySelector('#example-list');
    if (!list) return;
    list.innerHTML = this.items.map(i => `<div>${escapeHtml(String(i.name || i.id))}</div>`).join('');
  }
}

function escapeHtml(text) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return String(text).replace(/[&<>"']/g, m => map[m]);
}
```

### 7.2 Register in main.js

```js
// frontend/app/main.js
import { ExamplePanel } from './example-panel.js';

async function main() {
  // ... existing setup ...

  // 4m. Example panel
  const example = new ExamplePanel({});

  // Topbar nav
  const navExample = document.getElementById('nav-example');
  if (navExample) {
    navExample.addEventListener('click', () => { example.toggle(); });
    bus.on('example.list.fetched', (e) => { /* optional UI reaction */ });
  }
}
```

Add a `<button id="nav-example">` element to `frontend/index.html` if you want a topbar nav entry.

---

## 8. API Reference

Base URL: `http://localhost:8787`. All endpoints return JSON. CORS is enabled (`*`).

### 8.1 System

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Health: `{ ok, version, uptime, agents, timestamp }` |
| GET | `/api/events` | SSE stream of sidecar U.bus events |
| POST | `/api/run` | Run an agent turn: `{ agentId, messages, trigger, model?, station? }` |

### 8.2 Providers

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/providers` | List configured providers (masked keys, cached health/models) |
| POST | `/api/providers` | Create provider config |
| GET | `/api/providers/:id` | Get provider |
| PUT | `/api/providers/:id` | Update provider |
| DELETE | `/api/providers/:id` | Delete provider |
| GET | `/api/providers/:id/models` | Fetch + cache models (`getModels()`) |
| POST | `/api/providers/:id/test` | Run `healthCheck()` |
| GET | `/api/providers/cost` | Per-model spend summary from usage receipts |

### 8.3 Factories

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/factories` | List (`?type`, `?status`, `?owner`, `?agentId`) |
| POST | `/api/factories` | Create (`name`, `type`, `owner`, `agents`, `workflows`, `status`, `config`) |
| GET | `/api/factories/:id` | Get factory |
| PUT | `/api/factories/:id` | Update factory |
| DELETE | `/api/factories/:id` | Delete factory |

Factory types: `e-commerce`, `freelance`, `content`, `software`. Statuses: `draft`, `active`, `paused`, `archived`, `inactive`.

### 8.4 Workflows / Tasks

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/workflows` | List registered workflow definitions |
| POST | `/api/factories/:id/workflows/:workflowId/run` | Run a workflow (`{ inputs, trigger }`) |
| GET | `/api/factories/:id/workflows` | List runs for a factory |
| GET | `/api/factories/:id/workflows/:runId` | Get a single run |
| GET | `/api/tasks` | List tasks (workflow runs) with filters |
| GET | `/api/tasks/:id` | Task detail |
| GET | `/api/tasks/:id/transcript` | Per-run transcript (`?limit=`) |

### 8.5 Agents

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/agents` | List agents (roster) |
| POST | `/api/agents` | Create agent |
| GET | `/api/agents/:id` | Inspect agent |
| PUT | `/api/agents/:id` | Configure agent |
| DELETE | `/api/agents/:id` | Delete agent |

### 8.6 Deliverables

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/deliverables` | List (`?type`, `?status`, `?agentId`, `?q`, `?since`) |
| POST | `/api/deliverables` | Create (write consent required) |
| GET | `/api/deliverables/:id` | Get (+ versions) |
| POST | `/api/deliverables/:id/version` | New version |
| POST | `/api/deliverables/:id/approve` | Approve (`{ actor, reason }`) |
| POST | `/api/deliverables/:id/reject` | Reject (`{ actor, reason }`) |
| GET | `/api/deliverables/:id/audit` | Audit trail |

### 8.7 Approvals

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/approvals` | List (`?status`, `?type`, `?agentId`) |
| POST | `/api/approvals` | Create pending approval |
| POST | `/api/approvals/:id/approve` | Approve |
| POST | `/api/approvals/:id/reject` | Reject |

### 8.8 Grants (standing consent)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/grants` | List standing grants |
| POST | `/api/grants/grant` | Create grant (`{ capability, scope, provenance }`) |
| POST | `/api/grants/revoke` | Revoke grant |

### 8.9 Notifications

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/notifications` | List (`?unread`, `?type`, `?limit`) |
| POST | `/api/notifications/:id/dismiss` | Dismiss |

### 8.10 Memory

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/memory/search` | Cross-agent search (`?agentId`, `?q`, `?scope`, `?kind`, `?minTrust`, `?limit`) |
| POST | `/api/memory/write` | Write scope-enforced record |
| GET | `/api/memory/:id` | Read a record |

### 8.11 Conversations

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/conversations` | List (`?type`, `?agentId`, `?taskId`) |
| POST | `/api/conversations` | Create |
| GET | `/api/conversations/:id` | Get (+ messages) |
| POST | `/api/conversations/:id/messages` | Send message |

### 8.12 Settings

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/settings` | Settings + live driver status |
| PUT | `/api/settings` | Update (merged, persisted) |
| POST | `/api/settings/backup` | Trigger backup |
| POST | `/api/settings/restore` | Restore from latest backup |

### 8.13 Departments / Capabilities

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/departments` | Departments with objects and capabilities |
| GET | `/api/capabilities` | Capability registry by object type |
| POST | `/api/capabilities/:id/grant` | Grant capability to department/object |

### 8.14 Metrics

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/metrics` | System-wide KPI totals |
| GET | `/api/metrics/agents` | All agents with KPIs |
| GET | `/api/metrics/agents/:id` | Single agent KPI detail |

---

## 9. Testing

Tests run from `sidecar/`:

```bash
# Fast tests only
npm run test:fast

# Full test suite (fast + integration)
npm test
```

Scripts in `sidecar/package.json`:

- `start` — `node index.js` (starts the HTTP API on :8787)
- `test:fast` — `node --test test/fast/*.test.js`
- `test` — `node --test test/**/*.test.js`

There is also `scripts/test-all.sh` at the repo root which runs sidecar + frontend + e2e + security + perf suites.

### Writing tests

Place test files in `sidecar/test/fast/` (unit, fast) or `sidecar/test/integration/`. Tests use Node's built-in `--test` runner (Node >= 22). Example:

```js
import { assert } from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('my feature', () => {
  it('does something', () => {
    assert.equal(1 + 1, 2);
  });
});
```

---

## 10. Persistence

All writes use `sidecar/persistence.js`:

- **`atomicWrite(filePath, data, options)`** — writes to a temp file, `fsync`s, then atomically renames. Creates a `.bak` of the previous file. Supports `append` mode (used by the transcript store) and `createBackup: false` for raw text writes.
- **`atomicRead(filePath, defaultValue)`** — reads JSON; on `ENOENT` returns `defaultValue`; on corrupt JSON falls back to the `.bak` file.
- **`ensureDir(dirPath)`** — recursive `mkdir`.
- **`listFiles(dirPath)`** — directory listing, returns `[]` if missing.
- **`atomicRemove(filePath)`** — removes file and its `.bak`.

Stores built on these primitives:
- `factory-store.js` — `WORKSPACES/factories.json`
- `memcore.js` — `WORKSPACES/notebook.json`
- `transcriptstore.js` — `WORKSPACES/transcripts/<stream>/transcript.jsonl` (append-only)
- `permissions.js` — `WORKSPACES/.standing-grants.json`
- `sidecar/index.js` — `WORKSPACES/agent.roster.json`, `providers.json`, `settings.json`, `conversations.json`

The `WORKSPACES/` directory root is resolved at `sidecar/index.js` as `<repo-root>/WORKSPACES`.

---

## 11. U.bus Events (selected)

Sidecar bus events (`sidecar/ubus.js`, `UBUS_EVENTS`) that stream over SSE:

- `agent.created`, `agent.updated`, `agent.deleted`
- `workflow.step` — per stage start/complete/fail
- `workflow.approval_required` — deliverable approval needed
- `permission.grant`, `permission.deny`, `permission.ask`
- `approval.pending`, `approval.approved`, `approval.rejected`
- `notification.created`, `notification.dismissed`
- `message.sent`, `delegation.started`
- `conversation.created`
- `task.selected`, `task.error`
- `provider.fallback` — provider created/updated/deleted/healthy/unhealthy
- `settings.updated`, `settings.error`
- `backup.started`, `backup.completed`, `restore.started`, `restore.completed`
- `grant.updated`
- `capability.grant`
- `system.error`, `system.shutdown`

Frontend panels subscribe via `bus.on('<event>', handler)` in `main.js` and per-panel setup.
