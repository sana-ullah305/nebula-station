# NEBULA STATION — Owner's Manual

**NEBULA STATION** is an autonomous AI space station and business operating system. You (the Owner) command a crew of AI agents from a CRT-styled desktop interface backed by a Node.js sidecar API on `http://localhost:8787`.

This manual covers every screen, workflow, and setting actually built into the station. Features marked **pending credentials** require external accounts/API keys that are not yet connected; features marked **not yet built** are planned but not implemented. Nothing here is simulated — every panel reflects live runtime state, except where noted.

---

## 1. Getting Started

### 1.1 Start the station

```bash
# From the repository root
cd /home/ocsic/projects/agi/sidecar
npm start          # runs `node index.js`
```

The sidecar serves both the API and the frontend on one port:

| URL | Purpose |
|-----|---------|
| `http://localhost:8787` | Station frontend (CRT canvas + UI panels) |
| `http://localhost:8787/api/health` | Health check (JSON) |
| `http://localhost:8787/api/events` | Server-Sent Events (SSE) live event stream |

### 1.2 SSE connection

The frontend opens a Server-Sent Events stream to `/api/events` automatically on load. The topbar shows the connection state:

- **Online** — stream connected, station animations reflect live runtime events.
- **Offline** — stream disconnected; the sidecar may not be running or the port may be blocked.

If the stream never connects, verify `npm start` is running and nothing else is using port 8787 (see Troubleshooting).

### 1.3 First look

When the station loads you see:

- The **space station view** (canvas) — the virtual station with departments, rooms, objects, conveyors, and agents at their desks. Agent movement is driven by real runtime events, not animation loops.
- The **topbar** — station brand, connection dot, and navigation pills that open each panel.
- **UI panels** (slide-over / fixed overlays): Agent Management, Agent Profiles, Provider Management, Memory Explorer, OUTBOX, Conversations, Task Management, Department Management, Approvals Queue, Notifications Center, System Settings, Command Center.

The station ships with a sealed agent roster of five crew members in `WORKSPACES/agent.roster.json`:

| Agent | Specialty | Department | Default model |
|-------|-----------|------------|---------------|
| OWNER | owner | command | openrouter / claude-3.5-sonnet |
| ULTROD | chief | command | openrouter / claude-3.5-sonnet |
| NOVA | researcher | research | openrouter / claude-3.5-sonnet |
| FORGE | engineer | factory | openrouter / claude-3.5-sonnet |
| PIXEL | writer | creative | openrouter / claude-3.5-sonnet |
| CIPHER | marketer | comms | openrouter / claude-3.5-sonnet |

Each agent has a budget (per-run cap, per-day cap, global cap), an approval mode (`ask`/`full`), skills, and an execution profile. All of these are editable — see Agent Profiles (§5).

---

## 2. UI Map (Topbar Navigation)

Topbar pills open the corresponding panel:

| Pill | Panel | Section |
|------|-------|---------|
| Command Center | Command Center dashboard | §6 |
| Agents | Agent Management | §4 |
| Profile | Agent Profile deep-dive | §5 |
| Providers | Provider Management | §7 |
| Factories | Factory & workflow runs | §8 |
| Tasks | Task queue & history | §10 |
| Memory | Memory Explorer | §9 |
| Outbox | OUTBOX deliverables | §11 |
| Conversations | Conversation threads | §12 |
| Departments | Department Management | §13 |
| Approvals | Approvals Queue | §14 |
| Notifications | Notifications Center | §15 |
| Settings | System Settings | §16 |

Each panel has its own close button; panels can overlap. The station canvas remains visible behind panels.

---

## 3. How the Station Works (Mental Model)

- **Sidecar** = the runtime (Node.js on :8787). It owns the agent roster, providers, tools, memory, workflows, approvals, notifications, settings, and persistence. All state is written to `WORKSPACES/` as atomic JSON files (fsync-before-rename, with `.bak` last-known-good recovery).
- **Frontend** = Vanilla JS over a Canvas 2D + WebGL CRT renderer. It talks to the sidecar via REST API and SSE. The station layout (rooms, objects, doors) maps 1:1 to real capability grants: placing an object in a department grants the corresponding tool capability to agents working there.
- **U.bus** = internal event bus. Every state transition (agent run start/end, approval pending, notification created, grant updated, backup completed) emits a validated event that the frontend renders live.
- **Consent** = fail-closed by default. Tools require consent through a 4-tier ladder (hardline → bypass → cache → resolve). Standing grants and approval-mode settings control whether the owner is prompted.

