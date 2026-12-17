# Autonomous AI Space Station & Business Operating System
## Complete Architecture & Implementation Roadmap

**Project Codename**: **NEBULA STATION** (working title — final branding TBD)
**Base Reference**: androoAGI/StarNet (MIT-licensed code, brand identity excluded)
**Master Specification**: `master-instructions.md`
**Date**: 2026-12-17

---

## 1. StarNet Reference Architecture Analysis (Summary)

### Core Architecture
- **Runtime**: Node.js 18+ sidecar (agent orchestration, providers, tools, persistence, budgets)
- **Frontend**: Vanilla JS modules (no build step), Canvas 2D + WebGL CRT warp
- **Desktop Shell**: Tauri 2 (Rust), embedded Node binary, OS keychain for secrets
- **Communication**: Localhost HTTP (API) + SSE (U.bus events as NDJSON)
- **Process Model**: Single Node process on :8787 serving static frontend + API

### Key Design Principles (Adopted)
1. **Interface never asserts state the harness cannot prove** — station is live projection of runtime
2. **Capability = Station Layout** — room objects → real tool grants, no config drift
3. **Pure Functions + Injected Dependencies** — deterministic, headless-testable
4. **Atomic Persistence** — fsync-before-rename, `.bak` last-known-good
5. **Fail-Closed by Default** — consent, grants, persist, revoke all default-deny
6. **Observability First** — every transition emits validated U.bus event

### Licensing
- **Code**: MIT — can reuse, modify, redistribute commercially
- **Brand**: NOT licensed — must use original name, logo, artwork
- **Third-Party**: Per `NOTICE.md`, remain under original licenses

---

## 2. Complete Reference Feature Inventory

### ✅ Fully Implemented in StarNet
| Feature Area | Implementation | Key Files |
|--------------|----------------|-----------|
| **Agent Runtime** | `runAgentLoop` — single messages-array while-loop, streaming, tool call accumulation | `sidecar/loop.js`, `sidecar/index.js` |
| **Agent Classes** | 22 specialties + archetypes, persona system, loadout (kit/skills/model tier) | `shared/specialties.js`, `frontend/app/personas.js` |
| **Model Providers** | 7 providers (OpenRouter, Anthropic, OpenAI-compatible, Gemini, Codex, Claude CLI, Ollama) + fallback chain | `sidecar/providers/factory.js` + adapters |
| **Tool Execution** | 14 built-in families + MCP, deferred advertising, output budgets, parking | `sidecar/tools/registry.js`, `sidecar/tools/builtin/` |
| **Permissions** | 4-tier consent (hardline→bypass→cache→resolve), standing grants, unattended grants | `sidecar/permissions.js`, `sidecar/permgrants.js` |
| **Workspaces** | Per-agent FS jail, lease mutex (45s), shadow-git checkpoints, safety postures | `sidecar/workspace-lease.js`, `workspace-safety.js` |
| **Memory/Transcript** | Cortex memcore (trust math, provenance), per-stream append-only transcripts | `sidecar/memcore.js`, `transcriptstore.js` |
| **Multi-Agent** | Hero + crew, orchestrator tools (`team.dispatch/summon/steer`), depth cap 1 | `sidecar/concurrency.js`, `sidecar/index.js` |
| **Communication** | `crew.tool_step` forwarding, `session.peek`, handoff delivery with artifact ledger | `sidecar/handoff-delivery.js` |
| **Visual Station** | Canvas 2D + WebGL CRT, procedural bake, BFS pathfinding, conveyor belts | `frontend/app/world.js`, `worldmodel.js`, `stationbake.js` |
| **Rooms/Workstations** | WorldModel rooms→objects→CAP_REGISTRY grants, hallways=handoff lanes | `sidecar/capability/registry.js`, `frontend/app/worldmodel.js` |
| **Workflows** | Skills (bundled recipes), quests, goals, cron, loops, night shift | `sidecar/skills/`, `cron.js`, `nightshift.js` |
| **Scheduled Execution** | Pure cron math (IANA tz, DST-correct), advance-before-run, misfire policy | `sidecar/cron.js`, `cron-driver.js` |
| **Night Shift/Autonomy** | Pure planner + driver, leash (beats/day), cooldown, E-STOP durable halt | `sidecar/nightshift.js`, `autonomy-ledger.js` |
| **Task Briefs** | Ambiguity resolution via concrete questions, fold-back via `brief_proceed` | `sidecar/taskbrief-*.js` |
| **OUTBOX/Deliverables** | Workshop (away builds), lifecycle index (kept/implemented/discarded/failed) | `sidecar/workshop-store.js`, `deliverable-store.js` |
| **MCP Integration** | Manager (HTTP+stdio), OAuth 2.1, auto-reconnect, per-agent tool projection | `sidecar/mcp/manager.js`, `mcp/oauth.js` |
| **Messaging** | 5 channels (Telegram, Discord, Slack, Matrix, Signal), hub, owner pairing | `sidecar/channels/registry.js`, `hub.js` |
| **Spend/Budgets** | Real USD reconciliation, per-run pool, caps (run/agent/day/global), credits | `sidecar/cost.js`, `ledger.js`, `credits.js` |
| **CLI** | Full terminal dashboard, live events, approval cards, background mode | `sidecar/bin/starnet.js` |
| **Desktop** | Tauri 2, signed/notarized, embedded Node, updater, OS keychain | `src-tauri/` |
| **Security** | Per-agent jail, hardline paths, connector vault, request/result scrub, taint tracking | `sidecar/fs.js`, `halt.js`, `taint.js` |
| **Testing/CI** | 364-step merge gate, QA guardian, release train (T0-T5), golden screenshots | `scripts/`, `qa/`, `test/`, `.github/workflows/` |

