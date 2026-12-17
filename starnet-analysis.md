# StarNet Repository Comprehensive Analysis

**Repository**: https://github.com/androoAGI/starnet (branch: `feat/harness-backend`)  
**License**: MIT (code only — brand identity excluded)  
**Date Analyzed**: 2026-12-17  
**Analyst**: Crush AI Research Agent  

---

## Executive Summary

StarNet is a **local-first desktop harness** for running real AI agent teams in a pixel-art space station visualization. It is **not a simulation** — every agent run executes real model calls, real tools, and real costs. The architecture is a **Node.js sidecar** (agent runtime) + **Vanilla JS frontend** (station world) + **Tauri/Rust desktop shell**, communicating over localhost HTTP/SSE.

**Key Philosophy**: "The interface must never assert state the harness cannot prove." The visual station is a *projection of live runtime state* — rooms = capability scopes, hallways = authorized handoff lanes, placed objects = real capability grants.

---

## 1. Repository Architecture

### Overall Structure
```
starnet/
├── sidecar/          (~23k lines, 82 files) — Node agent runtime
├── frontend/         (~50k lines, 133 files) — Vanilla JS station world
├── shared/           (5 files) — Frozen cross-boundary contracts
├── src-tauri/        — Rust/Tauri desktop shell
├── test/             (409 files) — Unit, contract, integration, release gates
├── qa/               — QA receipts, journeys, findings ledger
├── docs/             — Living documentation (map at docs/README.md)
├── dev/              — Seed launcher + fixtures
├── loops/            — Long-form directives for autonomous QA crew
├── scripts/          — Gates, golden screenshots, release tooling
├── skills-catalog/   — Bundled skill recipes
├── maps-catalog/     — Station map templates
└── art/              — Art working sets (not shipped)
```

### Entry Points
- **Development**: `npm start` → `node sidecar/index.js` (serves frontend on :8787)
- **Desktop Dev**: `npm run desktop:dev` (Tauri + embedded Node)
- **Desktop Build**: `npm run desktop:build` (NSIS/dmg installers)
- **CLI**: `node bin/starnet.js` (terminal dashboard)

### Tech Stack
- **Runtime**: Node.js 18+ (22 in CI), zero external deps for sidecar core
- **Desktop**: Tauri 2, Rust, embedded Node binary
- **Frontend**: Vanilla JS modules (no build step), Canvas 2D + WebGL (CRT warp)
- **Providers**: OpenRouter, Anthropic, OpenAI-compatible, Gemini, Codex (ChatGPT OAuth), Ollama, Claude CLI
- **Persistence**: Atomic fsync-before-rename JSON stores (per-agent workspaces)
- **Testing**: Custom test runner (`scripts/run-fast-tests.mjs`), 364 merge-gate steps

### Process Model
```
┌─────────────────────────────────────────────────────────┐
│                    NODE PROCESS                          │
│  HTTP :8787  +  SSE (U.bus events as NDJSON)            │
│  ├─ Static frontend/                                     │
│  ├─ POST /api/run  →  runAgentLoop()                    │
│  ├─ Provider adapters (streaming)                       │
│  ├─ Tool registry + capability gate + consent           │
│  ├─ Persistence (transcripts, memory, ledgers, runs)    │
│  └─ Cron driver + Night Shift + Channel adapters        │
└─────────────────────────────────────────────────────────┘
```

---

## 2. Agent Runtime

### Agent Creation & Configuration
Agents are **roster entries** persisted in `agent.roster.json` (sealed, fsync-durable). Each agent has:
- `id`, `name`, `model`, `provider`, `role` (specialty), `persona`, `skin`
- `approvalMode`: `'ask'` | `'full'` (Full Access = live bypass predicate)
- `executionProfile`: `'station-gear'` | `'trusted-project'` | `'this-computer'` | `'safe-cell'` | `'remote-ssh'`
- `skills[]`, `reasoningEffort`, `track` (voice profile)

### Execution Model
```
runAgentLoop({ messages, provider, emit, tools, limits, signal, clock, cost, dispatch, capCtx, agentId, runId, model, trigger })
```
- **Single messages-array while-loop** (Claude Code shape)
- **Stateless between runs** — only `messages` mutates
- **Tool calls accumulate by index** → JSON.parse once after stream
- **STOP iff zero tool calls** (defends vs misreported finish_reason)
- **Every tool call gets exactly one tool_result** (assertPaired)

### Lifecycle Events (U.bus)
- `agent.run.start` → `agent.reasoning` → `agent.token*` → `agent.tool_call` → `agent.tool_result` → `agent.run.end`
- `cost.estimate` → `agent.cost` (reconciled)
- `agent.compact` (context compaction)
- `provider.fallback`, `provider.retry`, `agent.waiting` (liveness heartbeats)
- `iteration.refunded` (no-op turn refunds)

### Concurrency
- **Multiple agents run concurrently** — each gets own workspace, transcript, memory, bounded permissions
- **Per-agent workspace lease** (`workspace-lease.js`): first mutating tool acquires lease (45s wait), chat-only runs never block
- **Concurrency gate** (`concurrency.js`): global + per-agent caps

---

## 3. Agent Classes/Personas

### Specialty Catalog (`shared/specialties.js`) — Single Source of Truth
**22 Built-in Classes** (curated roster) + **Architects** (deep-cut pool for scout matching)

