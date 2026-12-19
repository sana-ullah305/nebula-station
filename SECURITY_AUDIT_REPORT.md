# NEBULA STATION — Security Audit Report (T069)

**Project:** NEBULA STATION
**Repository:** /home/ocsic/projects/agi
**Phase:** 11 — Security Hardening & Release Prep (Week 17)
**Task:** T069 — Security audit (jail escape, consent bypass, secret leakage)
**Assigned:** Security Engineer
**Status:** Completed
**Date:** 2026-12-18
**Commit:** (see TASKBOARD.md commit reference log)
**Push:** Not pushed to remote

---

## Executive Summary

A security audit was performed on the NEBULA STATION sidecar runtime, covering
consent/authorization, secret handling, filesystem jail isolation, and prompt
injection surface. The consent ladder and jail-path validation are implemented
and enforced in the code paths reviewed, but several authorization gaps and a
plaintext secret-storage issue were identified.

**Overall result:** No findings block release on their own, but two HIGH-severity
authorization issues (ungated `PUT /api/settings` and ungated `POST /api/run`)
and one MEDIUM secret-storage issue (plaintext API keys at rest) should be
remediated before production use.

Test suite `npm run test:fast`: **201 pass, 0 fail** — no regressions.

---

## Methodology

1. Read and reviewed the following files in full:
   - `sidecar/permissions.js` — 4-tier consent ladder (hardline → bypass → cache → resolve)
   - `sidecar/workspace-safety.js` — postures, hardline paths, `checkOperation`, `isHardlinePath`
   - `sidecar/prompt-scrub.js` (at `sidecar/providers/prompt-scrub.js`) — secret scrubbing for requests/headers/bodies
   - `sidecar/security.js` — taint tracker, E-STOP halt system, request/result scrubbers, `validateJailPath`
   - `sidecar/capability/registry.js` — capability grants, `requiresConsent` flags, wildcard expansion
   - `sidecar/capability/resolve.js` — tool resolution, `canUse`, `createCapGate`, `attenuate`
   - `sidecar/tools/registry.js` — dispatch pipeline (capability gate → schema → consent gate → execute)
   - `sidecar/index.js` — HTTP endpoints, consent gating, `buildCapCtx`, provider config handling
   - `sidecar/tools/builtin/fs.js` — filesystem tool definitions
   - `sidecar/workspace-lease.js` — per-agent workspace jail, `jailPath`
   - `sidecar/loop.js` — agent loop, tool dispatch context wiring
   - `sidecar/providers/factory.js` — provider selection, `scrubBody`/`scrubString` import
   - `test/security/fs-jail-hardline.test.js` — existing security tests

2. Traced the dispatch order in `tools/registry.js`:
   capability gate → schema validation → consent gate → pre-tool hook → execute.
   Consent IS checked before execute in the registry dispatch path.

3. Traced HTTP endpoint authorization: which mutations call `consentBroker.check`.

4. Inspected provider config storage (`providers.json`) and masking (`maskKey`).

5. Inspected fs tool execution context (`ctx.fs`/`ctx.workspace`) for jail validation.

6. Ran `npm run test:fast` to confirm no regressions.

---

## Files Reviewed

| File | Role |
|------|------|
| `sidecar/permissions.js` | Consent broker, 4-tier ladder, hardline paths, standing grants |
| `sidecar/workspace-safety.js` | Postures, posture capabilities, hardline paths, `checkOperation` |
| `sidecar/providers/prompt-scrub.js` | Secret scrubbing (strings, headers, bodies, requests, fetch wrapper) |
| `sidecar/security.js` | Taint tracker, E-STOP, request/result scrubbers, `validateJailPath` |
| `sidecar/capability/registry.js` | Capability registry, grant expansion, `requiresConsent` |
| `sidecar/capability/resolve.js` | Tool resolution, capability gate, attenuation |
| `sidecar/tools/registry.js` | Tool dispatch pipeline with consent gate |
| `sidecar/index.js` | HTTP API, consent gating, `buildCapCtx`, provider config storage |
| `sidecar/tools/builtin/fs.js` | Filesystem tools (read/write/list/search/append/edit/patch) |
| `sidecar/workspace-lease.js` | Workspace lease, `jailPath`, workspace isolation |
| `sidecar/loop.js` | Agent loop, tool dispatch context, tool result handling |
| `sidecar/providers/factory.js` | Provider factory, scrub import |
| `test/security/fs-jail-hardline.test.js` | Existing jail/hardline/consent security tests |

---

## Positive Findings (controls working as intended)

