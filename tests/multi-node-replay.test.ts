/**
 * Two instances sharing real PostgreSQL and Redis. Skipped unless both are provided:
 *   OH_TEST_DATABASE_URL=postgres://... OH_TEST_REDIS_URL=redis://... npm test
 *
 * This covers the state store, event bus, replay gateway and schedules. It does not cover running
 * the HTTP server or job queue on PostgreSQL, which is not supported yet (docs/SCALING.md).
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import {
  EventReplayGateway,
  PostgresStateStore,
  RedisEventBus,
  runPostgresMigrations,
  ScheduleManager,
} from "../packages/core/src/index.ts";

const databaseUrl = process.env.OH_TEST_DATABASE_URL;
const redisUrl = process.env.OH_TEST_REDIS_URL;
const skip = databaseUrl && redisUrl ? false : "set OH_TEST_DATABASE_URL and OH_TEST_REDIS_URL";

function createNode(channel: string) {
  const { Pool } = createRequire(import.meta.url)("pg");
  const pool = new Pool({ connectionString: databaseUrl });
  const store = new PostgresStateStore({ connectionString: databaseUrl!, pool });
  const bus = new RedisEventBus({ redisUrl, channel });
  return {
    pool,
    store,
    bus,
    async emit(tenantId: string, sessionId: string, label: string) {
      const envelope = await store.appendEvent(tenantId, sessionId, {
        type: "run.status",
        sessionId,
        status: "running",
        error: label,
      });
      bus.publish(envelope);
      return envelope;
    },
    async close() {
      await bus.close();
      await pool.end();
    },
  };
}

async function waitFor(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > deadline) assert.fail("timed out waiting for events");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("a client that moves from node A to node B misses nothing and sees nothing twice", { skip }, async () => {
  const run = crypto.randomUUID();
  const tenant = `tenant-${run}`;
  const session = `session-${run}`;
  const a = createNode(`oh-test-${run}`);
  const b = createNode(`oh-test-${run}`);
  try {
    await runPostgresMigrations(a.pool);
    await Promise.all([a.bus.ready(), b.bus.ready()]);

    const written: number[] = [];
    const emit = async (label: string) => written.push((await a.emit(tenant, session, label)).seq);

    const seenOnA: number[] = [];
    const leaveA = await new EventReplayGateway(a.store, a.bus).subscribeWithReplay(
      { tenantId: tenant, sessionId: session },
      (e) => seenOnA.push(e.seq),
    );
    for (const label of ["1", "2", "3"]) await emit(label);
    await waitFor(() => seenOnA.length === 3);
    leaveA();
    const cursor = seenOnA.at(-1)!;

    // Written while the client is disconnected, plus traffic that must never reach it.
    await emit("4");
    await a.emit(tenant, `${session}-other`, "other session");
    await a.emit(`${tenant}-other`, session, "other tenant");
    await emit("5");

    // Events 6 and 7 land after B has read history but before it goes live.
    let arrivedDuringReplay = 0;
    const racingStore = Object.create(b.store) as PostgresStateStore;
    racingStore.listEventsAfter = async (...args) => {
      const history = await b.store.listEventsAfter(...args);
      const probe = b.bus.subscribe({ tenantId: tenant, sessionId: session }, () => arrivedDuringReplay++);
      await emit("6");
      await emit("7");
      await waitFor(() => arrivedDuringReplay === 2);
      probe();
      return history;
    };

    const seenOnB: Array<{ seq: number; label?: string }> = [];
    const leaveB = await new EventReplayGateway(racingStore, b.bus).subscribeWithReplay(
      { tenantId: tenant, sessionId: session, afterSeq: cursor },
      (e) => seenOnB.push({ seq: e.seq, label: (e.event as { error?: string }).error }),
    );
    await emit("8");
    await waitFor(() => seenOnB.length >= 5);
    await new Promise((resolve) => setTimeout(resolve, 100)); // Let any duplicate arrive.
    leaveB();

    assert.deepEqual(seenOnB.map((e) => e.label), ["4", "5", "6", "7", "8"]);
    assert.deepEqual([...seenOnA, ...seenOnB.map((e) => e.seq)], written);
    // seq comes from one global sequence, so a single session's numbers can have gaps.
    assert.ok(written[4]! - written[3]! > 1);
  } finally {
    await a.close();
    await b.close();
  }
});

test("schedules written on one node are visible and tenant scoped on another", { skip }, async () => {
  const run = crypto.randomUUID();
  const tenant = `tenant-${run}`;
  const a = createNode(`oh-test-${run}`);
  const b = createNode(`oh-test-${run}`);
  try {
    await runPostgresMigrations(a.pool);
    const active = new Set<string>();
    const manager = (store: PostgresStateStore) =>
      new ScheduleManager({
        store,
        onEnqueueRun: async (req) => {
          active.add(req.runId);
          return { runId: req.runId, sessionId: `sess_${req.runId}` };
        },
        resolveRunStatus: async (_tenant, runId) => (active.has(runId) ? "running" : "completed"),
      });
    const onA = manager(a.store);
    const onB = manager(b.store);

    const created = await onA.create({
      tenantId: tenant,
      name: "n",
      mode: "task",
      agent: "assistant",
      prompt: "p",
      enabled: true,
      concurrency: 1,
    });
    assert.equal((await onB.get(created.id, tenant))?.name, "n");
    assert.equal(await onB.get(created.id, `${tenant}-other`), null);
    assert.ok((await onB.list()).some((s) => s.id === created.id));

    assert.equal((await onA.triggerSchedule(created.id, "w", { tenantId: tenant })).triggered, true);
    assert.equal((await onB.triggerSchedule(created.id, "w", { tenantId: tenant })).triggered, false);

    assert.equal(await onB.delete(created.id, tenant), true);
    assert.equal(await onA.get(created.id, tenant), null);
  } finally {
    await a.close();
    await b.close();
  }
});