| Class | Emoji | Purpose | Kit (Station Gear) | Skills | Model Tier |
|-------|-------|---------|-------------------|--------|------------|
| **Strategist** | ✦ | Direction, bets, next moves | dish, cabinet, notebook | decision-1-3-1, plan, web-research | reasoning |
| **Chief of Staff** | ❂ | Generalist right hand | notebook, cabinet | plan | balanced |
| **Opportunity Finder** | ✷ | Monetizable openings | dish, cabinet, notebook | opportunity-scan, web-research | reasoning |
| **Researcher** | ◎ | Sourced answers | dish, notebook, cabinet | web-research, source-triangulation, arxiv-research | balanced |
| **Analyst** | ▦ | Data → answers | cabinet, workbench, notebook | pdf-document-extraction, systematic-debugging | reasoning |
| **Marketer** | ❢ | Positioning, channels, campaigns | dish, cabinet, notebook | marketing-plan, announcement-kit, humanizer | balanced |
| **Engineer** | ⚙ | Code, architecture, debugging | workbench, cabinet, notebook | systematic-debugging, refactor, test-writer | reasoning |
| **Publisher** | ☐ | Content → platforms | dish, studio, cabinet, notebook | publishing-checklist, humanizer | balanced |
| **Writer** | ✎ | Long-form, voice-matched | notebook, cabinet | humanizer, translation-pass | balanced |
| **Lead Generator** | ⤴ | Qualified prospects | dish, cabinet, notebook | lead-scouting, humanizer | balanced |
| **Finance** | $ | Books, runway, unit economics | cabinet, workbench, notebook | pdf-document-extraction | reasoning |
| **Monitor** | ◉ | Watches, alerts, reports | dish, cabinet, notebook | digest-composer, web-research | balanced |
| **Pilot** | ⬢ | Drives real browser | dish, workbench | browser-automation | balanced |
| **Foreman** | ⚒ | Splits work across crew | orchestrator, cabinet | team-dispatch | reasoning |
| **Nightwatch** | ☾ | Unattended shift | dish, cabinet, notebook | night-shift | balanced |
| **Paralegal** | ⚖ | Contracts, compliance | cabinet, notebook | pdf-document-extraction | reasoning |
| **Negotiator** | ⇌ | Deals, terms, disputes | dish, cabinet, notebook | humanizer | reasoning |
| **Job Hunter** | ➤ | Applications, interviews | dish, cabinet, notebook | hiring-screen, web-research | reasoning |
| **Ghostwriter** | ✑ | Voice-matched content | notebook, cabinet | humanizer, translation-pass | balanced |
| **Chief** | ♛ | Commander's delegate | orchestrator, cabinet, notebook | team-dispatch, plan | reasoning |
| **Envoy** | ➳ | Cross-team coordination | orchestrator, dish, cabinet | session-peek, task-manage | balanced |
| **Tutor** | ◈ | Teaching, onboarding | notebook, cabinet | sop-writing, plan | balanced |

**Loadout Fields**: `kit[]` (CAP_REGISTRY objectTypes), `skills[]` (bundled recipes), `reasoningEffort`, `persona`, `accent` color

**Archetypes** (not on default roster, summonable): `closer`, `steward`, `optimizer`, etc. — seeded by scout when interests match.

### Persona System
Personas (`frontend/app/personas.js`): `professional`, `direct`, `friendly`, `calm`, `unhinged` — inject manner modifiers into system prompt.

---

## 4. Model/Provider Abstraction

### Provider Factory (`sidecar/providers/factory.js`)
```js
selectProvider({ provider, key, baseUrl, token, reasoningEffort, fetch, clock, ... }) → LLMProvider
```

### Supported Providers
| Provider | Adapter | Auth | Notes |
|----------|---------|------|-------|
| **OpenRouter** | `openrouter.js` | API Key (BYOK) | Primary cloud route, model catalog, cache control |
| **Anthropic** | `anthropic.js` | API Key | Native tool calling, reasoning blocks |
| **OpenAI-compatible** | `openai-compatible.js` | API Key / OAuth Device Code | Grok, Kimi, custom endpoints |
| **Gemini** | `gemini.js` | API Key / OAuth (Code Assist) | Google sign-in → Code Assist backend |
| **Codex** | `codex.js` | ChatGPT OAuth + token store | Local CLI subprocess |
| **Claude CLI** | `claude-cli.js` | `claude` CLI sign-in | Local subprocess, compact tools mode |
| **Ollama** | `openai-compatible.js` (native wire) | Local | Native `/api/chat` + sized context window |

### Cross-Cutting Concerns (Attached Once at Boot)
- **Rate Limits**: `providers/ratelimits.js` wraps injected `fetch` for all adapters
- **Subscription Usage**: `sub-usage.js` reads quota headers per sign-in
- **Model Catalog Cache**: `catalog-cache.js` shared across adapters (keyed by provider+baseURL+credential fingerprint)
- **Request Scrub**: `prompt-scrub.js` removes station-held secrets from outbound requests
- **Usage Receipts**: `usage-receipts.js` — one record per model call (fresh input, cache read/write, output, reasoning)
- **Claude CLI Switches**: `compactTools()`, `effortMode()` — host-injected, re-read per call

### Model Selection
- **Tier indirection**: `reasoning` | `balanced` | `fast` → resolves to concrete model at summon via user's configured model
- **Fallback Chain**: `fallbackchain.js` — pure resolve(env, saved) + validate patch
- **Voice Chat Model**: `voice-chat-route.js` — pure planner for spoken turns

---

## 5. Tool Execution

### Tool Registry (`sidecar/tools/registry.js`)
```js
makeRegistry() → { register, get, list, wireFormat, dispatch }
```

### Dispatch Pipeline (Security Boundary — Enforcement BEFORE Model Runs Tool)
1. **Parse Error** → unknown tool → capability gate (`ctx.canUse`) → schema validate
2. **Consent Gate** (`tool.requiresConsent && ctx.consent`)
3. **Pre-tool Hook** → durable dispatch callback (`ctx.beforeToolExecute`)
4. **Per-tool Timeout** (+ run-abort grace race)
5. **Run Once** → result shaping + output clamp + parking + stored-text scrub

### Output Management
- **Window-Scaled Budgets**: 15% of context window per result (floor 8k chars), 30% per turn (floor 16k)
- **Head+Tail Clamp** (not head-only): preserves stack traces, test summaries at end
- **Parking**: Full output written to agent workspace first, note points to file
- **Stored-Text Scrub**: Station store reads (loop.list, team.subagents, etc.) scrubbed at dispatch seam

### Tool Catalog (14 Built-in Families)
| Family | Tools | Capability | Network |
|--------|-------|------------|---------|
| **Web** | web_search, web_fetch, web_request | dish:web | ✓ |
| **Browser** | navigate, snapshot, get_text, wait, click, type, eval, inspect, console, network, pdf, download, upload, authenticate, handoff | dish:web | ✓ |
| **Computer** | screenshot, click, type, key, move, drag, scroll, wait | compute | ✗ |
| **Desktop** | window_list, window_focus, window_bounds, input, observe | physical-input | ✗ |
| **FS** | read, list, search, write, append, edit, patch | cabinet | ✗ |
| **Notebook** | write, read, feedback, recall_conversation | memory | ✗ |
| **Recall** | recall_conversation | memory | ✗ |
| **Skills** | skill.write, skill.manage, skill.list, skill.view | memory | ✗ |
| **Image** | image_generate, image_analyze | studio | ✓ |
| **Voice** | voice_generate | studio | ✓ |
| **Connectors** | connectors.list, keys.save | dish:web | ✗ |
| **Code** | code.run | compute:code | ✗ |
| **Todo** | todo | compute:taskplan | ✗ |
| **Deliverable** | deliverable_note | compute:deliverable | ✗ |

