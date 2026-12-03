import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Message } from "@openharness/sdk";
import {
  buildPromptCacheKey,
  buildProviderWirePayload,
  buildAttemptDetail,
  computeCacheHitRate,
  createHttpTransport,
  createInitialRunState,
  LayeredContextManager,
  MAX_ATTEMPT_DETAIL_CHARS,
  resolveModelProfile,
  StandardToolRouter,
  TaskLocalSkillBuffer,
} from "@openharness/core";

const user = (id: string, text: string, extra: Partial<Message["info"]> = {}, synthetic = false): Message => ({
  info: { id, role: "user", ...extra },
  createdAt: 1,
  parts: [{ type: "text", text, synthetic }],
});

const toolTurn = (id: string): Message => ({
  info: { id, role: "assistant" },
  createdAt: 2,
  parts: [{ type: "tool", tool: "read_file", callId: `c_${id}`, state: "completed", input: { path: "a" }, output: "A" }],
});

const request = (model: string, messages: Message[], volatileContext?: string) => ({
  runId: "r",
  sessionId: "s",
  tenantId: "tenant-secret-name",
  model,
  systemPrompt: "STABLE",
  volatileContext,
  messages,
  tools: [
    { name: "write_file", description: "w", parameters: { type: "object" } },
    { name: "read_file", description: "r", parameters: { type: "object" } },
  ],
});

const blocks = (message: Record<string, unknown>) => message.content as Array<Record<string, unknown>>;

test("anthropic: tools are ordered and the rolling breakpoint stays before per-request content", () => {
  const profile = resolveModelProfile("claude-sonnet-4");
  const history = [user("u1", "do it"), toolTurn("a1")];
  const recitation = user("recite", "reminder", { summary: true }, true);
  const wire = buildProviderWirePayload(request("claude-sonnet-4", [...history, recitation], "## Current Plan: p"), profile);

  assert.deepEqual(wire.tools!.map((t) => t.name), ["read_file", "write_file"]);
  assert.equal((wire.system as Array<{ text: string }>)[0]!.text, "STABLE");

  const last = wire.messages!.at(-1)!;
  const content = blocks(last);
  assert.deepEqual(content[0]!.cache_control, { type: "ephemeral" }, "breakpoint on the persisted tool_result");
  assert.equal(content[0]!.type, "tool_result");
  assert.equal(content.slice(1).some((b) => "cache_control" in b), false, "ephemeral and volatile blocks are uncached");
  assert.match(String(content.at(-1)!.text), /<runtime_context>\n## Current Plan: p/);
  assert.equal(wire.messages!.some((m) => "cache_control" in m), false);

  // Next turn: everything up to the previous breakpoint is byte-identical.
  const next = buildProviderWirePayload(request("claude-sonnet-4", [...history, toolTurn("a2")], "## Current Plan: changed"), profile);
  const strip = (v: unknown) => JSON.stringify(v, (k, x) => (k === "cache_control" ? undefined : x));
  assert.equal(strip(next.messages!.slice(0, 2)), strip(wire.messages!.slice(0, 2)));
  assert.equal(strip(blocks(next.messages![2]!)[0]), strip(content[0]));
  const marks = JSON.stringify(next).match(/cache_control/g)!.length;
  assert.ok(marks <= 4, `Anthropic allows at most 4 breakpoints, got ${marks}`);
});

test("openai gets a hashed cache key and a trailing context message; non-caching models are unchanged", () => {
  const openai = buildProviderWirePayload(request("gpt-4o", [user("u1", "hi")], "VOLATILE"), resolveModelProfile("gpt-4o"));
  assert.equal(openai.prompt_cache_key, buildPromptCacheKey("tenant-secret-name", "s"));
  assert.ok(openai.prompt_cache_key!.length <= 64);
  assert.doesNotMatch(openai.prompt_cache_key!, /tenant-secret-name/);
  assert.equal(openai.messages![0]!.content, "STABLE");
  assert.match(String(openai.messages!.at(-1)!.content), /VOLATILE/);

  const plain = buildProviderWirePayload(request("unknown-model", [user("u1", "hi")], "VOLATILE"), resolveModelProfile("unknown-model"));
  assert.equal(plain.messages![0]!.content, "STABLE\n\nVOLATILE");
  assert.equal(plain.messages!.at(-1)!.content, "hi");
  assert.equal(plain.prompt_cache_key, undefined);
});

test("the cache key is only forwarded to api.openai.com", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const profile = resolveModelProfile("gpt-4o");
    for (const baseUrl of ["https://api.openai.com/v1", "https://proxy.example.com/v1"]) {
      const transport = createHttpTransport(async () => ({ baseUrl, apiKey: "k" }));
      await transport({ model: "gpt-4o", stream: true, messages: [], prompt_cache_key: "oh:v1:x" }, profile);
    }
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(bodies[0]!.prompt_cache_key, "oh:v1:x");
  assert.equal("prompt_cache_key" in bodies[1]!, false);
});

