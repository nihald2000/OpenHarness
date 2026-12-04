/** ChatGPT sign-in and the Responses wire against a local stand-in. OpenAI itself is not contacted. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  classifyProviderError,
  createHttpTransport,
  resolveModelProfile,
  toResponsesRequest,
} from "../packages/core/src/index.ts";
import { ChatGptAuth } from "../packages/server/src/auth/chatgpt-oauth.ts";
import { OpenHarnessServer } from "../packages/server/src/server.ts";

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "oh-siwc-"));
const sse = (events: unknown[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");

async function mockOpenAi() {
  const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const mock = {
    requests: [] as Array<{ route: string; auth?: string; body: any }>,
    nonce: "",
    challenge: "",
    refreshError: "",
    expiresIn: 3600,
    tokenCounter: 0,
    badSignature: false,
    responses: [] as Array<{ status: number; body: string }>,
    base: "",
    close: () => {},
  };
  const idToken = () => {
    const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const signed = `${encode({ alg: "RS256", kid: "k1" })}.${encode({
      iss: mock.base,
      aud: "client-issued",
      sub: "user-1",
      email: "owner@example.com",
      nonce: mock.nonce,
      exp: Math.floor(Date.now() / 1000) + 600,
    })}`;
    const signer = mock.badSignature ? crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }) : keys;
    return `${signed}.${crypto.sign("sha256", Buffer.from(signed), signer.privateKey).toString("base64url")}`;
  };

  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const route = new URL(req.url!, mock.base).pathname;
    const form = req.headers["content-type"]?.includes("x-www-form-urlencoded");
    const body: any = !raw ? undefined : form ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
    mock.requests.push({ route, auth: req.headers.authorization, body });
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };

    if (route === "/.well-known/openid-configuration") {
      return json(200, { issuer: mock.base, jwks_uri: `${mock.base}/jwks`, revocation_endpoint: `${mock.base}/revoke` });
    }
    if (route === "/jwks") return json(200, { keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "k1" }] });
    if (route === "/revoke") return json(200, {});
    if (route === "/token") {
      if (body.grant_type === "refresh_token" && mock.refreshError) return json(400, { error: mock.refreshError });
      if (body.grant_type === "authorization_code") {
        const challenge = crypto.createHash("sha256").update(body.code_verifier).digest("base64url");
        if (challenge !== mock.challenge) return json(400, { error: "invalid_grant" });
      }
      mock.tokenCounter++;
      return json(200, {
        access_token: `access-${mock.tokenCounter}`,
        refresh_token: `refresh-${mock.tokenCounter}`,
        expires_in: mock.expiresIn,
        scope: "openid offline_access chatgpt.tokens.use.direct",
        id_token: idToken(),
      });
    }
    if (route === "/v1/models") {
      return json(200, {
        models: [
          { slug: "plan-model", display_name: "Plan Model", visibility: "list" },
          { slug: "internal", display_name: "Hidden", visibility: "hide" },
        ],
      });
    }
    if (route === "/v1/responses") {
      const next = mock.responses.shift() ?? { status: 500, body: "{}" };
      res.writeHead(next.status, { "content-type": next.status === 200 ? "text/event-stream" : "application/json" });
      return res.end(next.body);
    }
    json(404, {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  mock.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  mock.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return mock;
}

type Mock = Awaited<ReturnType<typeof mockOpenAi>>;

const authFor = (mock: Mock, file = path.join(temp(), "auth", "chatgpt.json")) =>
  new ChatGptAuth({
    file,
    endpoints: {
      authorizeUrl: `${mock.base}/authorize`,
      tokenUrl: `${mock.base}/token`,
      discoveryUrl: `${mock.base}/.well-known/openid-configuration`,
      apiBaseUrl: `${mock.base}/v1`,
    },
  });

/** Plays the browser: checks the authorize URL and calls the loopback redirect. */
async function signIn(mock: Mock, auth: ChatGptAuth, issued: string | null = "client-issued") {
  const seen: { url?: URL; strayStatus?: number } = {};
  let browser: Promise<void> = Promise.resolve();
  const login = auth.login({
    timeoutMs: 5_000,
    openUrl: (value) => {
      const url = new URL(value);
      seen.url = url;
      mock.nonce = url.searchParams.get("nonce")!;
      mock.challenge = url.searchParams.get("code_challenge")!;
      browser = (async () => {
        const redirect = url.searchParams.get("redirect_uri")!;
        seen.strayStatus = (await fetch(`${redirect}?state=wrong&code=stolen`)).status;
        const query = new URLSearchParams({ state: url.searchParams.get("state")!, code: "code-1" });
        if (issued) query.set("client_id", issued);
        await fetch(`${redirect}?${query}`);
      })();
    },
  });
  try {
    return { status: await login, seen };
  } finally {
    await browser;
  }
}