### Deferred Tools
- **Deferred = Advertising Decision Only** — tool stays in `tools[]`, gate/consent see it, only wire format omits it
- **tool.search** reveals deferred tools for rest of run
- Browser family (29 tools, ~10KB schemas) deferred by default

---

## 6. Permissions & Capability Grants

### Capability Registry (`sidecar/capability/registry.js`) — **Room Objects = Capability Grants**
```js
CAP_REGISTRY = {
  computer:  [compute(GATE), quest.update, deliverable_note, tool.search, code.run, station.inspect, manual.read, station.show, routine.notepad, todo, apps.*],
  notebook:  [notebook.write, notebook.read, notebook.feedback, recall_conversation, skill.*, widget.*],
  cabinet:   [fs.read, fs.list, fs.search, fs.write, fs.append, fs.edit, fs.patch],
  dish:      [web_search, web_fetch, web_request, connectors.list, keys.save, browser.*],
  workbench: [shell.exec, shell.bg.write, shell.bg.read, terminal.*, verify.run],
  orchestrator: [team.dispatch, team.spawn, team.summon, team.subagents, team.steer, routine.*, session.*, task.*, station.*, loop.*],
  builder:   [station.map, station.plan, station.build],  // slice lent to ONE worker
  stationreader: [routine.list, session.list, station.status, task.list, loop.list],  // for scheduled routines
  studio:    [image_generate, image_analyze, voice_generate, resolve_*],
  jukebox:   [spotify_search, spotify_now_playing, spotify_playlists, spotify_play/pause/next/prev/queue]
}
```

### Grant Structure
```js
{ capId, tool, scope: 'read'|'write'|'execute', requiresConsent, network, paramConstraints?, deferred? }
```

### Resolution (`sidecar/capability/resolve.js`)
- **Pure function**: `resolveTools(agentId, station, capRegistry, opts)` — called fresh every turn
- **Station layout → tool allowlist**: Room's placed objects determine grants
- **Toolset Kill-Switch**: `opts.disabledCaps` (user-switched OFF in TOOLSETS console) drops grants before gate
- **Compute Gate**: `hasCompute` = computer in room (precondition for model turn)

### Consent Broker (`sidecar/permissions.js`) — Four-Tier Ladder
1. **Hardline** — unconditional deny floor (`.env`, `.git`, protected paths)
2. **Bypass** — Full Access (live predicate, revocable instantly)
3. **Cache** — session/permanent grants for dangerKey (capability:scope)
4. **Resolve** — read-only/non-network auto-allows; mutation → asks human (interactive) or denies (autonomous)

**Danger Key**: `tool.consentKey || tool.capability || tool.name` + `:` + `scope`

**Unattended Grants** (per-routine, recorded by Commander):
- `workshop` — jail-scoped writes (cabinet:write, memory:write)
- `terminalGrant` — shell.exec/verify.run
- `connectorGrant` — MCP tools
- `studioGrant` — image_generate

### Standing Grant Manager (`sidecar/permgrants.js`)
- **Curated Catalog**: Only `cabinet:write` grantable unprompted (local-only, no execute/network)
- **Provenance**: `grantedAt` timestamp per grant
- **Fail-Closed**: Persist before commit; revoke always allowed

---

## 7. Individual Agent Workspaces

### Workspace Lease (`sidecar/workspace-lease.js`)
- **Per-agent directory**: `WORKSPACES/<agentId>/` (jailed, realpath-scoped)
- **Lease acquired on first mutating tool call** (45s wait, FIFO queue)
- **Chat/reasoning-only runs never acquire** — "quick question while long task runs" never blocked
- **Released in finally block** — hands to next waiter

### Workspace Structure
```
WORKSPACES/
├── <agentId>.workshop.json          # Away workshop state
├── <agentId>.notebook.json          # Memory records
├── <agentId>.skill.json             # Owned skills
├── <agentId>.transcript-history-v2/ # Conversation logs
├── <agentId>/                       # FS jail root (cabinet tools)
│   ├── .checkpoints/                # Shadow-git snapshots
│   └── ...agent files...
├── agent.roster.json                # Sealed roster (all agents)
├── deliverables.library.json        # Lifecycle index
├── cron.jobs.json                   # Scheduled routines
├── nightshift.state.json            # Night Shift driver state
└── .secrets/                        # Spotify OAuth, connector tokens (NOT in jail)
```

### Workspace Safety (`sidecar/workspace-safety.js`)
- **Classification**: `station-gear` | `trusted-project` | `this-computer` | `safe-cell` | `remote-ssh`
- **Full Access** moves `trusted-project` → `this-computer` (desk confirmation required)
- **Hardline paths** (`.env`, `.git`, `.ssh`) never writable regardless of posture

---

## 8. Memory & Transcript Persistence

### Memory Core (`sidecar/memcore.js`) — Cortex M-mem.6
- **Per-agent notebook store** (`notebook.json`) — sandboxed, no consent gate
- **Record Schema (§5.2)**: `id`, `kind`, `title`, `body`, `scope` (global/project/stream), `sourceRunId`, `origin`, `createdAt`, `useCount`, `trust`, `pinned`, `confirmation`, `statedBy`, `distrust`, `history[]`, `restoredFrom`
- **Trust Math**: `nextTrust(prev, delta)` — `clamp01(t + d * 0.15)`, decay half-life 30 days
- **Near-Dupe Detection**: Jaccard token overlap (parity with reference harness)
- **Provenance**: `originOf(run)` → `commander` | `api` | `channel:<name>` | `nightshift` | `schedule`