---

## 4. Agent Management (Create, Configure, Inspect, Delete)

**Panel**: Agents (topbar pill `nav-agents`)  
**API**: `GET/POST /api/agents`, `GET/PUT/DELETE /api/agents/:id`

### 4.1 The roster

The roster holds every agent in the station. It starts with the five built-in agents (OWNER, ULTROD, NOVA, FORGE, PIXEL, CIPHER). You can add custom agents at any time.

### 4.2 Create an agent

Open the Agent Management panel → fill the create form → submit. Required fields:

- **name** — display name
- **specialty** — one of: `owner`, `chief`, `researcher`, `engineer`, `writer`, `marketer`
- **model** — provider + model ID (see §7 for providers)
- **budget** — `runCapUsd`, `agentDailyCapUsd`, `globalDailyCapUsd` (non-negative numbers; daily must not exceed global)

Optional: `persona`, `skin`, `departmentId`, `approvalMode` (`ask` or `full`), `executionProfile`, `skills` (skill id list).

The sidecar validates input and returns 400 with error messages on invalid submissions.

### 4.3 Inspect an agent

Click any agent row in the list, or open the profile view, to see: ID, name, specialty, department, model (provider/model ID/tier/reasoning effort), approval mode, execution profile, skills, budget caps, and timestamps.

API: `GET /api/agents/:id`

### 4.4 Configure (edit) an agent

From the agent row or profile view, edit any editable field and save. Validated the same way as create. Changes persist to `WORKSPACES/agent.roster.json` and emit an `agent.updated` bus event (topbar flashes a notification).

API: `PUT /api/agents/:id`

### 4.5 Delete an agent

Click the delete action on an agent row. Confirmed deletion removes the agent from the roster, persists the change, and emits `agent.deleted`. Deletion cannot be undone — there is no trash bin. Re-create the agent manually if needed.

API: `DELETE /api/agents/:id`

### 4.6 Built-in agents

You may edit or delete built-in agents, but they are referenced by factory workflows (e.g. Content Factory stages use `agent-nova`, `agent-ultrod`, `agent-pixel`, `agent-cipher`). If you delete or rename one, factory stages that reference it by ID will fail to start. Prefer editing over deleting built-ins.

---

## 5. Agent Profiles (Personality, Model, Tools, Budget, Memory)

**Panel**: Agent Profile deep-dive (opened from an agent row)  
**API**: same as Agent Management (§4) plus `GET /api/metrics/agents/:id` for KPIs

Each agent profile has five editable sections:

| Section | What you set |
|---------|-------------|
| **Identity** | Name, specialty, persona, skin, department |
| **Model** | Provider, model ID, tier (`reasoning`/`balanced`), reasoning effort (`high`/`medium`/`low`) |
| **Tools & Skills** | Skill IDs granted to the agent (e.g. `web-research`, `code.run`, `etsy-connector`) |
| **Budget** | Per-run cap, per-day cap, global daily cap (USD) |
| **Memory** | Memory scope visibility (org / department / project) — see §9 |

Model selection resolves per run as: **task override > agent config (roster) > default** (`openrouter` / `anthropic/claude-3.5-sonnet`). A task launched from the Task panel can override the agent's model for that run only.

KPIs (tasks completed, cost per task, success rate, average turns, last run) are computed by the metrics store and shown in the profile — requires runs to have occurred (T030).

---

## 6. Command Center (Dashboard)

**Panel**: Command Center (home view, opens by default)  
**API**: `GET /api/metrics`, `GET /api/metrics/agents`, `/api/health`

The Command Center aggregates live sidecar state:

- **System metrics**: agent count, uptime, total tasks, system-wide cost
- **Agent KPIs**: per-agent tasks completed/failed/skipped, total cost, average cost per task, success/failure rate, average turns, last run at
- **Costs**: per-model spend summary (`/api/providers/cost`) from real usage receipts
- **Health**: provider health status and latency (from the last health check), SSE connection state

Use it as the daily status page: how many agents are active, what they cost, whether providers are healthy, and whether the station is online.

---

## 7. Provider Management (Add, Edit, Test Providers)

**Panel**: Providers (topbar pill `nav-providers`)  
**API**: `GET/POST /api/providers`, `GET/PUT/DELETE /api/providers/:id`, `GET /api/providers/:id/models`, `POST /api/providers/:id/test`, `GET /api/providers/cost`

### 7.1 Supported providers

Seven provider types are supported (T012):

| Provider | Use | Notes |
|----------|-----|-------|
| OpenRouter | Model aggregator (many models) | Default provider; needs an API key |
| Anthropic | Claude models | Needs API key |
| OpenAI-compatible | Any OpenAI API-compatible endpoint | Needs API key + base URL |
| Gemini | Google Gemini models | Needs API key |
| Ollama | Local self-hosted models | Base URL (e.g. `http://localhost:11434`), key usually empty |
| Codex | OpenAI Codex | Needs API key |
| Claude CLI | Anthropic Claude CLI | Local binary invocation |

### 7.2 Add a provider

Open the Providers panel → Add provider → choose type, enter API key (masked in UI), base URL (optional), default model ID and reasoning effort (optional), then save. Credentials are persisted to `WORKSPACES/providers.json`. Keys are masked (`abcd…efgh`) in listings.

### 7.3 Test a provider (health check)

Click **Test** on any provider row. The sidecar instantiates the provider adapter and runs its `healthCheck()`. Results are cached on the provider row: healthy/unhealthy, latency in ms, last checked at, and any error message. Unhealthy providers are still usable — the fallback chain can route around them.

### 7.4 Model catalog

Click **Models** on a provider row to fetch and cache that provider's model list (`getModels()`). Cached models appear in agent model selectors. Fetching requires network and valid credentials; failures are shown as an error on the row.

### 7.5 Cost tracking

Every agent run logs a usage receipt (`logUsageReceipt`) keyed by provider + model. `GET /api/providers/cost` returns per-model spend summary. Costs appear in the Providers panel cost card and Command Center. Real costs only accrue when real provider calls are made (see Credentials, §19).

### 7.6 Fallback chains

Each provider has a default fallback chain (`sidecar/providers/fallback-chain.js`). If the primary provider fails mid-run, the runtime attempts the fallbacks in order using their own stored credentials.

---

## 8. Factories & Workflows (Content Factory, Software Factory)

**Panel**: Factory views; runs via `POST /api/factories/:id/workflows/:workflowId/run`  
**API**: `GET/POST /api/factories`, `GET/PUT/DELETE /api/factories/:id`, `GET /api/workflows`, workflow run/list/get endpoints

A **factory** is a production line: a named entity with an assigned agent and a linked workflow. A **workflow** is a sequence of stages, each executed by a real agent through the agent loop with real tool dispatch and consent enforcement.

### 8.1 Built-in workflows

Two workflows are registered at sidecar startup:

#### Content Factory — 7 stages
`Research → Strategy → Scripting → Production → Review → Publish → Analyze`

| Stage | Agent | Tools | Approval |
|-------|-------|-------|----------|
| Research | NOVA | web_search, web_fetch | No |
| Strategy | ULTROD | notebook.write/read | No |
| Scripting | PIXEL | notebook.write/read | No |
| Production | PIXEL | notebook.write/read | No |
| Review | ULTROD | notebook.write/read/feedback | **Yes** (human sign-off) |
| Publish | CIPHER | web_request, notebook.write/read | No |
| Analyze | NOVA | web_search, web_fetch, notebook.write/read | No |

#### Software Factory — 8 stages
`Requirements → Design → Implement → Test → Review → Deploy → Monitor → Retrospect`