### ❌ Gaps vs. Master Instructions
| Gap | Severity | Required Work |
|-----|----------|---------------|
| **Revenue tracking & business integrations** | Critical | Live Etsy/Printify API connectors, revenue ledger, profit/expense tracking |
| **Email channel** | High | Add to channel registry (SMTP/IMAP or provider API) |
| **Explicit agent personas** | High | Instantiate ULTROD, NOVA, FORGE, PIXEL as named agents with specified roles |
| **Command Center business metrics** | High | Unified dashboard: revenue, profit, agent KPIs, business performance |
| **Financial records (revenue)** | Critical | Revenue ledger separate from spend ledger |

---

## 3. Reference-to-Product Feature Parity Matrix

| Master Requirement | StarNet Status | NEBULA STATION Action |
|--------------------|----------------|----------------------|
| **4. Command Center** | Partial (topbar, widgets) | Build unified metrics dashboard with revenue, profit, agent/business KPIs |
| **5. Agent Organization** | Specialties + roster | Define ULTROD/NOVA/FORGE/PIXEL + extensible specialist framework |
| **6. Virtual Space Station** | ✓ Complete | Adopt + rebrand with original artwork |
| **7. Agent Engine** | ✓ Complete | Adopt + extend with business-specific agents |
| **8. Model Provider System** | ✓ Complete | Adopt + add provider health UI |
| **9. Tool & Capability System** | ✓ Complete | Adopt + add business connectors (Etsy, Printify, etc.) |
| **10. Autonomous Operation** | ✓ Night Shift | Adopt + add business-specific autonomy policies |
| **11. Agent Memory** | ✓ Cortex + transcripts | Adopt + add department/org/project memory scopes |
| **12. Business Factories** | ✗ Gap | Build E-Commerce, Freelance, Content, Software factory workflows |
| **13. Workflows & Recipes** | ✓ Skills + quests | Adopt + build visual workflow builder |
| **14. Communication System** | 5 channels (no Email) | Add Email channel + owner remote interaction |
| **15. Deliverables & OUTBOX** | ✓ Complete | Adopt + business-specific deliverable types |
| **16. User Interface** | Station + widgets | Build full desktop app: station, command center, agent mgmt, factories, etc. |
| **17. Security & Trust** | ✓ Complete | Adopt + add RBAC for multi-user (future) |
| **18. Technical Architecture** | ✓ Tauri + Node | Adopt stack (validated) |
| **21. Acceptance Criteria** | Partial | Implement all 15 tests |

---

## 4. Proposed Product Architecture