### Transcript Store (`sidecar/transcriptstore.js`) — Per-Workstream
- **Append-only, per-stream** (`transcript-history-v2/`) — survives sidecar restart
- **Turn Identity**: `turnId` (screen-capture turn tagged `'capture'`), `directiveRowId`
- **Row Kinds**: `user`, `assistant`, `tool`, `system`, `capture`, `dispatch` (pending/final/interrupted)
- **Content Redaction**: Injected `redact` on write (secrets never laundered to disk)
- **Read Views**: `display`, `model-replay`, `proof`, `owner-evidence`, `recall`, `complete`
- **Cursor Reads**: `pageAfter(streamId, afterRowId, limit)` — pagination for UI
- **Row-by-ID Reads**: `rowsByIds(streamId, rowIds[])` — exact rows for merges

### Cross-Run Replay (`sidecar/cross-run-replay.js`)
- Earlier runs' results ride as head + handle in a window
- `reconstruct(streamId, { sourceRunId })` — full run dialogue for replay

---

## 9. Multi-Agent Concurrency

### Architecture
- **Hero Agent** — full state machine (walking, awakening, novelty, glances)
- **Crew Agents** — static bodies at Bay props, receive work, light up
- **Orchestrator (Lead)** — holds `orchestrator` object → `team.dispatch`, `team.spawn`, `team.summon`
- **Workers** — summoned via `team.summon` (station.command → frontend summonAgent → POST /api/summon/ack)

### Concurrency Control
| Mechanism | Scope | Purpose |
|-----------|-------|---------|
| **Concurrency Gate** | Global + per-agent | Max parallel runs |
| **Workspace Lease** | Per-agent | FS jail + checkpoint mutex |
| **Run Table** | Global | Registry of every live run + stop signals |
| **Cron Concurrency** | Per-job + global | `at-capacity` deferral, `deferred` count in `cron.tick` |
| **Channel Hub** | Per-chat | One run per chat (supersede) |

### Delegation Flow
```
Lead (orchestrator) → team.dispatch({ task, agentId?, session?, builder? })
  → sidecar validates capability + consent
  → worker agent created (if summon) or existing worker used
  → worker runs own loop with attenuated tools (capGate.attenuate)
  → crew.tool_step events forwarded to lead's stream
  → result delivered back to lead
```

**Depth Cap**: 1 (worker cannot summon) — enforced by orchestrator object only on lead

---

## 10. Agent Communication & Delegation

### Inter-Agent Messaging
- **crew.tool_step** — worker tool calls forwarded to lead's stream (own name, not lead's)
- **session.peek** — lead reads another session's recent turns (anti-guessing)
- **team.steer** / **team.interrupt** / **team.resume** — lead controls worker
- **team.subagents** — lists worker runs with handoff context + results

### Handoff Delivery (`sidecar/handoff-delivery.js`)
- **Files copied** into receiving agent's workspace (not moved)
- **Artifact ledger** (`artifacts.js`) tracks what each run produced
- **team.dispatch** `builder:true` lends `builder` object slice for station edits

### Task Handoff
- **Work Items** (`workitem.placed` → `workitem.delivered`) ride conveyor belts
- **Conveyor System**: Source → Belt → Bay/Sink (real work items, not simulation)
- **Supersede**: Newer message for same chat aborts prior work item

---

## 11. Visual Station Rendering

### World Engine (`frontend/app/world.js`)
- **Canvas 2D + WebGL CRT Warp** (barrel distortion, scanlines, phosphor bloom, vignette)
- **Procedural Bake** (`stationbake.js`) — multi-room station from WorldModel
- **Pathfinding**: BFS through doors, agent walks to desk on task, wanders when idle
- **Camera**: Pan/zoom, follow-lock (session/cine), render pacing (60fps visible, 144fps motion, 30fps still)
- **Frame Budget**: 70% main thread share, strained detail drop (pose dissolve, local lights)

### Visual Fidelity
- **CRT Shader**: Scanlines (0.38), pitch, fade, glow, curve (0.09), vig (0.30), over (1.20), dust, aberration, grain, bloom
- **GPU/CPU Fallback**: Probe compares means (16×16 downscale chain), defects on divergence
- **Reduced Motion**: OS `prefers-reduced-motion` honored

### Entities Rendered
- **Tiles** (floor, walls, doors), **Props** (workstations, cabinets, dishes, computers, studio, jukebox, orchestrator, builder)
- **Agent Bodies** (hero + crew) — pixel-art sprites, 8-direction, pose dissolve
- **Conveyors** (belts, splitters, mergers, filters) — live box transport sim
- **Routing Nags** — in-world callouts mirroring compiler errors
- **OUTBOX** — stacked crates under cursor hover

---

## 12. Room & Workstation Relationships

### Station Model (`frontend/app/worldmodel.js`)
- **Rooms**: `{ id, name, x, y, w, h, objects[], doors[] }`
- **Objects**: `{ instanceId, objectType, x, y, rotation, binding? }`
- **Capabilities derived from objects**: `room.capabilities = objects.flatMap(o => CAP_REGISTRY[o.objectType])`

### Department Mapping (Implicit via Objects)
| Room Type | Key Objects | Grants |
|-----------|-------------|--------|
| **Bridge** | computer, orchestrator | compute, team.dispatch, station.* |
| **Research Bay** | dish, cabinet, notebook | web, fs, memory |
| **Engineering Bay** | workbench, cabinet, notebook | shell, terminal, fs, code |
| **Studio** | studio, cabinet, notebook | image, voice, resolve |
| **Mess Hall** | jukebox, dish | spotify, web |
| **Crew Quarters** | computer, notebook | compute, memory, todo |
| **Workshop** | cabinet, notebook | fs, memory (away builds) |

### Spatial Organization
- **Hallways = Authorized Handoff Lanes** — conveyor belts connect rooms
- **Placed Object = Real Capability Grant** — reclaiming object revokes tool access next turn
- **Desk Assignment** — `ensureWorkstation(agentId)` places/seats agent, blocks pathing
- **Build Mode** — live re-bake, agent re-homes if floor reclaimed

---

## 13. Workflow Recipes