| Stage | Agent | Tools | Approval |
|-------|-------|-------|----------|
| Requirements | NOVA | web_search, web_fetch | No |
| Design | ULTROD | notebook.write/read | No |
| Implement | FORGE | notebook.write/read | No |
| Test | FORGE | notebook.write/read | No |
| Review | ULTROD | notebook.write/read/feedback | **Yes** (human sign-off) |
| Deploy | FORGE | notebook.write/read | No |
| Monitor | NOVA | web_search, web_fetch, notebook.write/read | No |
| Retrospect | ULTROD | notebook.write/read | No |

Review stages require human sign-off: they create an approval card in the Approvals Queue (§14) and pause until you approve or reject.

### 8.2 Create a factory

`POST /api/factories` with `{ name, type, agentId, ... }`. List with filters `?type=`, `?status=`, `?owner=`, `?agentId=`.

### 8.3 Run a workflow

`POST /api/factories/:factoryId/workflows/:workflowId/run` with `{ inputs, trigger }`. The workflow engine runs stages sequentially; each stage dispatches `runAgentLoop` for its assigned agent with the stage prompt and tools. Stage results, cost, turns, and transcripts are recorded per run.

List runs for a factory: `GET /api/factories/:id/workflows`  
Get a single run: `GET /api/factories/:id/workflows/:runId`

### 8.4 Watch a run

While a workflow runs, the station canvas shows conveyors carrying work items from source to bay, and agents animate at desks — driven by real bus events from each stage. Completed runs show stage results, cost, and turns in the task detail view (§10).

The visual workflow builder (canvas node editor, T026) is **not yet built**.

---

## 9. Memory (Memory Explorer)

**Panel**: Memory Explorer (topbar pill `nav-memory`)  
**API**: `GET/POST /api/memory/search`, `POST /api/memory/write`, `GET /api/memory/:id`

The Cortex memcore stores long-term agent memory with trust math and provenance. Every memory record carries:

- Scope (`org`, `department`, `project`)
- Agent ID
- Kind, title, body
- Trust score, use count, pinned flag

### 9.1 Browse

Open the Memory Explorer to list recent memories. The list shows title, body preview, agent, scope, trust, and last used.

### 9.2 Search & filter

Search with `?q=` (full-text), `?scope=`, `?agentId=`, `?kind=`, `?minTrust=`, `?limit=`. Cross-agent search works within a scope — e.g. search all `project`-scoped memories regardless of which agent wrote them.

### 9.3 Write

`POST /api/memory/write` with `{ agentId, ...record }` writes a scope-enforced record. The Memory Explorer panel includes a write form.

### 9.4 Scopes

| Scope | Visibility |
|-------|------------|
| org | Visible to all agents |
| department | Visible within a department |
| project | Visible within a project (per-agent workspace context) |

Scope enforcement happens in memcore; reads outside an agent's permitted scope are denied.

---

## 10. Task Management (Queue, History, Drill-down)

**Panel**: Tasks (topbar pill `nav-tasks`)  
**API**: `GET /api/tasks`, `GET /api/tasks/:id`, `GET /api/tasks/:id/transcript`

A task is a workflow run (factory production run). The task list shows every run with: ID, factory, workflow name, status, agent IDs, current stage, turns, cost, started/completed at.

### 10.1 Queue

Filter by `?status=`, `?agentId=`, `?factoryId=`, `?q=`. Sorted by started time, newest first.

### 10.2 Drill-down

Open a task to see its factory, workflow, all stage results (per stage: agent, cost, turns, output), inputs, and outputs.

### 10.3 Transcript

`GET /api/tasks/:id/transcript` returns the per-run transcript stream (`task:<id>`): every message row with kind, content, turn, and metadata. Use it to audit exactly what an agent said and which tools it called during a run.

---

## 11. OUTBOX (Deliverables)

**Panel**: OUTBOX (topbar pill `nav-outbox`)  
**API**: `GET/POST /api/deliverables`, `GET /api/deliverables/:id`, `POST /api/deliverables/:id/version\|approve\|reject`, `GET /api/deliverables/:id/audit`

The OUTBOX holds business deliverables produced by agents and factories: listings, proposals, code, and designs (T035).

