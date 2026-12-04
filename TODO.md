# OpenHarness Remediation & Long-Horizon Harness Checklist

## Live browser and full-stack sandbox follow-up
- [x] Verify the browser input/streaming root-cause changes and context compaction/API wiring through the full regression suite.
- [x] Finish local verification of the canvas BrowserDock, takeover fixes, and repeatable browser-check verification loop.
- [x] Confirm browser checks run in a separate page, preserve the agent's live page, and surface failure evidence without leaking screenshot payloads into tool text.
- [x] Add regression coverage for live ticket expiry/replay, origin allowlisting, takeover pause, process readiness routing, and service startup tool routing.
- [x] Pass `npm run typecheck`, `npm test` (80 passed, 2 skipped), `npm run build`, Modal Python syntax, browser-worker syntax, and `git diff --check`.
- [ ] Build the Modal image and exercise PostgreSQL/Redis initialization plus live browser WebSocket/control in the deployed hub.
- [ ] Verify live Modal HTTPS WebSocket ingress and takeover/resume after deployment; this requires a live deployment and is not covered by local checks.

## Frontier upgrade
- [x] Prompt caching, context folding, lazy sandbox boot, persistent schedules, Redis event bus (component level), Responses wire, ChatGPT sign-in, OpenRouter connect, experimental Rust executor.
- [x] `npm run typecheck`, `npm run build:web`, and the full suite pass locally with Postgres and Redis available.
- [x] Postgres and `RedisEventBus` wired into the server (opt-in), separate `run_jobs` table, atomic job claim, and a two-node test against real Postgres and Redis.
- [x] Cron tick loop, HMAC-verified webhooks with replay protection, write-only `webhookSecret`, and in-order SSE across nodes.
- [x] Pinned-hub test fixed (it assumed mode 0700 on a directory that is 0711 when the hub runs as root).
- [ ] Store-level compare-and-set for schedule slots and webhook replays so the tick can run on more than one node.
- [ ] Shared object storage for attachments; managed Postgres/Redis, failover and load testing.
- [ ] Exercise real OpenAI, ChatGPT plan, OpenRouter, Anthropic and Modal paths; none were reachable from the build environment.
- [ ] Wire `TaskLocalSkillBuffer`, add `session_get_events`, and make old-tool-result clearing cache-friendly.
- [ ] Decide whether the Rust executor grows into a `packages/sandboxd` replacement; confirm Landlock support under Modal first.

## Guest-owned provider settings
- [x] Expose personal model-provider settings in guest Settings while keeping admin-wide settings and secrets restricted.
- [x] Store guest provider configs by tenant, encrypt API keys at rest, omit credentials from responses, and apply only that tenant's endpoint when its model is selected.
- [x] Add focused guest-isolation and adapter-scope regressions; Postgres/Redis multi-node replay remains unverified.

## Document Studio
- [x] Verify binary-safe file transport, image generation and document rendering, multimodal page inspection, persistent skills import, document MCP, document agent tools, and the UI with `npm run typecheck`, `npm test` (94 passed, 2 skipped), `npm run build:web`, and Modal sandbox image Python syntax check.

## Browser IPC and Studio artifact reliability follow-up
- [x] Validate the browser worker envelope, selector shorthand, flow timeout, and no-identical-retry behavior.
- [x] Validate sandbox-native document preview/extraction/conversion/inspection and deterministic Python rendering fallbacks.
- [x] Validate attachment synchronization and raw attachment streaming for hosted sandboxes.
- [x] Validate automatic deliverable metadata and the StudioCanvas viewers/dock on session changes.
- [x] Close this work after focused and full typecheck/test/build/Python checks pass.

## Hackathon rehearsal remediation
- [x] Verify stdin-based large artifact payloads, browser alias handling, hub ownership/header behavior, skill-path shell policy, and actionable input-budget resume.
- [x] Add the MIT license, archive unreferenced root prompt scratchpads, and identify hackathon-built scope separately from pre-existing scaffolding.
- [x] Pass typecheck, server typecheck, full tests (115 passed, 0 failed, 3 skipped), production build, and Python syntax verification.

## Modal E2E Harness & Muse Glimmer local verification
- [x] Implement hosted workspace isolation, preview tunnel resolution, shadow-git baseline diffs, v2 permission/pause/resume routing, model profiles, vision screenshots, and Modal deployment assets.
- [x] Run the full typecheck, test, build, and Modal Python syntax gates; all passed locally (63 tests passed, 1 credential-gated Modal integration test skipped).
- [x] Validate Modal and Vercel deployment commands with live credentials when explicitly requested (previous deployment pass).

## Pinned Modal Sandbox Hub follow-up
- [x] Implement the opt-in pinned hub, server URL/key discovery, and existing Modal provider fallback when `OH_MODAL_SANDBOX_URL` is unset; local verification is complete.
- [x] Harden hosted hub sessions with dedicated-key-only secrets, minimal environment, per-session Linux UIDs/private directories, authenticated keepalive, guest run limits, frontend access-key removal, and deployment cleanup; local checks passed (66 tests passed, 2 skipped on Windows).
- [ ] Build and deploy `openharness-sandboxd`, then configure/deploy `openharness-server` with the discovered hub URL and shared key.
- [ ] Confirm a live guest run, preview/WebSocket tunnel, persistent session reconnect, and workspace isolation against the deployed Modal volume before calling this deployment verified.

## Remediation & Modal Sandbox Integration (`fixprompt.md` Steps 1–10)