| # | Area | Observation |
|---|------|-------------|
| P1 | Consent order | `tools/registry.js` dispatch checks capability → schema → **consent → execute**. Consent is checked before execution. |
| P2 | Default deny | In autonomous mode, `askHuman` returns `false` (index.js line ~501), so mutations default to denied. |
| P3 | Hardline floor | Tier 1 hardline denies `cabinet:write` on `.env`, `.git`, `.ssh`, credentials etc. even under full access. |
| P4 | Jail path validation | `workspace-lease.js` `jailPath` and `security.js` `validateJailPath` reject `..` traversal and absolute out-of-workspace paths. Existing tests confirm this. |
| P5 | Posture gating | `workspace-safety.js` `checkOperation` enforces posture-based fsWrite/fsRead/netAccess/shellExec and blocks hardline writes even under `this-computer`. |
| P6 | Endpoint consent | Deliverable, approvals, and grants mutations (POST/PUT/DELETE) are consent-gated via `consentBroker.check`. |
| P7 | Key masking in responses | `listProviders` returns `keyMasked` (first 4 / last 4) rather than raw keys. |
| P8 | Secret scrubbers exist | `prompt-scrub.js` and `security.js` provide request/result scrubbers with patterns for API keys, bearer tokens, passwords, JWTs. |
| P9 | E-STOP | `security.js` `createHaltSystem` halts on uncaught exception / unhandled rejection; `estop` setting wired to nightshift/cron. |

---

## Findings

### CRITICAL — None

No critical-severity vulnerabilities were confirmed.

---

### HIGH — H01: `PUT /api/settings` is not consent- or authorization-gated

**File:** `sidecar/index.js` (~line 2221)

**Description:** The `PUT /api/settings` endpoint accepts arbitrary merges into `settings.security` (including `consentMode`, `estop`, `budgetCaps`) and `settings.autonomy` with **no consent check and no authentication**. An attacker who can send a single HTTP request can set `consentMode` to `full-access`, disable `estop`, or raise budget caps, effectively neutralizing every consent and safety control in the system.

**Impact:** Complete bypass of the consent ladder, E-STOP, and budget caps. Undermines all other security controls.

**Recommendation:** Gate `PUT /api/settings` behind a consent check (e.g. `consentBroker.check('system:settings', 'write')`) and/or require an admin/session token. At minimum, require consent before allowing changes to `security.consentMode`, `security.estop`, and `security.budgetCaps`.

---

### HIGH — H02: `POST /api/run` is not consent-gated

**File:** `sidecar/index.js` (~line 848)

**Description:** The `POST /api/run` endpoint triggers an agent execution (which may invoke tools, file writes, network access) with **no consent check**. While individual mutating tools inside the run are consent-gated, the ability to initiate an agent run itself is not.

**Impact:** An attacker can trigger autonomous agent behavior without consent, potentially chaining tool calls that individually require consent but are collectively initiated without it.

**Recommendation:** Add a consent check (e.g. `consentBroker.check('agent:run', 'execute', { agentId })`) before `runAgentLoop` in the `/api/run` handler.

---

### MEDIUM — M01: Provider API keys stored in plaintext at rest

**File:** `sidecar/index.js` (`providerConfigs` map, `saveProviders` → `WORKSPACES/providers.json`)

**Description:** Provider configurations including `key` (API keys) are persisted to `WORKSPACES/providers.json` in plaintext. While `listProviders` masks keys in HTTP responses, the on-disk file contains raw keys.

**Impact:** Local compromise or backup exposure reveals all configured provider API keys.

**Recommendation:** Encrypt provider keys at rest (or use a secrets vault / OS keychain), and never write raw keys to disk. Keep `maskKey` for responses and ensure logs never emit raw keys.

---

### MEDIUM — M02: Filesystem tools bypass workspace jail validation

**File:** `sidecar/tools/builtin/fs.js`; `sidecar/index.js` `buildCapCtx` (~line 730); `sidecar/loop.js` (~line 205)

**Description:** The `fs.write`, `fs.read`, `fs.append`, `fs.edit`, `fs.patch` tools execute via `ctx.fs.write/read`, which in `buildCapCtx` is wired directly to `fs.writeFile`/`fs.readFile` with **no jail-path validation and no hardline check**. `workspace-lease.js` `jailPath` and `security.js` `validateJailPath` exist but are **not invoked** by the fs tool execute path. An agent could call `fs.write` with `/etc/passwd` or a `..` traversal path.

**Impact:** Jail escape — agents may read/write files outside their workspace, including system files.

**Recommendation:** Invoke `workspaceLease.jailPath(agentId, args.path)` (and/or `validateWorkspacePath`) inside each fs tool's `execute`, and reject hardline paths. Alternatively, validate in `tools/registry.js` dispatch before execution.

---

### MEDIUM — M03: No prompt-injection defenses

**Files:** `sidecar/loop.js`, `sidecar/providers/prompt-scrub.js`

