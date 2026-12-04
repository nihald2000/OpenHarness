# Backend & Long-Horizon Agent Harness Implementation Plan

## Live browser and full-stack sandbox follow-up
- [x] Validate and ship the letterbox-aware canvas coordinates, independent verification tabs, and resilient screencast reconnection changes.
- [x] Complete model-scaled context settings, bounded screenshot token estimates, manual `/compact`, and full task-tool catalog coverage; the full regression gate passes.
- [x] Add the docked/expanded canvas browser view, live frame backpressure, and takeover input fidelity; validate with browser UI checks before marking complete.
- [x] Add sandbox-isolated browser flow checks to the verify/fix loop with immutable definitions and actionable evidence.
- [x] Implement and locally test short-lived live-browser tickets, origin checks, screencasting, and durable-run takeover pause/resume.
- [x] Implement and test `process_start.waitFor`, session-local service tool routing, pinned-hub image dependencies, and the guest run cap configuration.
- [x] Pass typecheck, the full test suite, production build, Python syntax, and worker syntax checks.
- [ ] Build the Modal image and verify live PostgreSQL/Redis readiness and browser WebSocket/takeover against the deployed hub before claiming deployment verification.

## Frontier upgrade (prompt caching, folding, lazy sandbox, schedules, sign-in) — implemented and locally verified, with gaps
- [x] Prompt-cache breakpoints, stable tool ordering, `prompt_cache_key` for OpenAI only, cache metrics, and attempt folding with `unfold_attempt` (`tests/prompt-cache-folding.test.ts`).
- [x] Lazy sandbox boot with `OH_SANDBOX_BOOT=eager` and `OH_MODAL_ISOLATION=per-run` escape hatches (`tests/lazy-sandbox.test.ts`).
- [x] Durable, tenant-scoped `ScheduleManager` over `StateStore`; triggers start real runs and tainted runs stay tainted (`tests/schedule-persistence.test.ts`).
- [x] `RedisEventBus` with real pub/sub, and Postgres + Redis replay coverage for the components (`tests/multi-node-replay.test.ts`, CI `distributed` job).
- [x] OpenAI Responses wire, ChatGPT sign-in for local single-user use, and one-click OpenRouter connect, including a browser run of the connect flow with OpenRouter stubbed (`tests/chatgpt-signin.test.ts`, `tests/openrouter-connect.test.ts`, `tests/guest-provider-settings.test.ts`).
- [x] Private tenant providers are called with their real model name (previously the internal alias was sent upstream).
- [x] `crates/openharness-sandboxd`: experimental Landlock executor with its own tests and CI job. Unwired by design.
- [x] Cron tick loop (UTC, 30 s, stale slots skipped), HMAC-verified `POST /v1/schedules/:id/webhook` with timestamp window and replay rejection, and a write-only `webhookSecret` (`tests/schedule-cron.test.ts`, `tests/schedule-cron-webhook.test.ts`).
- [x] SSE and the replay gateway fill missing lower sequence numbers from the store when the bus is distributed (`tests/sse-ordering.test.ts`).
- [x] Postgres and Redis wired into `OpenHarnessServer` (opt-in via `OPENHARNESS_POSTGRES=1` / `OPENHARNESS_REDIS=1`): shared `pg.Pool`, advisory-locked migrations, a separate `run_jobs` table with an atomic claim, and `RedisEventBus`; two real server nodes tested against real Postgres and Redis (`tests/postgres-server.test.ts`, CI `distributed` job).
- [x] The pinned-hub test no longer assumes mode 0700 on the session directory when the hub runs as root (it checks the workspace directory inside it).
- [x] `npm run typecheck`, `npm run build:web`, and the full suite pass locally, with Postgres and Redis available.
- [ ] A store-level compare-and-set for schedule slots and webhook replays so more than one node can run the tick; until then the tick runs on one node.
- [ ] Move attachment bytes to a shared object store; run the two-node setup on managed Postgres/Redis, with failover and under load, before claiming distributed readiness.
- [ ] Verify against the real OpenAI (Responses API and ChatGPT plan), OpenRouter, Anthropic (cache hit rates) and Modal (lazy boot) services.
- [ ] Feed `TaskLocalSkillBuffer` from a lesson writer/selector; add `session_get_events`; stop rewriting history when clearing old tool results so caching holds on long runs.
- [ ] Check whether Landlock works inside Modal sandboxes before considering the Rust executor there; port the file, session, process and checkpoint APIs before it could replace `packages/sandboxd`.