test("first sign-in registers a client, verifies the ID token and stores it privately", async () => {
  const mock = await mockOpenAi();
  try {
    const auth = authFor(mock);
    const { status, seen } = await signIn(mock, auth);
    const params = seen.url!.searchParams;
    assert.equal(params.get("client_id"), "dynamic_agent_client");
    assert.equal(params.get("agent_name_hint"), "OpenHarness");
    assert.equal(params.get("code_challenge_method"), "S256");
    assert.match(params.get("ext_agent_host_id")!, /^urn:uuid:/);
    assert.match(params.get("redirect_uri")!, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    assert.equal(seen.strayStatus, 400, "a callback with the wrong state must be ignored");
    assert.deepEqual(status, {
      signedIn: true,
      planUsage: true,
      email: "owner@example.com",
      models: [{ slug: "plan-model", name: "Plan Model" }],
    });
    // Windows has no POSIX modes (files report 0o666); there the profile directory's ACL is the protection.
    if (process.platform !== "win32") assert.equal(fs.statSync(auth.file).mode & 0o777, 0o600);

    const again = await signIn(mock, auth, null);
    assert.equal(again.seen.url!.searchParams.get("client_id"), "client-issued");
    assert.equal(again.seen.url!.searchParams.get("agent_name_hint"), null);
    assert.equal(again.seen.url!.searchParams.get("ext_agent_host_id"), params.get("ext_agent_host_id"));
  } finally {
    mock.close();
  }
});

test("sign-in rejects a forged ID token and an incomplete registration", async () => {
  const mock = await mockOpenAi();
  try {
    mock.badSignature = true;
    const auth = authFor(mock);
    await assert.rejects(signIn(mock, auth), /signature/);
    assert.equal(auth.status().signedIn, false);
    mock.badSignature = false;
    await assert.rejects(signIn(mock, authFor(mock), null), /no client ID/);
  } finally {
    mock.close();
  }
});

test("refresh happens once for concurrent callers, and a dead refresh token signs out", async () => {
  const mock = await mockOpenAi();
  try {
    mock.expiresIn = 30; // Inside the refresh margin.
    const auth = authFor(mock);
    await signIn(mock, auth);
    const secondProcess = authFor(mock, auth.file);
    mock.expiresIn = 3600;
    const before = mock.tokenCounter;
    const tokens = await Promise.all([auth.getAccessToken(), auth.getAccessToken(), secondProcess.getAccessToken()]);
    assert.equal(mock.tokenCounter, before + 1);
    assert.equal(new Set(tokens).size, 1);

    mock.expiresIn = 30;
    await signIn(mock, auth, null);
    mock.refreshError = "invalid_grant";
    await assert.rejects(auth.getAccessToken(), /no longer valid/);
    assert.equal(auth.status().signedIn, false);
    assert.ok(!fs.readFileSync(auth.file, "utf8").includes("refresh-"));
  } finally {
    mock.close();
  }
});

test("logout revokes the refresh token and keeps the registration", async () => {
  const mock = await mockOpenAi();
  try {
    const auth = authFor(mock);
    await signIn(mock, auth);
    assert.deepEqual(await auth.logout(), { revoked: true });
    const revoke = mock.requests.find((r) => r.route === "/revoke")!;
    assert.equal(revoke.body.token, "refresh-1");
    assert.equal(revoke.body.client_id, "client-issued");
    const saved = JSON.parse(fs.readFileSync(auth.file, "utf8"));
    assert.equal(saved.clientId, "client-issued");
    assert.equal(saved.accessToken, undefined);
    await assert.rejects(auth.getAccessToken(), /Not signed in/);
  } finally {
    mock.close();
  }
});

test("a run on a plan model calls the Responses API, uses a tool and finishes", async () => {
  const mock = await mockOpenAi();
  const root = temp();
  fs.writeFileSync(path.join(root, "note.txt"), "the-file-content");
  const server = new OpenHarnessServer({ dataDir: path.join(temp(), "data"), workspaceRoot: root, authMode: "open" });
  try {
    const auth = authFor(mock);
    await signIn(mock, auth);
    server.chatgptAuth = auth;

    const models = (await server.handleRequest("GET", "/v1/models", {})).body as Array<{ id: string }>;
    assert.ok(models.some((m) => m.id === "chatgpt/plan-model"));

    mock.responses = [
      {
        status: 200,
        body: sse([
          {
            type: "response.output_item.done",
            item: { type: "function_call", call_id: "call_1", name: "read_file", namespace: "openharness", arguments: '{"path":"note.txt"}' },
          },
          { type: "response.completed", response: { usage: { input_tokens: 100, output_tokens: 5 } } },
        ]),
      },
      {
        status: 200,
        body: sse([
          { type: "response.output_text.delta", delta: "All done." },
          { type: "response.completed", response: { usage: { input_tokens: 130, output_tokens: 3, input_tokens_details: { cached_tokens: 100 } } } },
        ]),
      },
    ];
    const session = await server.handleRequest("POST", "/v1/sessions", {}, { title: "t", model: "chatgpt/plan-model" });
    const id = (session.body as { id: string }).id;
    const reply = await server.handleRequest("POST", `/v1/sessions/${id}/prompt`, {}, { text: "read the note", mode: "chat" });
    assert.ok(reply.status < 300, JSON.stringify(reply.body));

    const calls = mock.requests.filter((r) => r.route === "/v1/responses");
    assert.equal(calls.length, 2, JSON.stringify(reply.body));
    const [first, second] = calls;
    assert.equal(first!.auth, "Bearer access-1");
    assert.equal(first!.body.model, "plan-model");
    assert.equal(first!.body.store, false);
    assert.equal(first!.body.stream, true);
    assert.equal(first!.body.max_output_tokens, undefined);
    assert.equal(first!.body.tools[0].type, "namespace");
    assert.ok(first!.body.tools[0].tools.some((t: any) => t.name === "read_file"));
    assert.ok(first!.body.instructions.length > 0);
    assert.ok(first!.body.input.every((item: any) => item.role !== "system"));
    const call = second!.body.input.find((item: any) => item.type === "function_call");
    const output = second!.body.input.find((item: any) => item.type === "function_call_output");
    assert.equal(call.namespace, "openharness");
    assert.equal(call.id, undefined);
    assert.equal(output.call_id, call.call_id);
    assert.match(output.output, /the-file-content/);

    const messages = await server.deps.stateStore.getMessages("default", id);
    assert.ok(JSON.stringify(messages).includes("All done."));
    assert.ok(!JSON.stringify(messages).includes("access-1"));
  } finally {
    await server.stop();
    mock.close();
  }
});

test("an exhausted plan limit is not retried", async () => {
  const mock = await mockOpenAi();
  try {
    const transport = createHttpTransport(async () => ({ baseUrl: `${mock.base}/v1`, apiKey: "t", subscription: true }));
    const profile = resolveModelProfile("chatgpt/plan-model");
    const payload = { model: "chatgpt/plan-model", stream: true, messages: [{ role: "user", content: "hi" }] };
    const limit = { error: { code: "subscription_sharing_usage_limit_exceeded", message: "limit reached" } };
    mock.responses = [{ status: 429, body: JSON.stringify(limit) }];
    await assert.rejects(transport(payload, profile), (error) => {
      assert.equal(classifyProviderError(error).category, "terminal");
      return true;
    });
    assert.equal(mock.requests.length, 1);

    mock.responses = [{ status: 200, body: sse([{ type: "response.failed", response: limit }]) }];
    await assert.rejects(transport(payload, profile), (error) => classifyProviderError(error).category === "terminal");

    mock.responses = [{ status: 200, body: sse([{ type: "response.output_text.delta", delta: "partial" }]) }];
    await assert.rejects(transport(payload, profile), /before response\.completed/);
  } finally {
    mock.close();
  }
});

test("API-key use of the Responses wire keeps plain tools and the output cap", () => {
  const body = toResponsesRequest({
    model: "gpt-5",
    max_completion_tokens: 500,
    messages: [{ role: "system", content: "s" }, { role: "user", content: [{ type: "image_url", image_url: { url: "data:x" } }] }],
    tools: [{ type: "function", function: { name: "f", description: "d", parameters: { type: "object" }, strict: true } }],
  });
  assert.equal(body.max_output_tokens, 500);
  assert.equal(body.tools[0].type, "function");
  assert.equal(body.tools[0].strict, false);
  assert.deepEqual(body.input[0].content, [{ type: "input_image", image_url: "data:x" }]);
});

test("plan models are refused on a hosted or shared server, before the credential is touched", async () => {
  const shared = [
    { loopback: false },
    { isolateSessions: true },
    { oidc: { issuer: "https://idp.example", audience: "oh", hs256Secret: "x".repeat(32) } },
  ];
  for (const config of shared) {
    const server = new OpenHarnessServer({ dataDir: path.join(temp(), "data"), workspaceRoot: temp(), authMode: "open", ...config } as never);
    let touched = false;
    server.chatgptAuth = {
      status: () => ((touched = true), { signedIn: true, planUsage: true, models: [{ slug: "m", name: "m" }] }),
      getAccessToken: async () => ((touched = true), "secret"),
      endpoints: {},
    } as never;
    const listed = await server.handleRequest("GET", "/v1/models", {});
    assert.ok(!JSON.stringify(listed.body).includes("chatgpt/"));
    await assert.rejects(
      server.deps.provider.generateTurn({
        sessionId: "s", runId: "r", tenantId: "default", model: "chatgpt/m", systemPrompt: "s", messages: [], tools: [],
      } as never),
      /single-user/,
    );
    assert.equal(touched, false, JSON.stringify(config));
    await server.stop();
  }
});