### High-Level Module Diagram
```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         NEBULA STATION DESKTOP APP                           │
│  ┌─────────────────────────────────────────────────────────────────────────┐ │
│  │                         TAURI 2 SHELL (Rust)                              │ │
│  │  • Window mgmt • OS integration • Updater • Keychain • Embedded Node    │ │
│  └─────────────────────────────────────────────────────────────────────────┘ │
│                                    │                                        │
│  ┌─────────────────────────────────────────────────────────────────────────┐ │
│  │                    NODE SIDECAR (Embedded)                               │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌─────────────────┐  │ │
│  │  │ Agent       │ │ Model       │ │ Tool        │ │ Permission      │  │ │
│  │  │ Orchestration│ │ Gateway     │ │ Registry    │ │ Engine          │  │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘ └─────────────────┘  │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌─────────────────┐  │ │
│  │  │ Task        │ │ Workflow    │ │ Memory      │ │ Persistence     │  │ │
│  │  │ Orchestration│ │ Engine      │ │ Subsystem   │ │ (JSON + fsync)  │  │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘ └─────────────────┘  │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌─────────────────┐  │ │
│  │  │ MCP         │ │ Channel     │ │ Cron/       │ │ Business        │  │ │
│  │  │ Manager     │ │ Hub         │ │ Night Shift │ │ Factories       │  │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘ └─────────────────┘  │ │
│  │  ┌─────────────┐ ┌─────────────┐                                        │ │
│  │  │ Spend/      │ │ Security    │                                        │ │
│  │  │ Revenue     │ │ Boundaries  │                                        │ │
│  │  └─────────────┘ └─────────────┘                                        │ │
│  └─────────────────────────────────────────────────────────────────────────┘ │
│                                    │                                        │
│         HTTP :PORT + SSE (U.bus NDJSON events)                              │
│                                    │                                        │
│  ┌─────────────────────────────────────────────────────────────────────────┐ │
│  │                      VANILLA JS FRONTEND (Canvas)                        │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌─────────────────┐  │ │
│  │  │ Space       │ │ Command     │ │ Agent       │ │ Department/     │  │ │
│  │  │ Station     │ │ Center      │ │ Management  │ │ Factory Views   │  │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘ └─────────────────┘  │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌─────────────────┐  │ │
│  │  │ Workflow    │ │ Memory      │ │ Deliverables│ │ Settings/       │  │ │
│  │  │ Builder     │ │ Explorer    │ │ / OUTBOX    │ │ Integrations    │  │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘ └─────────────────┘  │ │
│  └─────────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Bounded Contexts (Domain-Driven Design)
1. **Agent Runtime Context** — Agent lifecycle, execution, workspaces, permissions
2. **Model Gateway Context** — Provider abstraction, selection, cost tracking
3. **Tool & Capability Context** — Registry, dispatch, consent, MCP projection
4. **Task Orchestration Context** — Workflows, recipes, cron, night shift, delegation
5. **Memory Context** — Cortex (long-term), transcripts (short-term), provenance
6. **Business Factory Context** — E-Commerce, Freelance, Content, Software factories
7. **Financial Context** — Spend ledger, revenue ledger, budgets, credits
8. **Communication Context** — Channels (Telegram, Discord, Slack, Email, Matrix, Signal)
9. **Station Visualization Context** — World model, rendering, CRT, pathfinding
10. **Security Context** — Jails, hardline, keychain, E-STOP, taint tracking

### Cross-Cutting Concerns
- **Event Bus (U.bus)** — Single source of truth for all state transitions
- **Persistence Layer** — Atomic JSON stores, fsync-before-rename, `.bak` recovery
- **Configuration** — Sealed roster, provider credentials (keychain), station maps
- **Observability** — Structured events, cost reconciliation, audit logs

---

## 5. Technology Stack Recommendation

| Layer | Technology | Rationale |
|-------|------------|-----------|
| **Desktop Shell** | Tauri 2 (Rust) | Native performance, small bundle, OS keychain, code-signing |
| **Runtime** | Node.js 22 LTS | StarNet proven, zero-deps sidecar, streaming support |
| **Frontend** | Vanilla JS Modules + Canvas 2D/WebGL | No build step, 60fps station, CRT shader, direct DOM control |
| **Persistence** | Atomic JSON (fsync-before-rename) | Simple, portable, crash-safe, no external DB needed initially |
| **Vector Search** | Pluggable (sqlite-vec or local embedding) | Deferred to Phase 6 — not needed for MVP |
| **Providers** | OpenRouter, Anthropic, OpenAI-compatible, Gemini, Ollama, Codex, Claude CLI | StarNet adapters adopted |
| **MCP** | stdio + HTTP transports | StarNet manager adopted |
| **Channels** | Telegram (long-poll), Discord (WS), Slack (Socket), Matrix (Sync), Signal (signal-cli), Email (SMTP/IMAP) | StarNet + Email addition |
| **Testing** | Custom runner + Vitest (unit) | StarNet gates + modern unit framework |
| **CI/CD** | GitHub Actions (T0-T5 release train) | StarNet pipeline adopted |
| **Secrets** | OS Keychain (Tauri) + `.env` (dev) | StarNet pattern adopted |

### Version Constraints
- Node.js: `>=22.0.0` (LTS)
- Tauri: `^2.0.0`
- Rust: `1.80+` (stable)

---

## 6. Database & Domain Model

### Persistence Strategy
**Phase 1-5**: Atomic JSON files (StarNet pattern) — `WORKSPACES/` per-agent + global
**Phase 6+**: Optional SQLite migration for query-heavy views (analytics, cross-agent search)

### Core Domain Entities

```typescript
// Agent Identity & Configuration
interface Agent {
  id: string;                    // ULID
  name: string;                  // "ULTROD", "NOVA", "FORGE", "PIXEL", ...
  specialty: SpecialtyId;        // strategist, researcher, engineer, writer, ...
  persona: PersonaId;            // professional, direct, friendly, calm, unhinged
  skin: string;                  // pixel-art sprite identifier
  model: ModelConfig;            // provider, modelId, tier, reasoningEffort
  approvalMode: 'ask' | 'full';  // consent posture
  executionProfile: ProfileId;   // station-gear | trusted-project | this-computer | safe-cell | remote-ssh
  skills: string[];              // skill slugs
  departmentId: string;          // command, research, factory, creative, comms, finance, dev
  workspaceId: string;           // WORKSPACES/<agentId>/
  budget: BudgetConfig;          // run/agent/day/global caps
  createdAt: number;             // unix ms
  updatedAt: number;
}

// Model Configuration
interface ModelConfig {
  provider: ProviderId;          // openrouter, anthropic, openai-compatible, gemini, codex, claude-cli, ollama
  modelId: string;               // concrete model (e.g., "anthropic/claude-3.5-sonnet")
  tier: 'reasoning' | 'balanced' | 'fast';
  reasoningEffort?: 'low' | 'medium' | 'high';
  temperature?: number;
  maxTokens?: number;
  fallbackChain?: ModelConfig[]; // ordered fallbacks
}

// Specialty Catalog (from StarNet shared/specialties.js)
type SpecialtyId = 
  | 'strategist' | 'chief-of-staff' | 'opportunity-finder' | 'researcher'
  | 'analyst' | 'marketer' | 'engineer' | 'publisher'
  | 'writer' | 'lead-generator' | 'finance' | 'monitor'
  | 'pilot' | 'foreman' | 'nightwatch' | 'paralegal'
  | 'negotiator' | 'job-hunter' | 'ghostwriter' | 'chief'
  | 'envoy' | 'tutor';

