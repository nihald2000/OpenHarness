/** OpenRouter connect against a stubbed fetch. OpenRouter itself is not contacted. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OpenHarnessServer } from "../packages/server/src/server.ts";

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "oh-openrouter-"));

test("connecting stores an encrypted key and private models are called by their real name", async () => {
  const realFetch = globalThis.fetch;
  const calls: Array<{ url: string; auth?: string; body: any }> = [];
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://openrouter.ai/")) return realFetch(input, init);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, auth: headers.authorization, body: JSON.parse(String(init?.body)) });
    if (url.endsWith("/auth/keys")) return Response.json({ key: "sk-or-secret-key" });
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: "Hi from the router." } }] })}\n\ndata: [DONE]\n\n`,
      { headers: { "content-type": "text/event-stream" } },
    );
  }) as typeof fetch;

  const dataDir = path.join(temp(), "data");
  const server = new OpenHarnessServer({ dataDir, workspaceRoot: temp(), authMode: "open" });
  try {
    const post = (url: string, body: Record<string, unknown>) => server.handleRequest("POST", url, {}, body);

    for (const callbackUrl of ["http://evil.example/cb", "javascript:alert(1)", undefined]) {
      assert.equal((await post("/v1/auth/openrouter/start", { callbackUrl })).status, 400);
    }
    const started = await post("/v1/auth/openrouter/start", { callbackUrl: "http://localhost:3000/settings" });
    assert.equal(started.status, 200);
    const authorize = new URL((started.body as { authorizeUrl: string }).authorizeUrl);
    assert.equal(authorize.origin + authorize.pathname, "https://openrouter.ai/auth");
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
    const state = authorize.searchParams.get("state")!;

    assert.equal((await post("/v1/auth/openrouter/exchange", { code: "c", state: "forged" })).status, 400);
    assert.equal(calls.length, 0, "a forged state must not reach OpenRouter");

    const done = await post("/v1/auth/openrouter/exchange", { code: "c", state });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.ok(!JSON.stringify(done.body).includes("sk-or-secret-key"));
    const challenge = crypto.createHash("sha256").update(calls[0]!.body.code_verifier).digest("base64url");
    assert.equal(challenge, authorize.searchParams.get("code_challenge"));
    assert.ok(!fs.readFileSync(path.join(dataDir, "state.json"), "utf8").includes("sk-or-secret-key"));
    assert.equal((await post("/v1/auth/openrouter/exchange", { code: "c", state })).status, 400, "state is single use");

    const models = (await server.handleRequest("GET", "/v1/models", {})).body as Array<{ id: string; provider: string }>;
    const model = models.find((m) => m.provider === "OpenRouter")!;
    assert.ok(model, JSON.stringify(models));
    const session = await post("/v1/sessions", { title: "t", model: model.id });
    const id = (session.body as { id: string }).id;
    const reply = await post(`/v1/sessions/${id}/prompt`, { text: "hi", mode: "chat" });
    assert.ok(reply.status < 300, JSON.stringify(reply.body));
    const completion = calls.find((c) => c.url.endsWith("/chat/completions"))!;
    assert.equal(completion.body.model, "openrouter/auto");
    assert.equal(completion.auth, "Bearer sk-or-secret-key");
  } finally {
    globalThis.fetch = realFetch;
    await server.stop();
  }
});