### 11.1 Listing

`GET /api/deliverables` with filters `?type=`, `?status=`, `?agentId=`, `?q=`, `?since=`. Each row shows title, type, status, agent, version, timestamps.

### 11.2 Create

`POST /api/deliverables` with `{ agentId, runId, title, content, type, filePath, metadata, actor }`. Requires write consent on `compute:deliverable`.

### 11.3 Versioning

Every deliverable starts at version 1. `POST /api/deliverables/:id/version` creates a new version with `{ actor, title, content, type, reason }`. Version history is retained; the current version is always readable.

### 11.4 Approve / Reject

- `POST /api/deliverables/:id/approve` — `{ actor, reason }` — marks the deliverable approved.
- `POST /api/deliverables/:id/reject` — `{ actor, reason }` — marks it rejected.

Both emit a `workflow.approval_required` bus event and write to the audit trail.

### 11.5 Audit trail

`GET /api/deliverables/:id/audit` returns the full version/approve/reject history: who did what, when, and why. This is the compliance record for every OUTBOX item.

---

## 12. Conversations (Per-Agent, Per-Task, Delegation Threads)

**Panel**: Conversations (topbar pill `nav-conversations`)  
**API**: `GET/POST /api/conversations`, `GET /api/conversations/:id`, `POST /api/conversations/:id/messages`

Three conversation types: `agent`, `task`, `delegation`.

- **Agent thread** — conversation with a single agent.
- **Task thread** — tied to a specific task/run.
- **Delegation thread** — records a handoff from one agent to another (e.g. ULTROD → NOVA), with `from`/`to` on each delegation message.

Each conversation lists title, participants, message count, delegations, and timestamps. Open one to see messages with actor, text, kind, and turn. Send a message via `POST /api/conversations/:id/messages` with `{ actor, text, kind, turnId, meta, delegation }`.

Delegation threads are visible in real time in the Conversations panel and flash a topbar notification when started.

---

## 13. Department Management (Rooms, Objects, Capability Grants)

**Panel**: Departments (topbar pill `nav-departments`)  
**API**: `GET /api/departments`, `GET /api/capabilities`, `POST /api/capabilities/:id/grant`

The station map has seven departments (rooms), mirroring the frontend world model:

| ID | Name | Type | Objects |
|----|------|------|---------|
| bridge | Command Center | bridge | computer, orchestrator |
| research | Research Laboratory | research | dish, cabinet, notebook |
| engineering | Factory Bay | engineering | workbench, cabinet, notebook |
| studio | Creative Studio | studio | studio, cabinet, notebook |
| mess | Comms Department | mess | dish, cabinet, notebook |
| quarters | Finance/Dev Lab | quarters | computer, cabinet, notebook |
| workshop | Storage/OUTBOX | workshop | cabinet, notebook |

### 13.1 Capability grants

Each object type grants capabilities (from `CAP_REGISTRY`). Example: placing a `notebook` in a department grants notebook capabilities; a `computer` grants compute capabilities. `GET /api/capabilities` lists every object type and its grants.

### 13.2 Grant / revoke

`POST /api/capabilities/:id/grant` with `{ departmentId, objectType, capId }` creates a standing capability grant for a department/object. Grants are emitted as `capability.grant` bus events and reflected in agent capability context during runs.

**Note**: the sidecar's department layout is a minimal in-memory seed mirroring the frontend map; grants are tracked in memory only and are lost on restart (per sidecar/index.js comment). The frontend Department Management panel lets you edit the station map, place objects, and update grants live.

---

## 14. Approvals Queue (Pending Cards, History, Grant Management)

**Panel**: Approvals Queue (topbar pill `nav-approvals`)  
**API**: `GET/POST /api/approvals`, `POST /api/approvals/:id/approve\|reject`, `GET/POST /api/grants` (grant/revoke)

### 14.1 Pending cards

Every consent decision that needs the owner shows as an approval card: capability, scope, agent, args, status (`pending`/`approved`/`rejected`), created at. Review-stage factory workflows auto-create approvals requiring human sign-off.

### 14.2 Decide