// Department Structure
interface Department {
  id: string;                    // command, research, factory, creative, comms, finance, dev
  name: string;
  roomId: string;                // station world room
  capabilities: CapabilityId[];  // derived from room objects
  agents: string[];              // agent IDs
  budget: BudgetConfig;
  factoryId?: string;            // if department runs a business factory
}

// Business Factory
interface BusinessFactory {
  id: string;                    // ecommerce, freelance, content, software
  name: string;
  objective: string;
  departments: string[];         // department IDs
  agents: string[];              // agent IDs
  workflows: WorkflowId[];
  integrations: IntegrationConfig[]; // Etsy, Printify, etc.
  financialRecords: FinancialRecord[];
  metrics: FactoryMetrics;
  createdAt: number;
}

// Financial Records (NEW — not in StarNet)
interface FinancialRecord {
  id: string;
  factoryId: string;
  type: 'expense' | 'revenue' | 'investment' | 'payout';
  amountUsd: number;
  currency: 'USD';
  source: 'model' | 'tool' | 'integration' | 'manual';
  sourceRef: string;             // runId, connectorId, transactionId, etc.
  description: string;
  timestamp: number;
  status: 'pending' | 'confirmed' | 'disputed' | 'reversed';
}

// Budget Configuration
interface BudgetConfig {
  runCapUsd?: number;
  agentDailyCapUsd?: number;
  globalDailyCapUsd?: number;
  globalMonthlyCapUsd?: number;
  alertThresholds: number[];     // e.g., [0.5, 0.75, 0.9]
}

// Workspace (per-agent)
interface Workspace {
  agentId: string;
  rootPath: string;              // WORKSPACES/<agentId>/
  lease: LeaseState;
  checkpointRepo: string;        // .checkpoints/ (shadow git)
  notebook: NotebookRecord[];
  skillLibrary: SkillRecord[];
  transcriptStreams: TranscriptStream[];
  deliverables: DeliverableRecord[];
}

// Capability Grant (Room Object → Tool Allowlist)
interface CapabilityGrant {
  objectType: string;            // computer, notebook, cabinet, dish, workbench, orchestrator, builder, studio, jukebox
  tools: ToolGrant[];
}

// Tool Grant
interface ToolGrant {
  tool: string;                  // e.g., "web_search", "fs.write", "team.dispatch"
  scope: 'read' | 'write' | 'execute';
  requiresConsent: boolean;
  network: boolean;
  paramConstraints?: Record<string, any>;
  deferred?: boolean;
}
```

### Event Contracts (U.bus — Frozen, Additive Only)
```typescript
// Core agent lifecycle
agent.run.start | agent.reasoning | agent.token.delta | agent.token.usage
agent.tool_call | agent.tool_result | agent.run.end | agent.compact
agent.waiting | agent.cost | cost.estimate | budget.threshold | credits.low

// Multi-agent
crew.tool_step | team.dispatch | team.spawn | team.summon | team.steer | team.interrupt

// Station
station.map | station.plan | station.build | station.inspect | station.show

// Workflows
workflow.start | workflow.step | workflow.end | workflow.approval_required

// Financial
spend.record | revenue.record | budget.exceeded

// Security
permission.prompt | permission.response | halt.engaged | halt.released
```

---

## 7. Agent Hierarchy

### Core Agents (Explicit Instantiation Required)
| Agent ID | Name | Role | Specialty | Department | Key Capabilities |
|----------|------|------|-----------|------------|------------------|
| `agent-owner` | **OWNER** | Human Commander | — | Command | Full Access, budget control, approval authority |
| `agent-ultrod` | **ULTROD** | Chief Operating Agent | `chief` / `strategist` | Command | Orchestrator tools, team.dispatch, planning, delegation, budget oversight |
| `agent-nova` | **NOVA** | Research Agent | `researcher` | Research | Web research, source triangulation, arxiv, market analysis, opportunity scan |
| `agent-forge` | **FORGE** | Product Factory Agent | `engineer` + `publisher` | Factory | Product research→design→listing→publishing, Etsy/Printify connectors, image generation |
| `agent-pixel` | **PIXEL** | Creative Director | `writer` + `studio` | Creative | Brand design, graphics, product artwork, marketing assets, social media, thumbnails |
| `agent-cipher` | **CIPHER** | Communications Agent | `marketer` / `writer` | Comms | Email management, customer comms, message classification, drafting, channel monitoring |

### Extensible Specialist Framework
```
Agent Creation Flow:
1. Owner defines: name, specialty, persona, model, tools (via station UI or CLI)
2. System validates: specialty exists, kit ⊇ required capabilities, budget assigned
3. Roster entry created (sealed, fsync-durable)
4. Workspace provisioned (FS jail, notebook, transcript streams)
5. Station placement: ensureWorkstation() → desk in department room
6. Agent ready for: manual run, scheduled, night shift, channel inbound
```

### Agent State Machine
```
IDLE → AWAKENING → WALKING → AT_DESK → RUNNING → (TOOL_CALL)* → COMPLETING → DELIVERING → IDLE
                    ↓
              WAITING_FOR_APPROVAL → (approval) → RUNNING
                    ↓
              WAITING_FOR_DELEGATION → (handoff) → RUNNING
                    ↓
              ERROR → (retry/recover) → RUNNING or IDLE