## Guest-owned provider settings — implemented and locally verified
- [x] Add guest-visible model selection and personal OpenAI-compatible provider settings without exposing admin settings or server-wide secrets.
- [x] Encrypt guest API keys with the configured `OPENHARNESS_SECRET_KEY`; persist them through tenant-keyed Local/Postgres state-store operations and expose only `hasApiKey` metadata.
- [x] Verify guest isolation, encrypted persistence, and tenant predicates in the Postgres adapter with focused tests; full multi-node Postgres/Redis integration and replay coverage remain outstanding.

## Document Studio, multimodal deliverables, skills, and MCP — implemented and locally verified
- [x] Add binary-safe workspace read and authenticated raw-download routes with tenant and path containment.
- [x] Add offline-safe image generation, bounded document preview vision input, formula auditing, and document-intent tool loading.
- [x] Add persistent studio skills and safe recommended URL import, document-studio MCP tools/presets, and the document agent/subagent.
- [x] Add binary file previews/downloads and one-click skills catalog UI; document-studio regression tests and the full local suite pass.
- [x] `npm run typecheck`, `npm test` (94 passed, 2 skipped), `npm run build:web`, and Modal sandbox image Python syntax check pass on this Windows host.

## Browser IPC and Studio artifact reliability follow-up — implemented and locally verified
- [x] Preserve the browser worker request envelope, selector shorthand handling, and bounded browser-flow timeout without replaying an identical timed-out flow.
- [x] Route structured document preview, extraction, conversion, and artifact inspection through the sandbox artifact worker with separated stdout/stderr and Python renderer fallbacks.
- [x] Synchronize session attachments after sandbox creation and expose tenant-scoped raw attachment bytes.
- [x] Capture deliverable metadata from sandbox writes and provide inline visual previews plus a session Studio dock.
- [x] Pass focused regressions, full typecheck, tests, build, and Python syntax checks; `npm test` reports 115 passed, 0 failed, 3 skipped on this Windows host.

## Hackathon rehearsal remediation — implemented and locally verified
- [x] Stream large artifact-worker payloads over stdin while preserving direct CLI argument compatibility; fix visual audit aliases, hub daemon headers, takeover visual-region access, and bounded spreadsheet formula checks.
- [x] Allow read-only skill inspection while keeping protected writes denied; make budget resume append an actionable continuation and clear stale pause state.
- [x] Add the root MIT license, archive root prompt scratchpads after confirming no test or script dependency, and document the hackathon contribution scope.
- [x] Pass `npm run typecheck`, `npm run typecheck:server`, `npm test` (115 passed, 0 failed, 3 skipped), `npm run build`, and the requested Python syntax checks.

## Modal E2E Harness & Muse Glimmer (Phases 1–8) — Implemented and locally verified
- Hosted sessions use tenant/session-scoped roots, masked host workspace facts, and Modal sandbox daemon routing for workspace reads.
- Modal startup uses verified credentials/image manifests, bounded boot waits, setup egress domains, public preview tunnels, and root-safe Playwright Chromium.
- Shadow-git records an initial workspace baseline and reports modified and untracked file names; v2 runs route permission replies and pause/resume through the durable worker.
- Provider profiles include Muse Glimmer 30B and Muse Spark Open; vision-capable profiles receive screenshots as image input, and Modal includes a scale-to-zero Glimmer vLLM service.
- The optional pinned Modal Sandbox Hub keeps deterministic tenant/session workspaces on a Modal Volume, accepts authenticated daemon requests, proxies preview HTTP/WebSockets, and retains the original per-sandbox provider as the fallback. Its key comes only from the dedicated `openharness-sandbox-key` secret.
- Hub session shells run under per-session Linux UIDs with mode-700 workspace/home/tmp directories; the hub process receives a minimal environment and rejects missing/short keys. Public keepalive is authenticated, guest runs are capped, and obsolete deployment entrypoints were removed after checking CI references.
- `npm ci`, `npm run typecheck`, `npm test` (66 passed, 0 failed, two skipped on this Windows host), `npm run build`, and Python `py_compile` passed. The root-only Linux UID test remains Linux-only. This does not claim distributed readiness or multi-node replay coverage.