### Recipe System (`sidecar/skills/library/*.md` + `sidecar/tools/builtin/skills.js`)
- **Bundled Recipes**: `decision-1-3-1`, `plan`, `web-research`, `opportunity-scan`, `marketing-plan`, `humanizer`, `pitch-deck`, `sop-writing`, `translation-pass`, `digest-composer`, `hiring-screen`, `lead-scouting`, `source-triangulation`, `arxiv-research`, `pdf-document-extraction`, `systematic-debugging`, `refactor`, `test-writer`, `publishing-checklist`, `announcement-kit`
- **Skill Tools**: `skill.write`, `skill.manage`, `skill.list`, `skill.view` (per-agent, notebook-scoped)
- **Class Skills**: Each specialty declares `skills[]` slugs (requires ⊆ kit)

### Workflow Execution
- **Recipes** = parameterized markdown procedures → `skill.run` tool
- **Quests** (`sidecar/quest-store.js`) — standing objectives with milestones
- **Goals** (`sidecar/goal-store.js`) — arc-based long-term objectives
- **Workstreams** (`frontend/app/workstreams.js`) — per-session run state

### Triggers
- **Direct** — Commander directive (chat/voice)
- **Schedule** — Cron job (`cron.fire` → `agent.run.start` trigger: `schedule`)
- **Event** — Channel inbound, webhook
- **Loop** — `loopjob` standing iteration
- **Night Shift** — Autonomous beat (`trigger: nightshift`)

---

## 14. Skills

### Skill System (`sidecar/skillstore.js`, `sidecar/skills-io.js`, `sidecar/tools/builtin/skills.js`)
- **Per-Agent Owned Library** — singleton `skillstore` per agent
- **Storage**: `skills.jsonl` (read whole, compacted, never rotated)
- **Bundled Library** (`skills-catalog/`) — curated recipes with `requires` (capabilities) + `steps[]`
- **Custom Skills** — Commander/agent authored, saved via `skill.write`

### Skill Evaluation (`sidecar/skill-evaluation-runner.js`, `sidecar/skill-evaluation-accounting.js`)
- **Runner** executes skill steps with accounting
- **Cost Tracking** — per-skill spend recorded
- **Skill Tools** available only when agent's `kit` satisfies `requires`

---

## 15. Scheduled Execution

### Cron System (`sidecar/cron.js`, `sidecar/cron-driver.js`, `sidecar/cron-store.js`)
- **Pure Cron Math** — deterministic, `now` injected, no ambient clock
- **Schedule Kinds**: `interval` (minutes), `once` (runAt ms), `cron` (5-field subset: *, lists, ranges, steps)
- **Timezone Support** — IANA `tz` on cron schedules, DST-correct (spring-forward fires once post-transition, fall-back fires once at first occurrence)
- **Advance-Before-Run** — `nextRunAt` persisted BEFORE launch (crash-safe)
- **One-Shot Fire-Claim** — `fireClaim` stamped at fire, persists before launch; `maxRunMs` lease (default 8min)
- **NS-0 Lease Heartbeat** — `heartbeatAt` renewed on run progress; fresh heartbeat suppresses re-fire regardless of claim age
- **Misfire Policy**: `fire_once` (cron + slow intervals) | `skip` (fast intervals)
- **Clock Rewind Guard** — recurring job with future `lastRunAt` re-anchors from real `now`

### Cron Driver (`sidecar/cron-driver.js`)
- **Tick Interval**: 30s (configurable)
- **Concurrency Cap** — `at-capacity` deferral, emitted in `cron.tick.deferred`
- **Channel Auto-Notify** — routine results delivered via connected channels

---

## 16. Night Shift / Autonomy

### Night Shift Planner (`sidecar/nightshift.js`) — Pure, Server-Side
- **State**: `{ v, day, beatsUsedToday, lastBeatAt, haltedAt }` — persists across restarts
- **Day Rollover** — local calendar day (not UTC), `beatsUsedToday` resets at midnight
- **Gates** (evaluated in order):
  1. `posture` — initiative ≥ `leash` (dial permits unattended)
  2. `away` — Commander away ≥ 30min (no user activity)
  3. `halt` — E-STOP not engaged
  4. `leash` — `beatsUsedToday < leashPerDay` (server-enforced)
  5. `cooldown` — ≥ 45min since last beat
  6. `concurrency` — agent's desk free
- **Decision** → `{ fire, binding, beatsLeft, away, nextEligibleAt }`
- **Record Beat** → increments `beatsUsedToday`, stamps `lastBeatAt`

### Night Shift Driver (`sidecar/nightshift-driver.js`)
- **Real setInterval** + `Date.now` (ambient half only in index.js)
- **Workshop Shift** — builds queued deliverable in agent's jail
- **Autopilot** (`sidecar/autopilot.js`) — reason-only flow for autonomous beats

### Autonomy Ledger (`sidecar/autonomy-ledger.js`)
- **Durable append-only** record of every autonomy decision
- **E-STOP** — durable halt survives restart (`haltedAt > 0`)

---

## 17. Task Briefs & Approval Workflows

### Task Brief (`sidecar/taskbrief-*.js`)
- **Settles Ambiguity** — one concrete question with options instead of silent wrong guess
- **Emitted Event**: `taskbrief.settled` — `{ objective, deliverable, audience, success, assumptions[] }`
- **Correction Fold-Back** — `/api/run/steer` with `brief_proceed` tool
- **Over Any Channel** — Telegram, Discord, Slack, etc.

### Approval Workflow
1. **Tool requires consent** → `permission.prompt` event (promptId, agentId, tool, scope, argsSummary)
2. **Human answers** → `permission.response` (`once` | `session` | `always` | `deny` | `full`)
3. **Consent Broker** records grant (session/permanent) → re-runs tool
4. **Full Access** — agent posture change, persisted before prompt completes

### Station Power Escalations (`station.power` tool)
- **Full Power** — host-wide authority (overrides hardline)
- **FULL agents** — per-agent Full Access
- **Trusted Folders** — path allowlist
- **Hook Code** — shell hooks execution
- **All gated by freshConsent** — never pre-blessed by standing grants

---

## 18. OUTBOX & Deliverable Management

### Workshop Store (`sidecar/workshop-store.js`)
- **Away Workshop** — agent builds reviewable deliverable in own jail while Commander away
- **State**: `grant` (Commander consent), `backlog[]` (queued items), `denylist[]` (discarded IDs), `deniedTitles[]` (discarded titles), `lastShift`, `superseded[]`
- **Dedup Doctrine** — never re-create work that exists (by ID, normalized title, or discarded title)
- **Max Build Attempts**: 2 → then parks (never silently retried)