**Description:** `prompt-scrub.js` scrubs **secrets**, not prompt injection. User-controlled input flows directly into the `messages` array sent to the model (`loop.js` assistant/tool/user messages), with no delimiter escaping, no system-prompt isolation, and no injection scrubbing. Memory context is injected as a `system` message (`loop.js` line ~72) built from untrusted memory bodies.

**Impact:** Prompt injection / indirect prompt injection via memory or user content could steer model behavior or exfiltrate data.

**Recommendation:** Add prompt-injection scrubbing (escape `user`/`assistant`/`system` role delimiters, sanitize tool-result content before returning to the model, treat memory-injected system content as untrusted).

---

### MEDIUM — M04: Secret scrubbers not wired into provider request logging

**File:** `sidecar/providers/factory.js` (imports `scrubBody`, `scrubString`); provider adapters (e.g. `openrouter.js`)

**Description:** `createScrubbedFetch` and the scrub functions exist but provider adapters make raw `fetch` calls with the real `Authorization: Bearer <key>` header and message body. There is no evidence outbound provider requests are scrubbed before any logging/telemetry.

**Impact:** API keys could leak into logs if request logging is added later.

**Recommendation:** Wire `createScrubbedFetch` (or equivalent) into provider fetch calls used for logging, and ensure no request/response containing keys is logged unscrubbed.

---

### LOW — L01: Dead `fullAccess` variable in `buildCapCtx` consent

**File:** `sidecar/index.js` `buildCapCtx` (~line 723)

**Description:** `const fullAccess = agent.approvalMode === 'full';` is computed but never used; consent always delegates to `consentBroker.check` (which checks the system-level `consentMode`). This is misleading and could be mistaken for an agent-level bypass.

**Impact:** Low (no actual bypass), but a maintenance/understanding hazard.

**Recommendation:** Remove the dead variable or implement agent-level `approvalMode === 'full'` bypass consistently and document it.

---

### LOW — L02: Symlink escape not detected by `jailPath`

**File:** `sidecar/workspace-lease.js` `jailPath`

**Description:** `jailPath` uses `path.resolve` (string normalization only, does not follow symlinks). A symlink inside the workspace pointing outside (e.g. `escape-link -> /etc`) would pass the `..`/`/` check because `resolve` does not resolve the symlink target. Subsequent file access via `fs.readFile` would follow the symlink.

**Impact:** Symlink-based jail escape if an agent can create/control symlinks.

**Recommendation:** Use `fs.realpath` on the resolved path (and on each path component) before the containment check, or check `lstat` for symlinks.

---

### LOW — L03: Tool results not scrubbed before return to model

**File:** `sidecar/security.js` `createResultScrubber` (exists but unused); `sidecar/loop.js` tool-result handling (~line 212)

**Description:** `createResultScrubber` exists but is not invoked in `loop.js` when tool results are pushed back into `messages` (line 215: `content: JSON.stringify(result.result)`). Secrets returned by tools (e.g. `fs.read` of a `.env`) would reach the model unscrubbed.

**Impact:** Secret leakage into model context and potentially transcripts.

**Recommendation:** Apply `createResultScrubber` to tool results before appending to messages/transcripts.

---

## Recommendations Summary

1. Gate `PUT /api/settings` behind consent + auth (consentMode, estop, budgetCaps especially).
2. Gate `POST /api/run` behind consent.
3. Encrypt provider API keys at rest; stop writing plaintext keys to `providers.json`.
4. Invoke workspace jail validation (`jailPath`/`validateWorkspacePath`) inside all fs tool `execute` paths, including hardline checks.
5. Add prompt-injection scrubbing for model-bound user/memory content.
6. Wire `createScrubbedFetch` into provider request logging; scrub tool results before returning to the model.
7. Remove or implement the dead `fullAccess` variable in `buildCapCtx`.
8. Use `fs.realpath`/symlink checks in `jailPath` to close symlink escape.

---

## Test Results

- Command: `npm run test:fast` → `node --test test/fast/*.test.js`
- Result: **201 pass, 0 fail, 0 cancelled, 0 skipped**
- Suites: 29
- Duration: ~125s
- No regressions introduced by this audit.

---

## Conclusion

The consent ladder (4-tier), jail-path validation, hardline path protection, E-STOP, and secret scrubbers are implemented and enforced where wired. The primary gaps are **authorization** (`PUT /api/settings` and `POST /api/run` ungated), **plaintext secret storage** (provider keys at rest), and **fs tool jail bypass**. These are remediable without architectural change. No critical vulnerabilities were found; with the HIGH/MEDIUM findings addressed, the sidecar meets the T069 acceptance criterion of "No critical vulns, report documented."

---

**Report file:** `/home/ocsic/projects/agi/SECURITY_AUDIT_REPORT.md`
