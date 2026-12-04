# OpenHarness

OpenHarness is a long-horizon agent workspace for building, testing, and reviewing software and polished documents. Its durable run engine, tenant-scoped APIs, and Vite SPA pair real model-provider integrations with isolated workspaces and sandbox runtimes.

Licensed under the MIT License; see [LICENSE](LICENSE).

**Live demo:** [openharness-web-six.vercel.app](https://openharness-web-six.vercel.app/)

## Meta Global AI Developer Hackathon — Push the Frontier

**Scope & Original Hackathon Work (Oct 26 – Nov 4, 2026):** During the event window, we engineered the durable, verifiable browser-check and fix loop; isolated Modal live-browser screencasting and human takeover; orchestration across Muse Spark 1.3, Muse Spark 1.3 Contributor, Muse Wonder 1.0, self-hosted Muse Glimmer 30B on Modal GPU, Muse Image 1.0, Muse Voice Transcribe, and SAM 3.1 `visual_segment_audit`; plus the multimodal Document Studio and approval-gated import of untrusted MCP skills. The surrounding workspace and agent scaffolding predated the event; these are the hackathon-built capabilities.

OpenHarness combines a coding and document agent loop with real browser checks, user takeover, voice notes, and visual evidence. The static Vercel SPA connects to the Modal control plane and isolated Modal sandbox hub; the optional Muse Glimmer GPU endpoint is discovered by the Modal app when deployed.

### Meta model and visual stack

| Model | Purpose | Integration path |
| --- | --- | --- |
| Muse Spark 1.3 | Primary agent reasoning | `packages/core/src/provider/profiles.ts`, `packages/server/src/server.ts` |
| Muse Wonder 1.0 | Document and creative subagent | `packages/server/src/subagents.ts` |
| Muse Glimmer 30B | Open weights on Modal GPU; optional, scale-to-zero | `deploy/modal/muse_glimmer_server.py`, `deploy/modal/web_server.py`, `packages/server/src/server.ts` |
| Muse Image 1.0 | Image generation and artifact creation | `packages/core/src/tools/catalog.ts` |
| Muse Voice Transcribe | Voice notes in composer and browser takeover | `packages/server/src/main.ts`, `packages/server/src/server.ts`, `src/components/voice-mic-button.tsx` |
| SAM 3.1 | Visual-region audit with annotated image proof | `packages/core/src/tools/catalog.ts`, `packages/sandboxd/artifact-worker.py` |

### Hackathon contribution ledger (Oct 26 – Nov 4, 2026)

| Contribution | Main modules |
| --- | --- |
| Durable browser checks, event evidence, and takeover-aware review | `packages/core/src/agent/verification.ts`, `packages/core/src/tools/catalog.ts`, `packages/sandboxd/browser-worker.mjs`, `packages/server/src/run-hooks.ts` |
| Isolated live browser, screenshots, and user control | `packages/sandboxd/src/browser-bridge.ts`, `packages/server/src/server.ts`, `src/components/live-browser.tsx` |
| Document Studio preview, extraction, conversion, and artifact viewer | `packages/sandboxd/artifact-worker.py`, `packages/sandboxd/src/server.ts`, `src/components/studio-canvas.tsx` |
| Meta model profiles, optional Modal GPU routing, and warmup | `packages/core/src/provider/profiles.ts`, `packages/server/src/subagents.ts`, `deploy/modal/muse_glimmer_server.py` |
| Muse Voice capture and transcription | `src/components/voice-mic-button.tsx`, `src/components/composer.tsx`, `src/components/live-browser.tsx`, `packages/server/src/main.ts` |
| Visual audit output and inline artifacts | `packages/core/src/tools/catalog.ts`, `packages/sandboxd/artifact-worker.py`, `src/components/parts/tool-card.tsx` |
| Judge showcase and model attribution | `src/components/empty-state.tsx`, `src/components/chat-header.tsx`, `src/components/parts/step-footer.tsx`, `src/components/parts/task-card.tsx` |
| Regression coverage for these paths | `tests/hackathon-regression-suite.test.ts`, `tests/browser-check-flow.test.ts`, `tests/token-reduction-agent-ui.test.ts` |

### Modal and Vercel deployment

```sh
python deploy/modal/build_sandbox_image.py
modal deploy deploy/modal/muse_glimmer_server.py
modal deploy deploy/modal/sandbox_server.py
modal deploy deploy/modal/web_server.py
vercel deploy --prod
```

Muse Glimmer deployment is optional: normal operation works with `MODEL_API_KEY` or another provider set in Admin Settings. Vercel hosts only the static SPA; the API and SSE streams run on Modal.

## Built During the Meta Global AI Developer Hackathon (Oct 26 – Nov 4, 2026)

- Agentic coding loop with Meta Muse Spark 1.3 and Muse Glimmer 30B, including browser screenshot vision input.
- Optional scale-to-zero self-hosted Muse Glimmer vLLM endpoint on Modal and isolated Modal sandboxes with HTTPS preview tunnels. The web deployment works with `MODEL_API_KEY` or any provider configured in Admin Settings without deploying a GPU service.
- Live browser screencasting with one-use, short-lived HMAC tickets, allowlisted WebSocket origins, and explicit human takeover/return control.
- Dockable canvas live view with takeover input, plus repeatable browser checks that run in an isolated page and feed failure evidence into the fix loop.
- Context budgets follow each model profile and explicit workspace limits; screenshot payloads receive bounded vision estimates, and `/compact` persists a summarized transcript.
- Standard deployment: `modal deploy deploy/modal/sandbox_server.py`; `modal deploy deploy/modal/web_server.py`; configure the `/v1/*` and `/health` Vercel rewrites; `vercel deploy --prod`. The Glimmer GPU server is optional; see [deploy/modal/README.md](deploy/modal/README.md) before deploying it.

## Architecture & Key Capabilities

- **Document Studio**: the sandbox image includes local Office/PDF conversion, common fonts, diagram tooling, and Python document libraries. Agents can generate offline-safe image assets, convert/extract documents, inspect PDF page previews and spreadsheet formula errors, import persistent skills, and download binary deliverables without UTF-8 corruption.
- **Artifact workspace**: sandbox document operations use structured preview/extract/convert/inspect endpoints with separate process streams, and newly written deliverables are surfaced as tool metadata in the StudioCanvas beside the chat.

- **Durable Resumable Agent Engine (`packages/core/src/agent`, `packages/core/src/infra`)**:
  - State machine (`planning | building | testing | fixing | reviewing | awaiting_permission | paused | completed | failed | cancelled | stuck`) executed by `DurableWorker` over `InProcessJobQueue` or SQL-backed `PostgresJobQueue`.
  - Local persistence (`LocalStateStore`) appends events to `events.jsonl` and writes snapshots via `atomicWriteFileSync` (with Windows `EPERM`/`EBUSY` retry). PostgreSQL persistence (`PostgresStateStore`, `PostgresJobQueue`) executes real parameterized SQL and fails closed unless `OPENHARNESS_POSTGRES=1` is enabled.
  - Both state-store adapters expose tenant-scoped schedule-record operations; PostgreSQL creates the `schedules` table through migration `003_schedules.sql`. `/v1/schedules` now persists through the active `StateStore`, so schedules survive a restart. See the frontier upgrade notes below for what still does not run.
- **Model-Agnostic Provider Layer (`packages/core/src/provider`)**:
  - Real `fetch` + `eventsource-parser` streaming SSE transport (`createHttpTransport`) for OpenAI-compatible `/chat/completions`, the OpenAI Responses API (`/responses`), and Anthropic `/messages` (`tool_use` content blocks), honoring `AbortSignal` cancellation and `Retry-After` headers.
  - Built-in capability profiles (`ModelProfile`), missing tool-call ID synthesis, malformed JSON argument repair, pythonic/XML text tool-call fallback parsing, and JSON schema validation.
- **MCP Client Manager (`packages/core/src/mcp/client.ts`)**:
  - Exports `McpClientManager` with in-process `filesystem`, `memory`, `sequential-thinking`, and `web-fetch` defaults; remote MCP servers can connect over HTTP, SSE, or stdio and discover tools through JSON-RPC `initialize` and `tools/list`.
  - `StandardToolRouter` registers discovered `mcp__<server>__<tool>` calls plus `mcp_list_servers`, `mcp_call_tool`, and `mcp_connect_server`. Remote results are marked untrusted, remote tools require policy approval, and built-in filesystem reads stay inside the workspace.
- **Workspace Runtimes & `oh-sandboxd` (`packages/core/src/sandbox`, `packages/sandboxd`)**:
  - `local`: Runs the in-process `oh-sandboxd` against the bound workspace with path checks for file tools and open network access. Without SRT, shell commands run as the server process user and can access paths outside the workspace; this runtime has no OS-level isolation. Use an OS-enforced runtime for untrusted work. `task` and `long_task` no longer require `allowUnsandboxedAutonomy` on `local`.
  - `srt-local` & `docker`: Use the managed daemon and retain filesystem policy, approvals, timeouts, and cancellation. Host binary preflight is disabled in the server; if OS enforcement is unavailable the workspace tools still run in process and `/v1/runtimes` reports `osEnforced: false`. Non-Modal runs default to open network access; Modal keeps its domain allowlist because the Modal adapter rejects open egress.
  - `modal`: Cloud microVM provider (`ModalSandboxProvider`) with two-phase `setup` → `agent` image caching, Modal `cidr_allowlist` / `block_network` egress enforcement, short-lived `connectToken` HTTPS transport (`HttpDaemonTransport`) with `x-oh-request-id` idempotency, AES-256-GCM encrypted session keys in `SandboxRecordStore`, `snapshotFilesystem` pause/resume preserving `handleId`, 23-hour rollover, and orphan reaping.
  - Optional pinned Modal hub (`deploy/modal/sandbox_server.py`) keeps `oh-sandboxd` behind one long-lived HTTPS web endpoint and stores deterministic tenant/session workspaces on the `openharness-workspaces` volume. Enable it with `OH_MODAL_SANDBOX_URL` and `OH_MODAL_SANDBOX_KEY`; the existing per-sandbox Modal provider remains the fallback when the URL is unset. Hub preview URLs proxy HTTP and WebSocket traffic under `/preview/<port>/`.
  - Browser live view/control uses the pinned hub WebSocket endpoint. Tickets expire quickly and are single-use; origins must be listed in `OH_LIVE_ALLOWED_ORIGINS`. The daemon offers session-local PostgreSQL, Redis, and SQLite through `service_start`, and `process_start.waitFor` waits for an HTTP endpoint before browser checks.
- **HTTP Server, Auth & Real Web Client (`packages/server`, `src/lib`)**:
  - HTTP server entry point (`packages/server/src/main.ts`) with fail-closed non-loopback auth guards (`loadServerConfig`), OIDC JWT verification, signed HTTP-only guest cookies for hosted public chat (separate tenant per browser), administrator-only settings and `/v1/admin/**` routes, server bearer tokens, and `PATCH /v1/sessions/:id` field allowlisting.
  - Web client (`src/lib/http-client.ts`) communicates with `/v1/*` and replays `/v1/events` SSE streams using `after` sequence cursors. The UI requires a configured provider and shows setup guidance instead of scripted sample prompts when no model is available. Offline mock transport remains for local development and evaluation.
  - Code mode is the default in the web app. Ask mode calls the configured model without provisioning a sandbox; Code mode uses the selected active runtime.
  - Chat attachments: use the composer `+` menu to select files or a folder, or drop files onto the composer. Uploads preserve folder paths, appear in the transcript, and are stored under tenant/session-scoped `dataDir/attachments`; each prompt accepts up to 100 files and 20 MB total, each file is limited to 20 MB, and each session stores up to 100 MB. Text and common images are passed as untrusted model context, PDFs are sent to Anthropic Messages models, and Code mode copies attached file bytes into the sandbox under `attachments/<group>/` for the agent to inspect. Protected credential paths such as `.env`, `.git`, and `.ssh` are rejected. Upload records are removed when the session is deleted.

## Frontier upgrade notes

Most of this was built from `openharness-frontier-upgrade-kit.zip`, adapted to this codebase rather than copied. None of it has been run against the real OpenAI, OpenRouter, Anthropic or Modal services; the tests use local mocks and stubs.

- **Prompt caching and context folding** (`packages/core/src/provider/prompt-cache.ts`, `packages/core/src/context/folding.ts`). Anthropic requests get up to four cache breakpoints, a stable tool order, and a volatile tail. `prompt_cache_key` is sent only to `api.openai.com`. Failed attempts can be folded into a summary and expanded again with `unfold_attempt`. `OH_ANTHROPIC_CACHE_TTL=1h` selects the longer Anthropic cache lifetime. Clearing old tool results still rewrites history, which lowers the cache hit rate on long runs. `TaskLocalSkillBuffer` exists but nothing feeds it yet.
- **Lazy sandbox boot.** A remote sandbox now starts when a tool first needs it, not when the run starts. A Modal boot failure therefore shows up at the first tool call. `OH_SANDBOX_BOOT=eager` restores the old behaviour, and `OH_MODAL_ISOLATION=per-run` uses one Modal sandbox per run instead of the pinned hub.
- **Persistent schedules.** `ScheduleManager` stores schedules through the `StateStore`, tenant-scoped, with the webhook secret encrypted at rest. Triggering a schedule (`POST /v1/schedules/:id/trigger`, and the GitHub issue workflow) starts a real run, so it spends model tokens. Cron expressions (five fields, UTC, `@hourly`/`@daily`-style aliases) now fire from a 30-second tick started with the server; `OH_SCHEDULER_TICK=off` disables it. A slot is claimed before its run starts, and slots missed by more than five minutes are skipped rather than replayed. Invalid cron is a 400. `POST /v1/schedules/:id/webhook` needs no session, only `X-OpenHarness-Timestamp` (Unix seconds, within 5 minutes) and `X-OpenHarness-Signature: sha256=<hex>`, where the digest is `HMAC-SHA256(secret, "<timestamp>.<raw body>")`; replays and bad signatures all get the same 401. The secret is write-only: `GET` returns `hasWebhookSecret`, and clients can no longer set `nextRunAt`, `lastRunAt` or `activeRunId`. The concurrency guard and tick loop are per process, so run the tick on one node (set `OH_SCHEDULER_TICK=off` on the others). Runs started by a schedule keep their `taintSources`.
- **Sign in with ChatGPT** (local, single user only). `npm run chatgpt-auth login|status|logout` runs an OAuth PKCE flow on a loopback port and stores tokens in `~/.config/openharness/chatgpt-auth.json` (mode 0600 on Linux and macOS, on Windows only the profile directory's permissions apply; override with `OH_CHATGPT_AUTH_FILE`). Models appear as `chatgpt/<slug>` and use the Responses API. It is refused in hosted mode, with OIDC enabled, on a non-loopback server, and for any tenant other than the service tenant. Shell commands on the `local` runtime run as the server's user and can read that file.
- **Connect OpenRouter.** Settings has a "Connect OpenRouter" button (`POST /v1/auth/openrouter/start` and `/exchange`). The key is stored encrypted as the account's private `openrouter` provider and is never returned to the browser. Hosted deployments need `OPENHARNESS_SECRET_KEY`. Private providers are now called with their real model name; before, the internal `guest_...` alias was sent upstream.
- **Responses API wire.** The API-key `gpt-5` profile, which used to answer "not implemented", now works through `openai-responses`.
- **Postgres and Redis event bus (opt-in).** With `DATABASE_URL` and `OPENHARNESS_POSTGRES=1` the server uses a `pg.Pool` (`OPENHARNESS_PG_POOL_MAX`, default 10), runs the migrations under an advisory lock at start, and keeps queued jobs in their own `run_jobs` table (migration `005`; before, saving a run erased its job). Jobs are claimed with a compare-and-set so two workers cannot take the same one. Adding `REDIS_URL` (or `OPENHARNESS_REDIS_URL`) plus `OPENHARNESS_REDIS=1` switches live events to `RedisEventBus`, and `OPENHARNESS_REDIS_CHANNEL` overrides the channel. Redis without Postgres is refused at start, because event sequence numbers must come from a shared database. With a distributed bus, SSE and replay fetch missing lower sequence numbers from the store before delivering a newer event. `tests/postgres-server.test.ts` starts two real server nodes on one Postgres and one Redis and checks shared sessions, runs, live events and sign-in state (it skips without `OH_TEST_DATABASE_URL` and `OH_TEST_REDIS_URL`; the `distributed` CI job provides both). It has not been run at scale or against managed Postgres/Redis, uploaded attachments still live on each node's disk, and the schedule tick is single-node, so treat this as a two-node-tested starting point rather than production-ready scaling.
- **`crates/openharness-sandboxd`** is an experimental, unwired Rust executor with Landlock confinement. It is not a replacement for `packages/sandboxd`; see its README.

New environment variables: `OH_ANTHROPIC_CACHE_TTL`, `OH_SANDBOX_BOOT`, `OH_MODAL_ISOLATION`, `OH_CHATGPT_AUTH_FILE`, `OH_SCHEDULER_TICK`, `OPENHARNESS_REDIS`, `OPENHARNESS_REDIS_URL`, `OPENHARNESS_REDIS_CHANNEL`, `OPENHARNESS_PG_POOL_MAX`, `OH_TEST_DATABASE_URL`, `OH_TEST_REDIS_URL`.

## Hosted Modal guest isolation

The hosted deployment uses signed per-browser guest tenants and limits guests to one active run and 20 runs per day by default, with a global cap of two when deployed through `deploy/modal/web_server.py` (`OH_MAX_ACTIVE_RUNS`). The pinned Modal hub receives only a dedicated `OH_MODAL_SANDBOX_KEY`, runs each Linux session shell under a distinct non-root UID, and keeps session workspace/home/tmp directories private. Store the key in `openharness-sandbox-key`; never attach the `openharness-server` secret to the hub. Rotate the key by updating its dedicated secret and redeploying both Modal apps. Hub sessions still share a network namespace, and public preview ports are unauthenticated. See [Modal deployment and security details](deploy/modal/README.md).

Guests can set a browser-local default model and add personal HTTPS OpenAI-compatible endpoints under Settings. Each endpoint and encrypted API key is stored under the signed guest tenant; responses reveal only whether a key exists. Hosted deployments must set a stable `OPENHARNESS_SECRET_KEY` in the server secret before guests can save provider credentials. These settings do not grant access to administrator provider configuration or secrets.

## Development, Building & Testing

```bash
# Typecheck frontend and backend workspaces
npm run typecheck
npm run typecheck:server

# Run the full test suite (Steps 1-10 + Phases A-L)
npm test

# Include the Postgres/Redis replay tests
OH_TEST_DATABASE_URL=postgres://... OH_TEST_REDIS_URL=redis://... npm test

# Experimental Rust executor
cargo test --manifest-path crates/openharness-sandboxd/Cargo.toml

# Sign in with ChatGPT (local use only)
npm run chatgpt-auth login

# Build the production Vite frontend bundle
npm run build

# Start the HTTP server (writes generated admin token to .openharness/admin-token in loopback mode)
npm run server

# Build the Modal sandbox base image (requires Modal Python SDK + credentials)
npm run modal:image
```