### Deliverable Store (`sidecar/deliverable-store.js`)
- **Lifecycle Index** — metadata only, never artifact bytes
- **Statuses**: `kept` | `implemented` | `discarded` | `failed`
- **Operations**: `record`, `previewCleanup`, `applyCleanup` (with undo token), `undoCleanup`, `clear` (library hide, undoable), `unclear`, `forget`
- **Journal** — append-only JSONL (`deliverables.library.jsonl`) with compaction

### OUTBOX Visualization
- **Crate cards** — stacked deliverables in station render
- **Hover** — "N TO REVIEW" tag
- **Deliverable Note** — `deliverable_note` tool (agent names finished work, prose only)

---

## 19. MCP Integration

### MCP Manager (`sidecar/mcp/manager.js`)
- **Connector Lifecycle**: `configure` → `refresh` → `status` → `remove`
- **Transports**: HTTP (streamable) + stdio (Safe Cell)
- **Auto-Reconnect** — bounded backoff (base 1s, max 60s, max 8 attempts, jitter)
- **Tool Projection** — `toolDefsFor(id)` → registry tool defs (cached)
- **Per-Agent Projection** — `toolDefsForObjects(room.objects)` — de-duplicated by wire name
- **Resources/Prompts** — listed from connect-time cache, read live
- **OAuth 2.1** — generic client (`mcp/oauth.js`), curated one-click catalog
- **Schema Cache** — per-connector fingerprint, persisted

### MCP Tools in Registry
- **Capability**: `mcp:<connectorId>` (prefixed, not fixed name)
- **Network + Consent-Gated** (except read-only hints)
- **Unattended Connector Grant** — per-routine approval for autonomous MCP calls

---

## 20. Messaging Integrations

### Channel Registry (`sidecar/channels/registry.js`)
| Channel | Transport | Auth | Max Msg | Status |
|---------|-----------|------|---------|--------|
| **Telegram** | Long polling | Bot token | 4096 | ✓ Shipped |
| **Discord** | Gateway (WS) | Bot token | 2000 | ✓ Shipped |
| **Slack** | Socket Mode | xoxb + xapp | 4000 | ✓ Shipped |
| **Matrix** | Sync API | Homeserver + token | 4096 | ✓ Shipped |
| **Signal** | signal-cli REST | Endpoint + account | 4096 | ✓ Shipped |

### Channel Hub (`sidecar/channels/hub.js`)
- **Single `runOnce` per inbound** — generic path for all channels
- **Owner Pairing** — `/allow` admits groups, `isOwner` gates control commands
- **Delivery Ledger** — tracks in-flight, undeliverable, offline notices
- **Membership Changes** — blocked/kicked → chat marked dead, backlog given up
- **Outbound Path Scrub** — `host-path-scrub.js` guards whole text before chunking

### Inbound/Outbound Events
- `channel.inbound` — admitted message mapped to agent
- `channel.delivery` — reply delivered (chunks, ok, agentId)
- `channel.connect` — transport health (up/down/error)

---

## 21. Spend Tracking & Budgets

### Cost Engine (`sidecar/cost.js`)
- **Real USD Reconciliation** — provider-reported usage → USD via prices
- **Generation Receipt** — `tokensIn`, `tokensOut`, `reasoningTokens`, `cachedTokens`, `model`

### Spend Ledger (`sidecar/spend.js`, `sidecar/ledger.js`, `sidecar/credits.js`)
- **Per-Run Spend Pool** — shared by run + all workers it starts
- **Budget Caps** — `run` | `agent` | `day` | `global` (resolve + validate patch)
- **Budget Threshold Events** — `budget.threshold` (scope, usd, cap)
- **Managed Credits** — `credits.low` (balance, threshold, purchaseUrl, exhausted)
- **Mint Ledger** — deduplication for credit purchases

### Cost Events
- `cost.estimate` — pre-run estimate
- `agent.cost` — reconciled (only `reconciled: true` emitted)
- `budget.threshold` — cap approached
- `credits.low` — managed credits running out

---

## 22. CLI

### `bin/starnet.js` — Terminal Dashboard
- **Live Dashboard** — crew left (spinner on working), chosen agent conversation, approval cards (y/n/v)
- **Reads Same State** as app — never shows work station cannot prove
- **Background Mode** — starts station in background, tray icon, no window
- **Commands**:
  - `starnet` — live dashboard
  - `starnet ls` — every agent + open asks
  - `starnet approve` / `starnet deny`
  - `starnet watch` — live event stream
  - `starnet flow` — workflows
  - `starnet -p "<task>"` — one run, answer on stdout

### Platform Paths
- **Windows**: `%LOCALAPPDATA%\StarNet\bin\starnet.cmd` (on user PATH)
- **macOS**: `/Applications/StarNet.app/Contents/Resources/bin/starnet` (linked to `~/.local/bin`)

---

## 23. Desktop Architecture

### Tauri 2 Shell (`src-tauri/`)
- **Embedded Node Binary** — sidecar compiles into exe
- **Platform Keyring** — secrets in OS keychain, never in frontend
- **Updater** → GitHub Releases `androoAGI/starnet-releases` `latest.json`
- **Workspace Data Root**: `%APPDATA%\Roaming\ai.skynet.harness\workspaces` (Windows), `~/Library/Application Support/ai.skynet.harness/workspaces` (macOS)

### Frontend/B_backend Split
| Boundary | Responsibility |
|----------|----------------|
| **Frontend** | Station world render, UI, U.bus listeners, NO secrets |
| **Sidecar** | Agent runtime, providers, tools, persistence, budgets, consent |
| **Shared** | Frozen event contracts (`events.js`), schema validator, specialty catalog |
| **Tauri** | Window management, OS integration, updater, keychain |

### Security Boundary
- **Secrets held by sidecar/OS keychain** — never in frontend
- **Frontend consumes real sidecar events** over localhost HTTP/NDJSON + SSE
- **No build step** — `index.html` loads ~80 `app/*.js` modules in dependency order

---

## 24. Security Boundaries

