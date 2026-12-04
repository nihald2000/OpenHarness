/**
 * Two OpenHarnessServer instances on one real PostgreSQL and one real Redis. Skipped unless both are provided:
 *   OH_TEST_DATABASE_URL=postgres://... OH_TEST_REDIS_URL=redis://... npm test
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJobQueue, PostgresJobQueue, runPostgresMigrations } from "../packages/core/src/index.ts";
import { createHttpServer } from "../packages/server/src/main.ts";
import { OpenHarnessServer } from "../packages/server/src/server.ts";

const databaseUrl = process.env.OH_TEST_DATABASE_URL;
const redisUrl = process.env.OH_TEST_REDIS_URL;
const skip = databaseUrl && redisUrl ? false : "set OH_TEST_DATABASE_URL and OH_TEST_REDIS_URL";

const tmp = (label: string) => fs.mkdtempSync(path.join(os.tmpdir(), `oh-${label}-`));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(read: () => Promise<T | undefined | false> | T | undefined | false, what: string): Promise<T> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const value = await read();
    if (value) return value;
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await sleep(25);
  }
}

function pgPool() {
  const { Pool } = createRequire(import.meta.url)("pg");
  return new Pool({ connectionString: databaseUrl, max: 4 });
}

test("two server nodes share sessions, runs, live events and sign-in state", { skip }, async () => {
  const saved = {
    pg: process.env.OPENHARNESS_POSTGRES,
    redis: process.env.OPENHARNESS_REDIS,
    channel: process.env.OPENHARNESS_REDIS_CHANNEL,
    key: process.env.OPENHARNESS_SECRET_KEY,
    fetch: globalThis.fetch,
  };
  process.env.OPENHARNESS_POSTGRES = "1";
  process.env.OPENHARNESS_REDIS = "1";
  process.env.OPENHARNESS_REDIS_CHANNEL = `oh-test-${crypto.randomUUID()}`;
  process.env.OPENHARNESS_SECRET_KEY = crypto.randomBytes(32).toString("hex"); // Nodes must share one key.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    if (String(input) === "https://openrouter.ai/api/v1/auth/keys") return Response.json({ key: "sk-or-two-node-key" });
    return realFetch(input, init);
  }) as typeof fetch;

  const make = () => new OpenHarnessServer({ dataDir: tmp("pg-data"), workspaceRoot: tmp("pg-ws"), databaseUrl, redisUrl });
  const a = make();
  const b = make();
  const probe = pgPool();
  const httpB = createHttpServer(b);
  try {
    await Promise.all([a.init(), b.init()]); // Concurrent migrations must not collide.
    await Promise.all([a.init(), b.init()]); // And a second call is a no-op.

    // State written on A is visible on B.
    const created = await a.handleRequest("POST", "/v1/sessions", {}, { title: "shared" });
    const sessionId = (created.body as { id: string }).id;
    const onB = await b.handleRequest("GET", `/v1/sessions/${sessionId}`, {});
    assert.equal(onB.status, 200);

    // A client streaming from B sees what A produces, live and in order.
    await new Promise<void>((resolve) => httpB.listen(0, "127.0.0.1", resolve));
    const { port } = httpB.address() as { port: number };
    const seqs: number[] = [];
    const types: string[] = [];
    let buffered = "";
    const stream = http.get({ host: "127.0.0.1", port, path: `/v1/events?sessionId=${sessionId}&after=0` }, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        buffered += chunk;
        const frames = buffered.split("\n\n");
        buffered = frames.pop() ?? "";
        for (const frame of frames) {
          const id = /^id: (\d+)$/m.exec(frame)?.[1];
          const data = /^data: (.*)$/m.exec(frame)?.[1];
          if (id) seqs.push(Number(id));
          if (data) types.push((JSON.parse(data) as { type: string }).type);
        }
      });
    });
    await sleep(300);
    const before = seqs.length;

    const prompt = await a.handleRequest("POST", `/v1/sessions/${sessionId}/prompt`, {}, { text: "Say hello", mode: "chat" });
    assert.ok(prompt.status < 300, JSON.stringify(prompt.body));
    const runId = (prompt.body as { runId: string }).runId;
    await until(() => types.includes("message.updated") && seqs.length - before >= 2, "events on node B");
    await sleep(300);
    stream.destroy();
    const live = seqs.slice(before);
    assert.deepEqual(live, [...live].sort((x, y) => x - y), "events arrive in sequence order");
    assert.equal(new Set(live).size, live.length, "no event is delivered twice");

    // The synchronous path queued a job. It sits in run_jobs and was not overwritten by the run record.
    const job = await probe.query("SELECT phase, payload FROM run_jobs WHERE run_id = $1", [runId]);
    assert.equal(job.rows.length, 1);
    assert.equal(job.rows[0].phase, "completed");
    assert.equal(job.rows[0].payload.id, `job_${runId}`);

    // The asynchronous path is a durable run, visible from the other node, and does not touch run_jobs.
    const queued = await a.handleRequest("POST", `/v1/sessions/${sessionId}/prompt`, {}, { text: "And again", mode: "chat", async: true });
    assert.equal(queued.status, 202, JSON.stringify(queued.body));
    const asyncRunId = (queued.body as { runId: string }).runId;
    await until(async () => {
      const run = await b.handleRequest("GET", `/v1/runs/${asyncRunId}`, {});
      return run.status === 200 && ["completed", "failed"].includes((run.body as { phase: string }).phase);
    }, "the async run to finish, as seen from node B");
    const stored = await probe.query("SELECT payload FROM runs WHERE run_id = $1", [asyncRunId]);
    assert.equal(stored.rows[0].payload.id, asyncRunId, "the runs table holds the run record");
    assert.equal((await probe.query("SELECT 1 FROM run_jobs WHERE run_id = $1", [asyncRunId])).rows.length, 0);

    // OpenRouter sign-in begun on one node can be finished on the other: the pending state is in the database.
    const started = await a.handleRequest("POST", "/v1/auth/openrouter/start", {}, { callbackUrl: "https://app.example/settings" });
    const state = new URL((started.body as { authorizeUrl: string }).authorizeUrl).searchParams.get("state");
    const finished = await b.handleRequest("POST", "/v1/auth/openrouter/exchange", {}, { code: "code", state });
    assert.equal(finished.status, 200, JSON.stringify(finished.body));
    const providers = await a.handleRequest("GET", "/v1/user/providers", {});
    assert.ok((providers.body as Array<{ id: string }>).some((p) => p.id === "openrouter"));
    assert.ok(!JSON.stringify(finished.body).includes("sk-or-two-node-key"));
  } finally {
    globalThis.fetch = saved.fetch;
    for (const [name, value] of [
      ["OPENHARNESS_POSTGRES", saved.pg],
      ["OPENHARNESS_REDIS", saved.redis],
      ["OPENHARNESS_REDIS_CHANNEL", saved.channel],
      ["OPENHARNESS_SECRET_KEY", saved.key],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    httpB.close();
    await a.stop();
    await b.stop();
    await probe.end();
  }
});

test("two workers racing for one queued job cannot both claim it", { skip }, async () => {
  const pool = pgPool();
  try {
    await runPostgresMigrations(pool);
    const tenantId = `tenant-${crypto.randomUUID()}`;
    const queues = [0, 1].map(() => new PostgresJobQueue({ connectionString: databaseUrl!, pool }));
    const runId = `run_${crypto.randomUUID()}`;
    await queues[0]!.enqueue({ id: `job_${runId}`, runId, sessionId: "s", tenantId, prompt: "p", agent: "a", model: "m", mode: "chat" });

    const attempts = await Promise.all(
      Array.from({ length: 12 }, (_, i) => queues[i % 2]!.claim(`worker-${i}`)),
    );
    const mine = attempts.filter((job) => job?.runId === runId);
    assert.equal(mine.length, 1, `claimed by ${mine.length} workers`);
    const stored = await queues[0]!.getJob(`job_${runId}`);
    assert.equal(stored?.status, "claimed");
    assert.equal(stored?.fenceToken, 2);
    assert.ok(createJobQueue({ databaseUrl, pool }) instanceof PostgresJobQueue);
  } finally {
    await pool.end();
  }
});

test("Postgres and Redis stay off unless asked for, and refuse unsafe combinations", async () => {
  const saved = { pg: process.env.OPENHARNESS_POSTGRES, redis: process.env.OPENHARNESS_REDIS };
  try {
    delete process.env.OPENHARNESS_POSTGRES;
    delete process.env.OPENHARNESS_REDIS;
    assert.throws(
      () => new OpenHarnessServer({ dataDir: tmp("cfg"), workspaceRoot: tmp("cfg-ws"), databaseUrl: "postgres://nowhere/db" }),
      /OPENHARNESS_POSTGRES=1/,
    );
    // Redis without the opt-in is ignored: the server stays on its in-process bus.
    const local = new OpenHarnessServer({ dataDir: tmp("cfg2"), workspaceRoot: tmp("cfg2-ws"), redisUrl: "redis://127.0.0.1:1" });
    assert.equal((local.eventBus as { distributed?: boolean }).distributed, undefined);
    await local.stop();

    process.env.OPENHARNESS_REDIS = "1";
    assert.throws(
      () => new OpenHarnessServer({ dataDir: tmp("cfg3"), workspaceRoot: tmp("cfg3-ws"), redisUrl: "redis://127.0.0.1:1" }),
      /shared database/,
    );
  } finally {
    for (const [name, value] of [["OPENHARNESS_POSTGRES", saved.pg], ["OPENHARNESS_REDIS", saved.redis]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