## Pinned Modal Sandbox Hub — Implemented and locally verified
- Add an opt-in long-lived Modal web-server hub with tenant/session deterministic workspace IDs, a persistent workspace volume, authenticated daemon calls, and unauthenticated HTTP/WebSocket preview proxying.
- Keep `ModalSandboxProvider` unchanged when `OH_MODAL_SANDBOX_URL` is absent; the server can discover the pinned hub URL and reads its shared key from the dedicated sandbox secret.
- Run hub commands as a distinct non-root uid per session; never attach the server's credentials to the hub. Guest run limits and a process-secret keepalive protect the single API container from anonymous overuse.
- Defer shadow-Git initialization until the first workspace mutation, shell/process execution, or checkpoint request so health and session initialization avoid synchronous Git/SRT startup work.
- The real-socket regression covers health latency, session isolation, shell execution, checkpoint diffs, preview proxying, deterministic reattachment, and authentication.

## Phase 1–5 Baseline — Complete
- Bun server entrypoint, JSON-backed session persistence, SDK-compatible base APIs, server/admin auth, and replayable durable SSE event IDs.
- Offline mock and streaming OpenAI-compatible provider adapters.
- Built-in `word_count`, workspace-confined `read_file`, approval-gated `write_file`, once/always/reject policy, cancellation, and interrupted-run recovery.
- Production Modal Sandbox Harness (`modal_image.py`, `mcp_code_bridge.py`, `sandbox_manager.py`, `agent_tools.py`) with VM isolation and Anthropic Code-Mode MCP bridges.

## Long-Horizon Harness Architecture (Phases A–I) — Complete & Verified

### Phase A: Extract the Engine and Make Runs Durable — Complete
- Extracted `AgentEngine` (`packages/core/src/agent/engine.ts`, `phases.ts`, `deps.ts`) out of `packages/server/src/server.ts`.
- Mapped fine-grained `RunPhase` (`planning | building | testing | fixing | reviewing | awaiting_permission | paused | completed | failed | cancelled | stuck`) onto legacy `RunStatus` for API compatibility while emitting `run.phase` SSE events.
- Wired `LocalStateStore` / `PostgresStateStore`, `InProcessJobQueue` / `PostgresJobQueue`, and `DurableWorker` (`packages/core/src/infra/`).
- Added per-step checkpointing (`StepCheckpoint`) after every model turn and every tool call; on worker restart, completed tool calls are never replayed, and in-flight tool calls are re-executed only if declared `idempotent: true` (otherwise reported as `interrupted`).
- Added `async: true` on `POST /v1/sessions/:id/prompt` and added `GET /v1/runs/:id`, `POST /v1/runs/:id/pause|resume|cancel` with sandbox idle TTL hibernation.