Open a card → **Approve** or **Reject** with `{ actor, reason }`. The decision is emitted as `approval.approved` / `approval.rejected` and the runtime continues or halts accordingly.

### 14.3 Standing grants

`GET /api/grants` lists standing capability grants (capability, scope, provenance). `POST /api/grants/grant` creates one; `POST /api/grants/revoke` removes one. Standing grants let the owner pre-authorize capabilities so agents don't ask every time (unattended grants for routines — T020 not yet built, but the grant/revoke API exists).

---

## 15. Notifications Center (System + Channel Notifications)

**Panel**: Notifications Center (topbar pill `nav-notifications`)  
**API**: `GET /api/notifications` (`?unread=`, `?type=`, `?limit=`), `POST /api/notifications/:id/dismiss`

Two notification types:

- **system** — system errors, backup/restore lifecycle, approval events
- **channel** — channel-hub notifications (Telegram/Discord/Slack/Matrix/Signal — channel connectors not yet built; see §19)

List with filters, mark unread, and dismiss individual notifications. Dismissal emits `notification.dismissed`. Every notification is real system/channel state; nothing is simulated.

---

## 16. System Settings (Security, Autonomy, Backup/Restore)

**Panel**: System Settings (topbar pill `nav-settings`)  
**API**: `GET/PUT /api/settings`, `POST /api/settings/backup`, `POST /api/settings/restore`

Settings are real, persisted system state in `WORKSPACES/settings.json`, not UI-only flags. Changing them calls `applySettings()`, which starts/stops the live autonomy drivers.

### 16.1 Security

| Setting | Values | Effect |
|---------|--------|--------|
| Consent mode | `interactive` \| `autonomous` \| `full-access` | `interactive`: ask/deny via consent ladder. `autonomous`: deny by default, no human prompt. `full-access`: bypass tier (revocable). |
| E-STOP | `true`/`false` | Durable halt: night shift stops and no autonomous runs proceed until reset. |
| Budget caps | `perRunUsd`, `perDayUsd`, `perAgentUsd` | USD caps enforced on agent runs. |

### 16.2 Autonomy

| Setting | Effect |
|---------|--------|
| Night shift | Scheduled autonomous agent runs overnight (beats/day leash, cooldown). Toggle starts/stops the nightshift driver. |
| Scheduled execution | Cron-based scheduled workflow execution. Toggle starts/stops the cron driver. |
| Autonomous mode | Unattended operation flag (consults consent mode). |

### 16.3 Backup / Restore

- **Backup** (`POST /api/settings/backup`): copies `settings.json`, nightshift state, cron jobs, and standing grants into `WORKSPACES/backups/backup-<timestamp>/`. Records `lastBackupAt` and `backupCount`.
- **Restore** (`POST /api/settings/restore`): restores settings from the latest backup, reapplies them to live drivers, records `lastRestoreAt`.

Note: backup covers settings + autonomy state, not the full agent roster or memory (those live in their own `WORKSPACES/` JSON files — copy `WORKSPACES/` manually for a complete snapshot).

---

## 17. Providers Reference

| Provider | Credential needed | Base URL | Typical model IDs |
|----------|-------------------|----------|-------------------|
| OpenRouter | API key | (default) | `anthropic/claude-3.5-sonnet`, `openai/gpt-4o`, … |
| Anthropic | API key | (default) | `claude-3-5-sonnet-20241022`, … |
| OpenAI-compatible | API key | Custom endpoint | `gpt-4o`, … |
| Gemini | API key | (default) | `gemini-1.5-pro`, … |
| Ollama | (usually none) | `http://localhost:11434` | `llama3`, … |
| Codex | API key | (default) | `codex-…` |
| Claude CLI | (local binary) | — | `claude-3-5-sonnet`, … |

Add providers in the Provider Management panel (§7). Test each with the health check before relying on it in a run.

---

## 18. Credentials & Features Not Yet Active

### 18.1 External credentials required (not connected)

These business integrations are planned (T017–T019) but **not built** and blocked on credentials (B003, B004):