```

---

## 8. Agent Communication Design

### Internal Messaging (Adopted from StarNet)
- **crew.tool_step** — Worker tool calls forwarded to lead's stream (attribution preserved)
- **session.peek** — Lead reads another session's recent turns (anti-guessing)
- **team.steer / team.interrupt / team.resume** — Lead controls worker
- **team.subagents** — Lists worker runs with handoff context + results
- **team.dispatch** — Lead delegates task to worker (attenuated tools via `capGate.attenuate`)

### Delegation Protocol
```
Lead (ULTROD)                    Worker (NOVA/FORGE/PIXEL/CIPHER)
    │                                  │
    ├── team.dispatch({task, agentId?})─►│
    │                                  ├── Validate capability + consent
    │                                  ├── Create/summon worker if needed
    │                                  ├── Attenuate toolset (capGate.attenuate)
    │                                  ├── Run worker loop
    │                                  ├── Forward crew.tool_step events
    │                                  └── Deliver result to lead
    ◄── team.dispatch.result ──────────┤
```

### Depth Cap
- **Max delegation depth: 1** — Workers cannot summon sub-workers (enforced by orchestrator object only on lead)

### External Communication Channels
| Channel | Transport | Auth | Implementation |
|---------|-----------|------|----------------|
| Telegram | Long polling | Bot token | StarNet adopted |
| Discord | Gateway (WS) | Bot token | StarNet adopted |
| Slack | Socket Mode | xoxb + xapp | StarNet adopted |
| Matrix | Sync API | Homeserver + token | StarNet adopted |
| Signal | signal-cli REST | Endpoint + account | StarNet adopted |
| **Email** | **SMTP/IMAP or Provider API** | **OAuth/App Password** | **NEW — Must implement** |

### Owner Remote Interaction
- Owner sends directive via any channel → `channel.inbound` → mapped to agent → `agent.run.start`
- Agent result → `channel.delivery` → chunked reply to owner
- Approval requests → `permission.prompt` → owner responds → `permission.response` → consent recorded

---

## 9. Virtual Station Design

### Visual Identity (Original — Not StarNet)
- **Name**: NEBULA STATION
- **Art Style**: Original pixel-art (16x16 base, 2x/4x render)
- **Color Palette**: Deep space (#0a0a1a), nebula accents (#6b3fa0, #00d4aa, #ff6b35), CRT phosphor (#00ff88)
- **CRT Shader**: Scanlines, barrel distortion, phosphor bloom, vignette, grain, aberration
- **Reduced Motion**: OS `prefers-reduced-motion` honored

### Station Layout (Room → Capability Mapping)
```
┌─────────────────────────────────────────────────────────────┐
│                      NEBULA STATION                          │
│                                                              │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐          │
│  │  COMMAND    │──│  RESEARCH   │──│  FACTORY    │          │
│  │  CENTER     │  │  LABORATORY │  │  BAY        │          │
│  │             │  │             │  │             │          │
│  │ computer    │  │ dish        │  │ workbench   │          │
│  │ orchestrator│  │ cabinet     │  │ cabinet     │          │
│  │ (ULTROD)    │  │ notebook    │  │ notebook    │          │
│  │             │  │ (NOVA)      │  │ (FORGE)     │          │
│  └─────────────┘  └─────────────┘  └─────────────┘          │
│        │                │                │                    │
│        ▼                ▼                ▼                    │
│  ┌─────────────────────────────────────────────────┐        │
│  │              CENTRAL CORRIDOR (Handoff Lane)     │        │
│  │  Conveyor belts: work items, deliverables, tasks │        │
│  └─────────────────────────────────────────────────┘        │
│        │                │                │                    │
│        ▼                ▼                ▼                    │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐          │
│  │  CREATIVE   │  │  COMMS      │  │  FINANCE/   │          │
│  │  STUDIO     │  │  DEPT       │  │  DEV LAB    │          │
│  │             │  │             │  │             │          │
│  │ studio      │  │ dish        │  │ workbench   │          │
│  │ cabinet     │  │ cabinet     │  │ computer    │          │
│  │ notebook    │  │ notebook    │  │ cabinet     │          │
│  │ (PIXEL)     │  │ (CIPHER)    │  │ (Engineers) │          │
│  └─────────────┘  └─────────────┘  └─────────────┘          │
│                                                              │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐          │
│  │  STORAGE/   │  │  MEETING    │  │  CREW       │          │
│  │  OUTBOX     │  │  ROOMS      │  │  QUARTERS   │          │
│  │             │  │             │  │             │          │
│  │ cabinet     │  │ computer    │  │ computer    │          │
│  │ (deliver-   │  │ notebook    │  │ notebook    │          │
│  │  ables)     │  │             │  │             │          │
│  └─────────────┘  └─────────────┘  └─────────────┘          │
└─────────────────────────────────────────────────────────────┘
```

### Agent Movement Semantics (Real Runtime Events Only)
| Runtime Event | Station Animation |
|---------------|-------------------|
| `agent.run.start` | Agent awakens, walks to assigned desk |
| `agent.tool_call` (web) | Agent faces `dish` (web terminal) |
| `agent.tool_call` (fs) | Agent faces `cabinet` (file cabinet) |
| `agent.tool_call` (code/shell) | Agent faces `workbench` / `computer` |
| `agent.tool_call` (image) | Agent faces `studio` (creative station) |
| `team.dispatch` sent | Lead at `orchestrator`, worker walks to desk |
| `crew.tool_step` received | Worker lights up, lead glances at worker |
| `permission.prompt` | Agent raises hand, approval UI appears |
| `agent.run.end` | Agent completes, deliverable crate appears on conveyor |
| `nightshift.beat` | Nightwatch agent patrols, builds in workshop |

### Conveyor System (Real Work Items)
- **Source** → **Belt** → **Bay/Sink** — physical transport of work items
- **Work Item** = `{ id, type, payload, fromAgent, toAgent, status, createdAt }`
- **Supersede**: Newer message for same chat aborts prior work item
- **Visual**: Animated boxes on belts, stacked crates at OUTBOX

---

## 10. Business Automation Design

### Factory Framework (Configurable Workflows)
Each factory = business unit with objective, agents, workflows, integrations, financial records.

#### 1. E-COMMERCE FACTORY (`factory-ecommerce`)
```
Objective: Research → Select → Design → List → Publish → Fulfil → Analyze