### Sandboxing & Isolation
- **Per-Agent FS Jail** — `resolveInside(agentId, realpath)` proves path stays in `WORKSPACES/<agentId>/`
- **Shadow-Git Checkpoints** — before mutating turns, `checkpoint.created`/`restored` events
- **Workspace Lease** — mutex on workspace directory + checkpoint repo
- **Hardline Paths** — `.env`, `.git`, `.ssh` never writable (consent broker hardline floor)
- **Connector Secrets** — stored in `.secrets/` (outside jail), encrypted via `connector-vault.js`
- **Credential Store** — OS keychain (desktop) or env (dev), adopted at spawn

### Secrets Management
- **Connector Vault** — native envelope key, consumed before any subsystem snapshots env
- **Credential Store Layers** — desktop shell keys become keychain layer, removal reaches all readers
- **Request Scrub** — station-held secrets removed from outbound requests at provider boundary
- **Result Scrub** — station store reads scrubbed at dispatch seam (workspace/connector tools opt out)

### Consent & Approval
- **Four-Tier Ladder** — hardline → bypass → cache → resolve
- **Unattended Grants** — per-routine, recorded by Commander, narrow scope
- **E-STOP** — `halt.js` — kills all runs, durable halt survives restart
- **Taint Tracking** — `taint.js` — untrusted content propagated, relayed across runs

---

## 25. Testing & Release Procedures

### Test Gates
| Gate | Command | Purpose |
|------|---------|---------|
| **Merge Gate** | `npm run test:fast` | 364 steps from `test/fast.list` (required) |
| **HTTP/E2E** | `npm run test:http` | Live sidecar HTTP suite |
| **Full** | `npm test` | fast + http |
| **Security** | `npm run security:secrets` | Gitleaks full-history scan |
| **QA Guardian** | `npm run qa:guardian` | Pinned-worktree trunk gate: test:fast → shoot → golden → audit |
| **QA Ready** | `npm run qa:ready` | Candidate-bound release readiness |

### Release Train (`.github/workflows/release-train.yml`)
- **Tiers**: T0 (clean install) → T1 (signing) → T2 (state safety) → T3 (release smoke) → T4 (update delivery) → T5 (public distribution)
- **Requirements**: Windows Authenticode + timestamp, macOS Developer ID + notarization, valid updater signatures
- **Linux** — internal build artifacts only, not public release target
- **Procedures**: `docs/RELEASE_RUNBOOK.md`

### QA Infrastructure
- **Autonomous QA Crew** — guardian, janitor, truth auditor, beginner run, overseer, adversarial reviewer
- **Golden Screenshots** — `scripts/shoot.mjs`, `scripts/golden.mjs`, `scripts/audit.mjs`
- **Findings Ledger** — `scripts/qa/ledger.mjs`
- **Customer Journeys** — `qa:customer-journeys`
- **Soak Tests** — 20min (dev), 720min (release), scale (50 routines, 8 parallel)

---

## Implemented vs. Video-Demo Gaps

| Feature | In Repo | In Videos | Gap |
|---------|---------|-----------|-----|
| **Multi-agent station** | ✓ Full (hero + crew, delegation, summon) | ✓ Shown | — |
| **Visual station** | ✓ Canvas + CRT, live projection | ✓ Shown | — |
| **Real model calls** | ✓ All providers, streaming | ✓ Shown | — |
| **Real tools** | ✓ 14 families, MCP, browser | ✓ Shown | — |
| **Permissions/consent** | ✓ Four-tier, grants, hardline | ✓ Shown | — |
| **Night Shift** | ✓ Pure planner + driver, leash, E-STOP | ✓ Described | — |
| **Workshop/Away builds** | ✓ Full (grant, backlog, denylist, supersede) | ✓ Described | — |
| **OUTBOX/Deliverables** | ✓ Lifecycle index, cleanup, undo | ✓ Shown | — |
| **Messaging channels** | ✓ 5 platforms, hub, owner pairing | ✓ Described | — |
| **MCP Integration** | ✓ Manager, OAuth, stdio/HTTP, auto-reconnect | ✓ Described | — |
| **Cron/Recipes** | ✓ Pure cron math, misfire policy, recipes | ✓ Described | — |
| **Spend/Budgets** | ✓ Real USD, per-run pool, caps, credits | ✓ Described | — |
| **CLI** | ✓ Full terminal dashboard | ✓ Shown | — |
| **Desktop builds** | ✓ Tauri 2, signed, notarized | ✓ Shown | — |
| **Import OpenClaw/Hermes** | ✓ Persona, memory, model import | — | Only in README |
| **Revenue tracking** | ✗ | ✓ Claimed | **Gap** — "Revenue from connected businesses" not implemented |
| **Business integrations** | Partial (Etsy/Printify in FORGE spec) | ✓ Claimed | **Gap** — Only skill recipes, no live API connectors |

---

## Code Quality & Patterns

### Strengths
1. **Pure Functions with Injected Dependencies** — deterministic, headless-testable (loop, permissions, cron, nightshift, memcore)
2. **Frozen Contracts** — `shared/events.js`, `shared/schema.js`, `shared/specialties.js` additive-only
3. **Atomic Persistence** — fsync-before-rename, `.bak` last-known-good, sealed envelopes
4. **Capability = Station Layout** — room objects → grants, no config drift
5. **Observability First** — every transition emits validated U.bus event
6. **Fail-Closed** — consent, grants, persist, revoke all default-deny
7. **Comprehensive Test Gates** — merge gate, QA guardian, release train tiers

### Patterns Used
- **UMD Modules** — browser global + Node `module.exports`
- **Symbol-Keyed Private State** — `PERSISTED` on messages, `_epoch` on connectors
- **AsyncLocalStorage** — `askedBy` for delegation attribution
- **Head+Tail Clamping** — output budgets, never head-only
- **Deferred Advertising** — capability granted, wire format omits
- **Advance-Before-Run** — cron, one-shot fire-claim
- **Zombie Reclaim** — cron fire-claim, workshop buildingRunId, heartbeat liveness

---

## MIT License Compliance

**Code**: MIT License — ✅ Can reuse, modify, redistribute commercially
**Brand Identity**: **NOT licensed** — StarNet name, logo, station artwork, sprites owned by Andrew Sims
**Requirement**: Forks/derivatives must use **own name, logo, artwork** — cannot present as StarNet or endorsed

**Third-Party Components** (see `NOTICE.md`): Remain under original licenses

