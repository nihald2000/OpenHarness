import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { registerSandboxTransport, StandardToolRouter, createInitialRunState, toolNeedsSandbox } from "@openharness/core";
import { OpenHarnessServer } from "@openharness/server";

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "oh-lazy-"));

test("only control-plane tools are sandbox-free", () => {
  for (const name of ["update_plan", "todo_write", "ask_user", "unfold_attempt"]) assert.equal(toolNeedsSandbox(name), false, name);
  for (const name of ["bash", "read_file", "write_file", "delegate", "verify", "request_takeover", "mcp_call_tool", "mcp__x__y", "something_new"]) {
    assert.equal(toolNeedsSandbox(name), true, name);
  }
});

test("a remote runtime never falls back to the host when the sandbox cannot boot", async () => {
  const root = temp();
  const router = new StandardToolRouter({
    workspaceRoot: root,
    dataDir: path.join(root, ".data"),
    requiresRemoteSandbox: () => true,
    ensureSandbox: async () => {
      throw new Error("no capacity");
    },
  });
  const state = createInitialRunState({ runId: "r", sessionId: "s", runtime: "modal", mode: "task" });
  const result = await router.executeTool("c", "write_file", { path: "escaped.txt", content: "x" }, {
    runId: "r", sessionId: "s", tenantId: "default", workspaceRoot: root, state,
  });
  assert.match(result.error!, /Sandbox unavailable: no capacity/);
  assert.equal(fs.existsSync(path.join(root, "escaped.txt")), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test("a remote run with no attached transport errors instead of using the host", async () => {
  const root = temp();
  fs.writeFileSync(path.join(root, "host-only.txt"), "host");
  const router = new StandardToolRouter({ workspaceRoot: root, dataDir: path.join(root, ".data"), requiresRemoteSandbox: () => true });
  const state = createInitialRunState({ runId: "r", sessionId: "s", runtime: "modal", mode: "task" });
  await assert.rejects(
    router.executeTool("c", "read_file", { path: "host-only.txt" }, {
      runId: "r", sessionId: "s", tenantId: "default", workspaceRoot: root, state, sandboxHandleId: "modal_gone",
    }),
    /Sandbox unavailable/
  );
  fs.rmSync(root, { recursive: true, force: true });
});

async function runPrompt(toolCall: { name: string; arguments: Record<string, unknown> } | null) {
  const root = temp();
  const log: string[] = [];
  let turn = 0;
  const handle = {
    id: "modal_test", providerId: "modal", runId: "", sessionId: "", agentServerUrl: "", sessionKey: "",
    workspacePath: "/workspace", memoriesPath: "/memories", tmpPath: "/tmp/oh", shadowGitDir: "/oh/git",
    status: "running", ports: {},
    policy: { network: { mode: "none", allowedDomains: [] }, filesystem: {} },
    transport: {
      request: async (_method: string, route: string) => {
        log.push(route);
        return { status: 200, body: { content: "hello", exitCode: 0 } };
      },
    },
  };
  const provider = {
    id: "modal" as const,
    capabilities: { osEnforced: true, network: "allowlist" as const, snapshots: false, ports: false, browser: false, persistentShell: true },
    // Real remote providers register their transport when they create a sandbox.
    create: async () => { log.push("create"); registerSandboxTransport(handle.id, handle.transport); return handle as never; },
    pause: async () => {}, resume: async () => {}, destroy: async () => {},
    snapshot: async () => { throw new Error("unused"); },
    restore: async () => { throw new Error("unused"); },
    health: async () => ({ ok: true, providerId: "modal" as const, status: "ok", osEnforced: true, checkedAt: 0 }),
  };
  const server = new OpenHarnessServer({
    dataDir: path.join(root, ".data"),
    workspaceRoot: root,
    authMode: "open",
    defaultRuntime: "modal",
    providers: new Map([["modal", provider]]),
  } as never);
  server.deps.provider = {
    generateTurn: async () => {
      log.push("model");
      turn++;
      return toolCall && turn === 1
        ? { text: "", toolCalls: [{ id: "call1", ...toolCall }], usage: { input: 1, output: 1 } }
        : { text: "done", toolCalls: [], usage: { input: 1, output: 1 } };
    },
  };
  const session = await server.handleRequest("POST", "/v1/sessions", {}, { title: "t", runtime: "modal" });
  const id = (session.body as { id: string }).id;
  const response = await server.handleRequest("POST", `/v1/sessions/${id}/prompt`, {}, { text: "hi", mode: "chat", runtime: "modal" });
  assert.ok(response.status < 300, JSON.stringify(response.body));
  fs.rmSync(root, { recursive: true, force: true });
  return log;
}

test("a reply with no tool call never boots a remote sandbox", async () => {
  const log = await runPrompt(null);
  assert.ok(log.includes("model"), log.join(","));
  assert.equal(log.includes("create"), false, log.join(","));
});

test("the first tool that needs the sandbox boots it, after the model turn", async () => {
  const log = await runPrompt({ name: "read_file", arguments: { path: "a.txt" } });
  assert.equal(log.filter((e) => e === "create").length, 1, log.join(","));
  assert.ok(log.indexOf("model") < log.indexOf("create"), log.join(","));
  assert.ok(log.some((e) => e.startsWith("/files/")), log.join(","));
});