| Feature | Status | What's needed |
|---------|--------|---------------|
| Etsy connector (listing CRUD, order sync) | Pending credentials | Etsy developer account + OAuth 2.1 keys |
| Printify connector (product creation, publishing, shipping) | Pending credentials | Printify developer account + API key |
| Email channel (send/receive, classification) | Pending credentials | SMTP/IMAP credentials or email provider API; provider selection open (B004) |
| Revenue ledger, profit/expense tracking | Pending build | Depends on Etsy/Printify/email being live |

Do not configure agent skills like `etsy-connector`, `printify-connector`, or `email-classification` expecting live business action — they exist on paper in agent skill lists but have no live connector behind them.

### 18.2 Real AI calls require provider keys

All seven providers are implemented, but none are pre-configured with keys. Until you add at least one provider config and pass its health check, agent runs cannot call a model (the fallback chain has no credentials to try). Factory workflows will fail at the first stage without a working provider.

### 18.3 Integrations not yet connected (T048–T053 pending)

Frontend↔sidecar SSE is implemented, but end-to-end live connections — real provider calls, real tool execution (web, browser, FS, code, MCP), persistence across restart, station↔runtime event verification, agent communications, and the 15 acceptance tests — are pending (Phase 10). The UI panels render live runtime state where data exists, but some stores may be empty until runs occur.

### 18.4 Not yet built

| Item | Ref | Notes |
|------|-----|-------|
| Visual workflow builder (canvas node editor) | T026 | Not implemented |
| E-commerce factory (8 stages) | T022 | Depends on Etsy/Printify |
| Freelance factory (8 stages) | T023 | Depends on email |
| Revenue ledger / P&L | T028, T029 | Not implemented |
| Financial Ledger UI | T045 | Not implemented |
| Analytics UI | T046 | Not implemented |
| Integrations UI (MCP, channels, connectors) | T042 | Partially — providers UI exists; channels/connectors UI not built |
| Unattended/standing grant routines | T020 | Grant API exists; routine automation not built |
| Email channel | T019 | Pending credentials |
| 15 acceptance tests (T054–T068) | Phase 10 | Not yet run |

---

## 19. Troubleshooting

| Problem | Likely cause | Fix |
|---------|-------------|-----|
| Frontend won't load / blank canvas | Sidecar not running | `cd sidecar && npm start`; check `http://localhost:8787/api/health` |
| SSE dot stays red / "SSE disconnected" | Port blocked or sidecar down | Verify port 8787 is free; restart sidecar; check console for SSE errors |
| Agent run fails immediately | No provider configured / unhealthy provider | Add a provider in Provider Management and run health check |
| Run fails with consent denied | Consent mode `interactive`, no standing grant | Approve the pending card in Approvals Queue, or add a standing grant via Grants |
| E-STOP active, nothing autonomous runs | E-STOP toggled on in Settings | Turn E-STOP off in System Settings |
| Night shift not running | Night shift disabled in Settings | Enable `autonomy.nightShift.enabled`; verify E-STOP is off |
| Deleted agent still referenced by factory | Factory stage hardcodes agent ID | Re-create the agent with the same ID, or edit the factory |
| Backup/restore only touched settings | By design | Backup covers settings + autonomy state only; copy `WORKSPACES/` manually for full snapshots |
| Changes lost on restart | Department grants are in-memory only | Department capability grants are not persisted (known limitation); re-grant after restart |

If something isn't behaving and isn't listed here, check the sidecar console output — every bus event and API error is logged there.

---

## 20. Conventions

- All money amounts are USD.
- Timestamps are epoch milliseconds.
- Agent IDs are ULID-style (`agent-owner`, `agent-ultrod`, …); provider IDs are `prov_<n>`; conversation IDs are `conv_<n>`.
- Persisted state lives in `WORKSPACES/`: `agent.roster.json`, `providers.json`, `settings.json`, `factories.json`, `deliverables.library.json`, `conversations.json`, `transcripts/`, `backups/`. Atomic writes use fsync-before-rename with `.bak` recovery.

---

*Owner's manual for NEBULA STATION. Document what is built; mark what is not. If the screen and this manual disagree, trust the screen (live runtime state) and file a doc correction.*