---

## Gaps vs. Master Instructions Requirements

| Master Requirement | StarNet Status | Gap |
|-------------------|----------------|-----|
| **OWNER (human)** | ✓ Commander role | — |
| **ULTROD (COA)** | ✓ Chief/Foreman/Orchestrator classes | Need explicit "Chief Operating Agent" persona |
| **NOVA (Research)** | ✓ Researcher class | Need explicit "NOVA" identity |
| **FORGE (Product Factory)** | ✓ Engineer + Publisher + Studio | Need Etsy/Printify live connectors |
| **PIXEL (Creative Director)** | ✓ Writer + Studio | Need brand design workflow |
| **Command Center Dashboard** | Partial (topbar, widgets, stationui) | Need unified metrics view (costs, revenue, agent perf) |
| **Revenue from integrations** | ✗ | **Major Gap** — Must implement verified integrations |
| **Profit/expenses** | ✗ | **Major Gap** — Only spend tracking, no revenue |
| **Individual agent performance** | Partial (growth ratings, XP) | Need business KPI mapping |
| **Business performance** | ✗ | **Major Gap** |
| **Live station overview** | ✓ World render | — |
| **Drill-down inspection** | ✓ Dossier, chat, transcript, memory | — |
| **Task Briefs** | ✓ Full implementation | — |
| **Approval workflows** | ✓ Four-tier consent | — |
| **Scheduled execution** | ✓ Cron + Night Shift | — |
| **Autonomous operation** | ✓ Night Shift + leash + E-STOP | — |
| **MCP Integration** | ✓ Full | — |
| **Messaging (Telegram/Discord/Slack/Email)** | ✓ 5 platforms (no Email) | **Gap** — Email not implemented |
| **Spend tracking** | ✓ Real USD + budgets | — |
| **CLI** | ✓ Full terminal dashboard | — |
| **Desktop (Tauri)** | ✓ Tauri 2 | — |
| **Security boundaries** | ✓ Jail, hardline, keychain, E-STOP | — |
| **Testing/CI/CD** | ✓ Comprehensive gates | — |

### Critical Gaps for Master Instructions
1. **Revenue/Business Integrations** — No live Etsy/Printify/Commerce connectors (only skill recipes)
2. **Email Channel** — Not in channel registry
3. **Explicit Agent Identities** — ULTROD, NOVA, FORGE, PIXEL need to be instantiated as named agents with specified roles
4. **Command Center Metrics** — Revenue, profit, business performance not tracked
5. **Financial Records** — Only spend ledger, no revenue ledger

---

## Reference-to-Requirement Mapping

| Master Instruction Section | StarNet Implementation | Files |
|---------------------------|----------------------|-------|
| 3. Reference Research | This analysis | — |
| 4. Command Center | Partial (topbar, stationui, widgets) | `frontend/app/topbar.js`, `stationui.js`, `widgets.js` |
| 5. Agent Organization | Specialties + roster | `shared/specialties.js`, `sidecar/index.js` (roster) |
| 6. Agent Runtime | `runAgentLoop` | `sidecar/loop.js`, `sidecar/index.js` |
| 7. Model/Provider | Provider factory | `sidecar/providers/factory.js` |
| 8. Tool Execution | Registry + dispatch | `sidecar/tools/registry.js` |
| 9. Permissions | Consent broker + grants | `sidecar/permissions.js`, `permgrants.js` |
| 10. Workspaces | Lease + jail | `sidecar/workspace-lease.js`, `workspace-safety.js` |
| 11. Memory/Transcript | Memcore + transcriptstore | `sidecar/memcore.js`, `transcriptstore.js` |
| 12. Multi-Agent Concurrency | Concurrency gate + crew | `sidecar/concurrency.js`, `frontend/app/world.js` |
| 13. Communication/Delegation | team.dispatch + session | `sidecar/index.js` (orchestrator tools) |
| 14. Visual Station | World + bake | `frontend/app/world.js`, `worldmodel.js`, `stationbake.js` |
| 15. Room/Workstation | WorldModel + CAP_REGISTRY | `sidecar/capability/registry.js` |
| 16. Workflow Recipes | Skills + quests + cron | `sidecar/skills/`, `cron.js` |
| 17. Skills | Skillstore + library | `sidecar/skillstore.js`, `skills-io.js` |
| 18. Scheduled Execution | Cron driver + nightshift | `sidecar/cron-driver.js`, `nightshift.js` |
| 19. Night Shift | Nightshift planner | `sidecar/nightshift.js` |
| 20. Task Briefs | Taskbrief system | `sidecar/taskbrief-*.js` |
| 21. OUTBOX | Workshop + deliverable store | `sidecar/workshop-store.js`, `deliverable-store.js` |
| 22. MCP | Manager + OAuth | `sidecar/mcp/manager.js` |
| 23. Messaging | Channel registry + hub | `sidecar/channels/registry.js` |
| 24. Spend/Budgets | Cost + ledger + credits | `sidecar/cost.js`, `ledger.js`, `credits.js` |
| 25. CLI | bin/starnet.js | `sidecar/bin/starnet.js` |
| 26. Desktop | src-tauri/ | `src-tauri/` |
| 27. Security | Jail + hardline + keychain | `sidecar/fs.js`, `permissions.js`, `halt.js` |
| 28. Testing | test/ + qa/ + scripts/ | `test/`, `qa/`, `scripts/` |

---

## Conclusion

StarNet is a **remarkably complete, production-grade autonomous agent harness** with:
- **Real execution** (not simulation) at every layer
- **Rigorous security** (jails, hardline, consent, E-STOP)
- **Provable state** (every UI claim backed by harness event)
- **Comprehensive testing** (merge gate, QA crew, release train)
- **Local-first architecture** (secrets in keychain, data on disk)

**Primary gaps for Master Instructions**: Revenue tracking, live commerce connectors (Etsy/Printify), Email channel, explicit ULTROD/NOVA/FORGE/PIXEL agent instantiation, and Command Center business metrics dashboard.

The codebase is **MIT-licensed (code only)** and **architecturally sound** for extension. The frozen contracts (`shared/`) and pure function design make it safe to build upon while maintaining compatibility with the reference implementation's guarantees.

---

*Analysis complete. This document may be saved as `starnet-analysis.md` for reference during implementation.*