test("hit rate accounts for how each provider reports cached tokens", () => {
  assert.equal(computeCacheHitRate({ input: 100, output: 1, cacheRead: 800, cacheWrite: 100 }, "anthropic"), 0.8);
  assert.equal(computeCacheHitRate({ input: 1000, output: 1, cacheRead: 800 }, "openai-chat"), 0.8);
});

test("the system prompt stays identical when the plan, files and outline change", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oh-stable-"));
  fs.writeFileSync(path.join(root, "index.ts"), "export {};");
  const manager = new LayeredContextManager({ workspaceRoot: root });
  const state = createInitialRunState({ runId: "r", sessionId: "s", mode: "task" });
  const first = manager.buildStableSystemPrompt(state);
  assert.match(manager.buildVolatileContext(state), /## Workspace Outline/);
  state.iteration = 3;
  state.changedFiles = ["index.ts"];
  state.plan = { title: "T", steps: [{ id: "1", title: "step", status: "in_progress" }] } as never;
  assert.equal(manager.buildStableSystemPrompt(state), first);
  assert.match(manager.buildVolatileContext(state), /## Changed Files[\s\S]*## Current Plan: T/);
  fs.rmSync(root, { recursive: true, force: true });
});

test("failed attempts are listed as digests and unfolded on demand", async () => {
  const state = createInitialRunState({ runId: "r", sessionId: "s", mode: "task" });
  const detail = buildAttemptDetail([
    { command: "npm test", passed: false, exitCode: 1, output: `${"x".repeat(50_000)}\nAssertionError: boom` },
    { command: "npm run build", passed: true, exitCode: 0, output: "fine" },
  ]);
  assert.ok(detail.length <= MAX_ATTEMPT_DETAIL_CHARS + 100);
  assert.match(detail, /AssertionError: boom$/);
  assert.doesNotMatch(detail, /npm run build/);
  state.verifyFailures.push({ iteration: 1, signature: "sig", condensedError: "boom", failedCommands: ["npm test"], detail });

  const digest = new LayeredContextManager().buildVolatileContext(state);
  assert.match(digest, /\[attempt-1\] FAIL \(npm test\): boom/);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oh-unfold-"));
  const router = new StandardToolRouter({ workspaceRoot: root, dataDir: path.join(root, ".data") });
  assert.ok(router.listTools(state).some((t) => t.name === "unfold_attempt"));
  const ctx = { runId: "r", sessionId: "s", tenantId: "default", workspaceRoot: root, state };
  const found = await router.executeTool("c1", "unfold_attempt", { attempt_id: "attempt-1" }, ctx);
  assert.equal((found.output as { detail: string }).detail, detail);
  assert.match((await router.executeTool("c2", "unfold_attempt", { attempt_id: "attempt-9" }, ctx)).error!, /Unknown attempt/);
  fs.rmSync(root, { recursive: true, force: true });
});

test("task-local lessons are pruned after five unused turns", () => {
  const buffer = new TaskLocalSkillBuffer();
  buffer.addSkill({ id: "a", title: "A", rule: "r", createdAtTurn: 0 });
  buffer.addSkill({ id: "b", title: "B", rule: "r", createdAtTurn: 0 });
  buffer.markUsed("b", 4);
  assert.deepEqual(buffer.pruneUnused(4), []);
  assert.deepEqual(buffer.pruneUnused(5), ["a"]);
  assert.deepEqual(buffer.listActive().map((s) => s.id), ["b"]);
});