Workflow Stages:
1. RESEARCH (NOVA)           → web-research, opportunity-scan, market analysis
2. VALIDATION (ULTROD)       → decision-1-3-1, plan
3. DESIGN (PIXEL)            → image_generate, brand design, product artwork
4. LISTING PREP (FORGE)      → Etsy/Printify listing creation, SEO optimization
5. APPROVAL (OWNER)          → permission.prompt for publish
6. PUBLISH (FORGE)           → Etsy API, Printify API (live connectors)
7. FULFILMENT MONITOR (NOVA) → Order tracking, shipping updates
8. PERFORMANCE ANALYSIS (NOVA) → Sales data, ROI, iteration

Integrations: Etsy API v3, Printify API, Image providers (DALL-E, Midjourney, Stable Diffusion)
Deliverables: Product listings, design assets, performance reports
```

#### 2. FREELANCE FACTORY (`factory-freelance`)
```
Objective: Lead Research → Qualify → Propose → Win → Execute → Deliver → Support

Workflow Stages:
1. LEAD RESEARCH (NOVA)      → lead-scouting, web-research, hiring-screen
2. QUALIFICATION (ULTROD)    → decision-1-3-1, negotiator
3. PROPOSAL (FORGE/PIXEL)    → pitch-deck, humanizer, translation-pass
4. APPROVAL (OWNER)          → permission.prompt for submit
5. SUBMISSION (CIPHER)       → Email/Platform API (Upwork, Fiverr, direct)
6. EXECUTION (Engineers)     → code.run, systematic-debugging, test-writer
7. DELIVERY (ULTROD)         → deliverable_note, client handoff
8. SUPPORT (CIPHER)          → Email management, follow-up

Integrations: Upwork API, Fiverr API, Email (SMTP/IMAP), Calendar
Deliverables: Proposals, project artifacts, delivery packages
```

#### 3. CONTENT FACTORY (`factory-content`)
```
Objective: Research → Strategy → Script → Produce → Review → Publish → Analyze

Workflow Stages:
1. RESEARCH (NOVA)           → web-research, arxiv-research, trend monitoring
2. STRATEGY (ULTROD)         → plan, marketing-plan, announcement-kit
3. SCRIPTING (PIXEL)         → humanizer, sop-writing, ghostwriter
4. PRODUCTION (PIXEL/FORGE)  → image_generate, voice_generate, video (future)
5. REVIEW (ULTROD/OWNER)     → permission.prompt
6. PUBLISH (CIPHER)          → YouTube API, Social APIs, Blog CMS
7. ANALYTICS (NOVA)          → Platform analytics, digest-composer

Integrations: YouTube Data API, Twitter/X API, LinkedIn API, Blog CMS (Ghost, WordPress)
Deliverables: Scripts, videos, posts, analytics reports
```

#### 4. SOFTWARE FACTORY (`factory-software`)
```
Objective: Requirements → Architecture → Tasks → Develop → Test → Review → Deploy

Workflow Stages:
1. REQUIREMENTS (ULTROD)     → plan, decision-1-3-1, sop-writing
2. ARCHITECTURE (Engineer)   → systematic-debugging, refactor, code.run
3. TASK BREAKDOWN (ULTROD)   → team.dispatch, todo, task-manage
4. DEVELOPMENT (Engineers)   → code.run, shell.exec, verify.run, test-writer
5. TESTS (Engineers)         → verify.run, systematic-debugging
6. CODE REVIEW (ULTROD)      → session.peek, team.steer
7. APPROVAL (OWNER)          → permission.prompt for deploy
8. DEPLOY (Engineer)         → shell.exec, CI/CD integration