### Phase B: Model-Agnostic Provider Layer — Complete
- Added `ModelProfile` capability profiles (`packages/core/src/provider/profiles.ts`) for OpenAI GPT-4.x/5.x, Anthropic Claude (explicit cache breakpoints), Meta Llama API (`max_completion_tokens`, `native-unreliable`, `parallelToolCalls: "unsupported"`), Together, Groq (128K), Fireworks, Ollama, vLLM/LiteLLM, Bedrock Converse (`streamingToolCalls: false`, 8K cap), Gemini, and a conservative fail-closed default (`32K`).
- Added `oh model probe <id>` to empirically measure and persist model profiles.
- Added robust tool-call decoding (`packages/core/src/provider/toolcall.ts`): stable ID synthesis (`call_<runId>_<n>`), JSON argument repair (code fences, trailing commas, single quotes, unescaped newlines, Python `True`/`False`/`None`, double-encoded strings), text fallback parser (Llama pythonic lists `[fn(a=1)]`, `<function=...>`, `<tool_call>`, fenced JSON), and non-fatal schema validation feedback.
- Added error classification, exponential backoff with jitter + `Retry-After` (`run.retry` SSE events), wait-for-capacity TPM/RPM pacing, idle-based stream timeouts (`90s`), and `fallbackModels` switching (`packages/core/src/provider/retry.ts`).

### Phase C: Sandbox Runtimes and In-Sandbox Agent-Server (`oh-sandboxd`) — Complete
- Implemented `SandboxProvider` contract (`packages/core/src/sandbox/contracts.ts`) for `local`, `srt-local`, `docker`, and `modal`.
- Implemented `oh-sandboxd` (`packages/sandboxd/src/server.ts`) with constant-time `X-Session-Key` verification, persistent shell sessions (`/shell/:sid/exec|input|interrupt`), background processes (`/processes`), paged/linter-gated file operations (`view`, `create`, `str_replace` with fuzzy fallback, `insert`, `undo_edit`, `apply_patch`), search (`glob`, `grep`), shadow-git checkpoints (`/checkpoints/create|diff|restore`), port previews (`/ports`), Playwright browser routes (`/browser/*` with `[ref=eN]` accessibility handles), optional `/ipython/exec`, and `srt --settings /oh/policy.json -- <argv>` wrapping + telemetry (`sandbox.violation`, `process.output`, `port.opened`).
- Implemented immutable per-run policy compilation (`packages/core/src/sandbox/policy.ts`) with deny-then-allow reads (`~/.ssh`, `~/.aws`, `~/.config/gcloud`), allow-only writes (`/workspace`, `/tmp`, `/memories`), mandatory non-overridable denies (`.git/hooks/**`, `.git/config`, shell rc files, `.env*`, `.mcp.json`, `.vscode/`, `.idea/`, `.openharness/agents|commands|skills`, `/oh/policy.json`), two-phase network policy (`setup` -> `agent`), mandatory private/metadata CIDR blocking (`169.254.169.254`, RFC1918), and brokered host secrets (`HostSecretBroker`).

### Phase D: Tool Surface for Real Software Work — Complete
- Implemented full sandbox-backed tool catalog (`packages/core/src/tools/catalog.ts`) with policy masking (`masked: true`) to keep tool lists stable across turns for prompt-cache validity.
- Enforced 50 KB / 2,000-line tool output limits (`packages/core/src/tools/output-limit.ts`) with automatic spill files under `.openharness/outputs/<callId>.txt`.

### Phase E: Context Engineering for Multi-Hour Runs — Complete
- Implemented `LayeredContextManager` (`packages/core/src/context/manager.ts`): byte-identical stable prefix, tool-result clearing after 6 turns with pinned items and 3-turn error retention, periodic todo/feature/budget recitation every 8 turns, LLM compaction with 15%/16K reserve and 85% background precomputation, progressive transcript shortening, overflow shrink retries (`85%`, `70%`, `50%`, `35%`), 5-attempt 80% hard reset (`context.hard_reset`), feature handoff context resets, subagent context isolation, and lazy hierarchical `AGENTS.md` loading.

### Phase F: Plan -> Build -> Test -> Fix -> Review Loop — Complete
- Implemented `chat`, `task`, and `long_task` run loop (`packages/core/src/agent/loop.ts`) with verification recipe resolution (config -> `.openharness/verify.json` -> auto-detection), condensed failure signatures (`<= 4 KB`), separate reviewer agent + structural diff test-tampering detector (`detectTestTamperingInDiff`), shadow-git checkpoints, and the `long_task` initializer/coding session protocol (`feature_list.json`, `progress.md`, `init.sh`).

