import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { EventReplayGateway, InProcessEventBus, LocalStateStore } from "../packages/core/src/index.ts";
import type { EventEnvelope } from "../packages/core/src/index.ts";
import type { OpenHarnessEvent } from "@openharness/sdk";
import { createHttpServer } from "../packages/server/src/main.ts";
import { OpenHarnessServer } from "../packages/server/src/server.ts";

const tmp = (label: string) => fs.mkdtempSync(path.join(os.tmpdir(), `oh-${label}-`));
const note = (text: string): OpenHarnessEvent => ({ type: "run.error", sessionId: "s", message: text });
const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

/** Writes N events to the store and returns them, without publishing anything. */
async function persist(store: LocalStateStore, tenant: string, session: string, labels: string[]): Promise<EventEnvelope[]> {
  const out: EventEnvelope[] = [];
  for (const label of labels) out.push(await store.appendEvent(tenant, session, note(label)));
  return out;
}

test("replay gateway: an older event that arrives after a newer one is delivered first, not dropped", async () => {
  for (const distributed of [true, false]) {
    const store = new LocalStateStore({ dataDir: tmp("ord-gw") });
    const bus = new InProcessEventBus();
    (bus as { distributed?: boolean }).distributed = distributed;
    const seen: number[] = [];
    const leave = await new EventReplayGateway(store, bus).subscribeWithReplay({ tenantId: "t", sessionId: "s" }, (e) => seen.push(e.seq));
    const [a, b, c] = await persist(store, "t", "s", ["a", "b", "c"]);
    bus.publish(c!); // Newest first: what a second node's publish can do.
    bus.publish(a!);
    bus.publish(b!);
    await settle();
    leave();
    if (distributed) assert.deepEqual(seen, [a!.seq, b!.seq, c!.seq], "in order, nothing lost");
    else assert.deepEqual(seen, [c!.seq], "a single-process bus keeps the old behaviour");
  }
});

test("SSE stream: with a distributed bus, late lower sequence numbers are still sent, in order", async () => {
  const app = new OpenHarnessServer({ dataDir: tmp("ord-sse"), workspaceRoot: tmp("ord-ws") });
  (app.eventBus as { distributed?: boolean }).distributed = true;
  const server = createHttpServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const tenant = "default";
  try {
    const session = await app.handleRequest("POST", "/v1/sessions", {}, { title: "ordering" });
    const sessionId = (session.body as { id: string }).id;
    const received: number[] = [];
    let buffer = "";
    const req = http.get({ host: "127.0.0.1", port, path: `/v1/events?sessionId=${sessionId}&after=0` }, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        buffer += chunk;
        for (const m of buffer.matchAll(/^id: (\d+)$/gm)) {
          const seq = Number(m[1]);
          if (!received.includes(seq)) received.push(seq);
        }
      });
    });
    await settle(300);
    const start = received.length;
    const events = await persist(app.stateStore as LocalStateStore, tenant, sessionId, ["one", "two", "three", "four"]);
    const [one, two, three, four] = events;
    app.eventBus.publish(four!);
    app.eventBus.publish(one!);
    app.eventBus.publish(three!);
    app.eventBus.publish(two!);
    await settle(400);
    req.destroy();
    assert.deepEqual(received.slice(start), [one, two, three, four].map((e) => e!.seq));
  } finally {
    server.close();
    await app.stop();
  }
});