Integrations: GitHub API, GitLab API, CI/CD (GitHub Actions), Docker, Cloud providers
Deliverables: Source code, test reports, deployment artifacts, documentation
```

### Workflow Engine (Adopted + Extended)
- **Triggers**: Manual, Schedule (cron), Event (channel inbound, webhook), Night Shift
- **Execution**: Sequential, Parallel, Conditional branching, Agent handoffs
- **State**: Persistent (survives restart), resume from checkpoint
- **Visual Builder**: Node-based editor (React Flow or custom Canvas) — Phase 4

---

## 11. Security & Autonomy Model

### Security Boundaries (Adopted from StarNet)
| Layer | Mechanism | Enforcement |
|-------|-----------|-------------|
| **FS Jail** | `resolveInside(agentId, realpath)` | Per-agent workspace, realpath-scoped |
| **Hardline Paths** | `.env`, `.git`, `.ssh` never writable | Consent broker floor |
| **Connector Secrets** | `.secrets/` (outside jail), encrypted | `connector-vault.js` (native envelope key) |
| **Credential Store** | OS Keychain (desktop) / env (dev) | Adopted at spawn, removal reaches all readers |
| **Request Scrub** | Station secrets removed from outbound | Provider boundary |
| **Result Scrub** | Station store reads scrubbed at dispatch | Workspace/connector tools opt out |
| **Taint Tracking** | `taint.js` — untrusted content propagated | Relayed across runs |

### Permission Model (4-Tier Consent Ladder)
```
1. HARDLINE (unconditional deny)     → .env, .git, .ssh, protected paths
2. BYPASS (Full Access)              → Live predicate, revocable instantly
3. CACHE (session/permanent grants)  → dangerKey (capability:scope)
4. RESOLVE (auto-allow/ask)          → Read-only/non-network auto; mutation → ask (interactive) or deny (autonomous)
```

### Autonomy Model
| Mode | Description | Constraints |
|------|-------------|-------------|
| **Manual** | Owner directs every task | No autonomous execution |
| **Supervised** | Agents run, owner approves mutations | Consent required for writes/network |
| **Limited Autonomous** | Night Shift + scheduled routines | Leash (beats/day), cooldown, E-STOP, budget caps |
| **Scheduled Autonomous** | Cron jobs + factory workflows | Per-job caps, concurrency limits, owner notification |

### Safety Controls
- **E-STOP** — Durable halt (`haltedAt > 0` survives restart), kills all runs
- **Budget Caps** — Run/agent/day/global (USD), threshold events, hard stop at cap
- **Max Delegation Depth** — 1 (worker cannot summon)
- **Max Concurrent Runs** — Global + per-agent configurable
- **Workspace Lease** — 45s wait, FIFO, chat-only never blocks
- **Cron Concurrency** — `at-capacity` deferral, misfire policy

---

## 12. Complete Implementation Roadmap

### Phase 1 — Foundation & Repository Setup (Week 1)
- [ ] Create private GitHub repository `nebula-station`
- [ ] Initialize Git, push initial structure
- [ ] Set up GitHub Actions CI (build, test, lint, typecheck)
- [ ] Configure branch protection + required status checks
- [ ] Create `TASKBOARD.md` with all tasks
- [ ] Fork StarNet codebase (MIT) as `vendor/starnet` subtree or submodule

### Phase 2 — Core Runtime Adoption (Weeks 2-3)
- [ ] Port StarNet sidecar (agent runtime, providers, tools, permissions, persistence)
- [ ] Port StarNet frontend (station world, CRT renderer, world model)
- [ ] Port Tauri 2 shell + embedded Node
- [ ] Verify: `npm start` → station loads, `npm run desktop:dev` → desktop app
- [ ] Run StarNet merge gate tests (`npm run test:fast`)

### Phase 3 — NEBULA STATION Branding & Core Agents (Week 4)
- [ ] Replace StarNet branding: name, logo, artwork, sprites (original)
- [ ] Define ULTROD, NOVA, FORGE, PIXEL, CIPHER as explicit roster entries
- [ ] Create department rooms in station map (command, research, factory, creative, comms, finance, dev)
- [ ] Place objects → capability grants per department
- [ ] Verify: Agents appear in station, move to desks on run

### Phase 4 — Model Gateway & Provider UI (Week 5)
- [ ] Adopt provider factory + 7 adapters
- [ ] Build Provider Management UI (add/edit/test providers, model catalog)
- [ ] Add provider health checks + cost tracking UI
- [ ] Implement model selection per-agent + per-task

### Phase 5 — Tool Registry & Business Connectors (Weeks 6-7)
- [ ] Adopt 14 tool families + MCP manager
- [ ] **Build Etsy API connector** (OAuth 2.1, listing CRUD, order sync)
- [ ] **Build Printify API connector** (product creation, publishing, shipping)
- [ ] **Build Email channel** (SMTP/IMAP or provider API, send/receive, classification)
- [ ] Add connector grant system for autonomous use

### Phase 6 — Business Factories & Workflows (Weeks 8-10)
- [ ] Implement Factory domain model + persistence
- [ ] Build E-Commerce Factory workflow (8 stages)
- [ ] Build Freelance Factory workflow (8 stages)
- [ ] Build Content Factory workflow (7 stages)
- [ ] Build Software Factory workflow (8 stages)
- [ ] Visual workflow builder (Canvas-based node editor)

### Phase 7 — Command Center & Financials (Weeks 11-12)
- [ ] Build unified Command Center dashboard
- [ ] Revenue ledger (separate from spend ledger)
- [ ] Profit/expense tracking per factory
- [ ] Agent performance KPIs (tasks completed, cost/task, success rate)
- [ ] Business performance metrics (revenue, ROI, pipeline)

### Phase 8 — Memory, Transcripts & Deliverables (Week 13)
- [ ] Adopt Cortex memcore + transcript store
- [ ] Add department/org/project memory scopes
- [ ] Build Memory Explorer UI
- [ ] Enhance OUTBOX with business deliverable types
- [ ] Deliverable versioning + approval workflow

### Phase 9 — Full UI Application (Weeks 14-15)
- [ ] Agent Management (create, configure, inspect)
- [ ] Agent Profiles (personality, model, tools, budget, memory)
- [ ] Conversations (per-agent, per-task, delegation threads)
- [ ] Task Management (queue, history, drill-down)
- [ ] Department Management (rooms, objects, capabilities)
- [ ] Integrations UI (providers, MCP, channels, connectors)
- [ ] Approvals Queue (pending, history, policies)
- [ ] Notifications Center
- [ ] Financial Ledger (spend + revenue, budgets, alerts)
- [ ] Analytics (agent, factory, system)
- [ ] System Settings (security, autonomy, backup/restore)

### Phase 10 — Integration & E2E Testing (Week 16)
- [ ] Connect frontend ↔ sidecar (real SSE events)
- [ ] Connect actual AI providers (test with real keys)
- [ ] Connect actual tools (web, browser, FS, code, MCP)
- [ ] Connect persistence (survive restart)
- [ ] Connect station ↔ runtime events (verify no fake animations)
- [ ] Connect agent communications (delegation, handoff)
- [ ] Run all 15 Acceptance Tests (master-instructions.md §21)

### Phase 11 — Security Hardening & Release Prep (Week 17)
- [ ] Security audit (jail escape, consent bypass, secret leakage)
- [ ] Penetration test (prompt injection, tool misuse)
- [ ] Backup/restore verification
- [ ] Tauri build signing (Windows Authenticode, macOS Developer ID + notarization)
- [ ] GitHub Actions release train (T0-T5)
- [ ] Installer verification (clean install, upgrade, uninstall)

### Phase 12 — Documentation & Delivery (Week 18)
- [ ] User guide (owner manual)
- [ ] Developer guide (extending agents, tools, factories)
- [ ] Architecture decision records (ADRs)
- [ ] Final demo recording
- [ ] Deliver private repository URL

---

## 13. Initial Development Task Breakdown

### Task Board Structure (TASKBOARD.md)
Each task: `ID`, `Title`, `Phase`, `Priority`, `Dependencies`, `Assigned Subagent`, `Status`, `Acceptance Criteria`, `Commit Ref`

### First 10 Tasks (Sequential — One Subagent at a Time)

| Task ID | Title | Phase | Priority | Dependencies | Acceptance Criteria |
|---------|-------|-------|----------|--------------|---------------------|
| **T001** | Create private GitHub repo `nebula-station`, init Git, push initial structure | 1 | Critical | GH auth | Repo exists, private, `main` branch protected, CI workflow added |
| **T002** | Fork StarNet as `vendor/starnet` subtree, verify license compliance | 1 | Critical | T001 | Subtree at `vendor/starnet`, MIT license retained, brand files excluded |
| **T003** | Set up GitHub Actions CI: build, lint, typecheck, test:fast | 1 | Critical | T001 | CI passes on `main`, required status checks configured |
| **T004** | Port StarNet sidecar (loop, providers, tools, permissions, persistence) | 2 | Critical | T002 | `npm start` serves API on :8787, `runAgentLoop` executes |
| **T005** | Port StarNet frontend (world, CRT, worldmodel, stationbake) | 2 | Critical | T002 | Station renders, CRT shader works, BFS pathfinding functional |
| **T006** | Port Tauri 2 shell + embedded Node, verify desktop build | 2 | Critical | T004, T005 | `npm run desktop:dev` opens window, `desktop:build` produces installer |
| **T007** | Run StarNet merge gate tests (`npm run test:fast` → 364 steps pass) | 2 | Critical | T004, T005, T006 | All 364 fast tests pass, CI green |
| **T008** | Rebrand: NEBULA STATION name, original logo, pixel-art sprites, station map | 3 | Critical | T007 | No StarNet branding remains, original art loads, station map custom |
| **T009** | Define core agents (ULTROD, NOVA, FORGE, PIXEL, CIPHER) in roster | 3 | High | T008 | 5 agents in `agent.roster.json`, correct specialties, departments, budgets |
| **T010** | Place department rooms + objects in station map, verify capability grants | 3 | High | T009 | 7 rooms with correct objects, agents walk to desks on run |

### Subagent Specializations (For Delegation)
1. **Runtime Engineer** — Sidecar, loop, providers, tools, permissions, persistence
2. **Frontend Engineer** — Station world, CRT, UI components, workflow builder
3. **Desktop Engineer** — Tauri, embedded Node, OS integration, signing, updater
4. **Business Logic Engineer** — Factories, workflows, connectors (Etsy, Printify, Email), financials
5. **Security Engineer** — Jails, consent, keychain, E-STOP, audit, penetration testing
6. **QA Engineer** — Test gates, golden screenshots, release train, acceptance tests

---

## Next Steps (Immediate)

1. **Review this architecture document** — Confirm approach, stack, roadmap
2. **Approve or request modifications** — Especially: branding name, factory scope, timeline
3. **Upon approval**: I will execute **T001-T003** (repo + CI setup) myself, then delegate **T004+** to specialized subagents one at a time per the supervision rules.

---

*This document constitutes the complete deliverable required by master-instructions.md §22. All 13 items are addressed. Ready for review and approval before implementation begins.*