### Phase G: Budgets, Stuck Detection, Safety, and Human-in-the-Loop — Complete
- Implemented mode-aware budgets (`chat`, `task`, `long_task`), 80% `budget.warning` events, graceful `MAX_STEPS_PROMPT` wrap-up on breach, and `extend: true` traffic-control doubling on resume.
- Implemented `StuckDetector` (`packages/core/src/agent/stuck.ts`) with all 7 heuristics and two-stage escalation (warning injection -> `blocked` / `paused`).
- Implemented deterministic sub-command shell parser and risk classifier (`packages/core/src/security/risk.ts`), confirmation policies (`always`, `risky`, `never`), taint tracking for untrusted external content, and deterministic lifecycle hooks (`packages/core/src/security/hooks.ts`).

### Phase H: Delegation, Parallelism, and Scheduling — Complete
- Implemented `DelegationCoordinator` (`packages/core/src/agent/delegate.ts`) with permission intersection, bounded parallel read-only explorers (`maxParallel: 3`), isolated git-worktree parallel writers with conflict detection and post-merge verification, and durable background tasks (`delegate_status` / `delegate_result`).
- Implemented `ScheduleManager` (`packages/core/src/scheduler/index.ts`) with `/v1/schedules` CRUD, concurrency-1 workspace locking, and tainted GitHub issue-to-PR workflows.
- Completed tenant-scoped schedule storage methods in `StateStore`; local snapshots persist schedule records and PostgreSQL uses migration `003_schedules.sql`. The HTTP `ScheduleManager` remains process-local until its persistence lifecycle is wired through this adapter.

### Phase I: Checkpoints, Rewind, and Fork — Complete
- Implemented `SessionCheckpointManager` (`packages/core/src/checkpoints/index.ts`), `POST /v1/sessions/:id/rewind` (`{ checkpoint, files: true, conversation: false }`), `POST /v1/sessions/:id/fork`, `oh session checkpoints|rewind|fork` CLI commands, and the Web UI `CheckpointsPopover` (`src/components/checkpoints-popover.tsx`).

### Phase J: User File Attachments — In Progress
- Add the composer file/folder picker and authenticated per-file upload API, preserving relative folder paths and tenant/session scope.
- Persist attachment metadata with the user message; hydrate safe text and supported image/PDF content into provider requests and stage original bytes into the selected Code sandbox.
- Complete focused API, sandbox-write, and browser composer checks before marking this phase complete. Upload files remain on the single `dataDir` storage layer; shared multi-node object storage is not implemented here.

### Phase K: Local In-Process Workspace Runtime — In Progress
- Run local workspace tools through an in-process `oh-sandboxd` daemon with the existing workspace policy, command approval, timeout, and cancellation flow; default non-Modal egress to open.
- Verify filesystem containment, local task/long-task execution, and honest `osEnforced: false` reporting before marking this behavior complete.

### Phase L: MCP Client Connections — In Progress
- Added `McpClientManager` with four in-process defaults, eight MCP presets, JSON-RPC HTTP/SSE and stdio connectors, tool discovery, admin routes, and server-management tools. Registered it with `StandardToolRouter` and exported it and `SkillsRegistry` from `packages/core/src/index.ts`.
- Add protocol-level integration coverage and verify lifecycle behavior on Linux, macOS, and Windows before marking MCP support complete. Connection state and memory remain process-local; this does not establish multi-node MCP readiness.

### Phase M: Hackathon Model and Showcase UX — In Progress
- Added Modal discovery for optional Muse Glimmer, throttled asynchronous warmup, first-turn subagent routing with cold-start fallback, Meta provider labels, and shorter SSE rotation for the static web client.
- Added Muse Voice recording/transcription, a visual-audit tool that writes an annotated PNG using semantic model output plus exact browser bounds, and a judge-facing demo landing state.
- Focused unit checks pass; browser permission tests, live Meta endpoint checks, and a deployed Glimmer cold-start run remain outstanding. Do not mark this phase complete until those checks pass.