- [x] **Step 1 — Build, workspace, CI, restored files (R7, F1, F4, F7)**:
  - [x] Configure `package.json` workspaces, `package-lock.json`, `tsconfig.json`, `tsconfig.server.json`, and `vite.config.ts`.
  - [x] Move shared SDK types to `packages/sdk/src/types.ts` (`@openharness/sdk`).
  - [x] Restore Postgres migrations (`001_distributed_runtime.sql`, `002_tenant_pause.sql`), OIDC/OAuth/MCP server modules, `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `examples/demo.eval.jsonl`, `tests/helpers/env.ts`, and `.github/workflows/ci.yml`.
- [x] **Step 2 — Workspace containment (S1)**:
  - [x] Implement `resolveInside` and `PathEscapeError` (`packages/core/src/util/safe-path.ts`) using `fs.realpathSync.native`.
  - [x] Enforce `resolveInside` across all file tools in `packages/core/src/tools/catalog.ts` (`tests/safe-path.test.ts`).
- [x] **Step 3 — Real model transport (R1)**:
  - [x] Implement `createHttpTransport` and `ProviderHttpError` (`packages/core/src/provider/http-transport.ts`) for OpenAI streaming SSE and Anthropic `/messages` SSE with `AbortSignal` support (`tests/provider-http.test.ts`).
- [x] **Step 4 — HTTP server, auth, SSE, input validation (R2, S5, S6, S7)**:
  - [x] Implement `loadServerConfig` (`packages/server/src/config.ts`) and `createHttpServer` (`packages/server/src/main.ts`).
  - [x] Remove `x-tenant-id` header trust, enforce fail-closed `/v1/admin/*` (`403`), `PATCH /v1/sessions/:id` allowlist, and `/v1/events` SSE replay + deduplication (`tests/server-http.test.ts`).
- [x] **Step 5 — Persistence (R6, F5, F7)**:
  - [x] Implement `atomicWriteFileSync` (`packages/core/src/util/atomic-write.ts`) and append-only `events.jsonl` in `LocalStateStore`.
  - [x] Replace fake `PostgresStateStore` and `PostgresJobQueue` inheritance with real `pg.Pool` SQL implementations gated by `OPENHARNESS_POSTGRES=1` (`tests/state-store.test.ts`).
- [x] **Step 6 — Harden `oh-sandboxd` (S2, S3, S10)**:
  - [x] Implement `spawnConfined`, `BASE_ENV` secret scrubbing, `toSrtSettings` schema translation, fail-closed `503` when `requireSrt: true` and `srt` is absent, and `x-oh-request-id` deduplication (`tests/sandboxd-confine.test.ts`).
- [x] **Step 7 — Real Modal sandbox integration (R4, S9, F6)**:
  - [x] Implement `ModalSandboxProvider`, `HttpDaemonTransport`, `SandboxRecordStore` (`InMemorySandboxRecordStore`, `FileSandboxRecordStore`), `toModalNetwork`, `materializeWorkspace`, 23h `rollover`, and `reapOrphanModalSandboxes` (`tests/modal-provider.test.ts`, `tests/modal-live.test.ts`).
  - [x] Remove duplicate root Python files and archive legacy Python prototypes under `deploy/modal/legacy/`.
- [x] **Step 8 — Wire the engine to real sandboxes (R4, R5, S3, S4, S8)**:
  - [x] Implement `createRunHooks` (`packages/server/src/run-hooks.ts`), wire `ensureSandbox` into `AgentEngine.runStep`, report honest `/v1/runtimes` health and `osEnforced`, and enforce `404`/`409` validation in `rewindSession` (`tests/run-hooks.test.ts`).
- [x] **Step 9 — Real web client (R3)**:
  - [x] Implement `HttpOpenHarnessClient` (`src/lib/http-client.ts`) over `/v1/*` and `/v1/events` SSE, require a configured model in the web UI, and authenticate admin sessions via `POST /v1/admin/session` HttpOnly cookies (`tests/web-client.test.ts`).
- [x] **Step 10 — Remove fabrications and update documentation (F1, F2, F3, F4, F6)**:
  - [x] Add `packages/sandboxd/browser-worker.mjs` and fail closed (`503`) on `/browser/*` when Playwright is required and unavailable (`tests/step-10-browser-compaction.test.ts`).
  - [x] Wire LLM `summarizer` into `LayeredContextManager` for non-`mock/*` models (`tests/step-10-browser-compaction.test.ts`).
  - [x] Expand `packages/core/src/*` domain modules and verify behavior in `tests/phase-k-config-cli-sdk-final.test.ts`.
  - [x] Delete `metadata.json` and update `README.md`, `TODO.md`, and `docs/*.md`.
- [ ] **File attachment follow-up**: add focused integration coverage for tenant/session upload isolation, path traversal rejection, binary sandbox writes, image/PDF provider payloads, and browser file/folder selection; then mark the feature complete.
- [ ] **Local runtime follow-up**: add focused coverage for daemon-backed workspace tools, filesystem boundaries, command approval/cancellation, and `osEnforced: false` health reporting before marking local task execution complete.
- [ ] **Schedule persistence follow-up**: connect `/v1/schedules` CRUD and run history to tenant-scoped `StateStore` records; add PostgreSQL integration coverage before claiming multi-node scheduling.
- [ ] **MCP client follow-up**: add focused HTTP/SSE/stdio JSON-RPC integration checks and validate restart/disconnect behavior on Linux, macOS, and Windows before marking MCP support complete.
- [ ] **Hackathon showcase follow-up**: current local checks cover SSE readiness, warmup throttling, voice validation, Glimmer fallback, and visual audit rasterization. Still run browser acceptance for mic permissions/interim speech, the four demo cards, Meta model attribution, Glimmer cold starts, and real visual-model responses before marking the showcase complete.
