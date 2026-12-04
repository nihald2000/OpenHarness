/**
 * "Sign in with ChatGPT" for self-hosted, single-user use: loopback PKCE with dynamic registration.
 * Follows https://developers.openai.com/siwc/token-sharing-open-source/sign-in and its sibling pages.
 *
 * The credential file lives outside the workspace. It is read only by the server process and is never
 * sent to a sandbox. Shell commands in the `local` runtime run as your user and could still read it.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

export const CHATGPT_ENDPOINTS = {
  authorizeUrl: "https://auth.openai.com/api/accounts/authorize",
  tokenUrl: "https://auth.openai.com/api/accounts/oauth/token",
  discoveryUrl: "https://auth.openai.com/.well-known/openid-configuration",
  apiBaseUrl: "https://api.openai.com/v1",
};

const RESOURCE = "https://api.openai.com/v1";
const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const REGISTRATION_CLIENT_ID = "dynamic_agent_client";
const REFRESH_MARGIN_MS = 120_000;
const LOCK_STALE_MS = 60_000;
const DEAD_REFRESH_CODES = [
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
];

export interface ChatGptModel {
  slug: string;
  name: string;
}

interface StoredAuth {
  hostId: string;
  clientId?: string;
  issuer?: string;
  subject?: string;
  email?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  scopes?: string[];
  models?: ChatGptModel[];
}

export interface ChatGptStatus {
  signedIn: boolean;
  planUsage: boolean;
  email?: string;
  models: ChatGptModel[];
}

const randomToken = () => crypto.randomBytes(32).toString("base64url");

export function defaultChatGptAuthFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.OH_CHATGPT_AUTH_FILE || path.join(os.homedir(), ".config", "openharness", "chatgpt-auth.json");
}

export class ChatGptAuth {
  readonly file: string;
  readonly endpoints: typeof CHATGPT_ENDPOINTS;
  private refreshing?: Promise<string>;

  constructor(opts: { file?: string; endpoints?: Partial<typeof CHATGPT_ENDPOINTS> } = {}) {
    this.file = opts.file ?? defaultChatGptAuthFile();
    this.endpoints = { ...CHATGPT_ENDPOINTS, ...opts.endpoints };
  }

  status(): ChatGptStatus {
    const auth = this.read();
    const signedIn = Boolean(auth?.accessToken);
    return {
      signedIn,
      planUsage: signedIn && Boolean(auth?.scopes?.includes(PLAN_SCOPE)),
      email: auth?.email,
      models: signedIn ? auth?.models ?? [] : [],
    };
  }

  /** Runs the browser flow. `openUrl` must show the URL to a user on this machine. */
  async login(opts: { openUrl: (url: string) => void; timeoutMs?: number }): Promise<ChatGptStatus> {
    const previous = this.read();
    const hostId = previous?.hostId ?? `urn:uuid:${crypto.randomUUID()}`;
    // Persisted before the browser opens, so a retried first sign-in keeps the same host ID.
    if (!previous) this.write({ hostId });

    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    const listener = await listenForCallback(state, opts.timeoutMs ?? 300_000);
    try {
      const url = new URL(this.endpoints.authorizeUrl);
      const params: Record<string, string> = {
        client_id: previous?.clientId ?? REGISTRATION_CLIENT_ID,
        ...(previous?.clientId ? {} : { agent_name_hint: "OpenHarness" }),
        ext_agent_host_id: hostId,
        response_type: "code",
        redirect_uri: listener.redirectUri,
        scope: SCOPE,
        resource: RESOURCE,
        state,
        nonce,
        code_challenge_method: "S256",
        code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
      };
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      opts.openUrl(url.toString());

      const callback = await listener.result;
      const issued = callback.get("client_id") ?? previous?.clientId;
      if (!issued || issued === REGISTRATION_CLIENT_ID) {
        throw new Error("Registration did not complete: no client ID was issued.");
      }
      if (previous?.clientId && issued !== previous.clientId) {
        throw new Error("The callback returned a different client ID than the one being reauthorized.");
      }

      const tokens = await this.tokenRequest({
        grant_type: "authorization_code",
        client_id: issued,
        code: callback.get("code")!,
        code_verifier: verifier,
        redirect_uri: listener.redirectUri,
        resource: RESOURCE,
      });
      const claims = await this.verifyIdToken(String(tokens.id_token ?? ""), issued, nonce);
      if (previous?.subject && previous.subject !== claims.sub) {
        throw new Error(`This is a different account. Delete ${this.file} to register it.`);
      }
      if (!tokens.access_token) throw new Error("The token response had no access token.");

      const auth: StoredAuth = {
        hostId,
        clientId: issued,
        issuer: String(claims.iss),
        subject: String(claims.sub),
        email: typeof claims.email === "string" ? claims.email : undefined,
        ...tokenFields(tokens, String(callback.get("scope") ?? "")),
      };
      if (auth.scopes?.includes(PLAN_SCOPE)) auth.models = await this.fetchModels(auth.accessToken!);
      this.write(auth);
      return this.status();
    } finally {
      listener.close();
    }
  }

  /** A current access token, refreshing it when it is about to expire. */
  async getAccessToken(): Promise<string> {
    const auth = this.requirePlanSignIn();
    if ((auth.expiresAt ?? 0) - Date.now() > REFRESH_MARGIN_MS) return auth.accessToken!;
    this.refreshing ??= this.withLock(() => this.refresh()).finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  /** Revokes the session and clears tokens. The host and client registration are kept. */
  async logout(): Promise<{ revoked: boolean }> {
    return this.withLock(async () => {
      const auth = this.read();
      if (!auth?.refreshToken || !auth.clientId) {
        if (auth) this.write(withoutTokens(auth));
        return { revoked: false };
      }
      let revoked = false;
      try {
        const discovery = await this.discover();
        for (let attempt = 0; attempt < 3 && !revoked; attempt++) {
          if (attempt) await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
          const res = await fetch(discovery.revocation_endpoint, {
            method: "POST",
            body: new URLSearchParams({
              token: auth.refreshToken,
              token_type_hint: "refresh_token",
              client_id: auth.clientId,
            }),
            signal: AbortSignal.timeout(15_000),
          }).catch(() => undefined);
          revoked = res?.status === 200;
          if (res && res.status < 500) break;
        }
      } catch {
        // Local tokens are cleared regardless; the caller reports that revocation is unconfirmed.
      }
      this.write(withoutTokens(auth));
      return { revoked };
    });
  }

  private requirePlanSignIn(): StoredAuth {
    const auth = this.read();
    if (!auth?.accessToken) {
      throw new Error("Not signed in with ChatGPT. Run `npm run chatgpt-auth login` on the server machine.");
    }
    if (!auth.scopes?.includes(PLAN_SCOPE)) {
      throw new Error("ChatGPT plan use is not enabled for this sign-in. Run `npm run chatgpt-auth login` and allow it.");
    }
    return auth;
  }

  private async refresh(): Promise<string> {
    const auth = this.requirePlanSignIn(); // Re-read: another process may have refreshed already.
    if ((auth.expiresAt ?? 0) - Date.now() > REFRESH_MARGIN_MS) return auth.accessToken!;
    if (!auth.refreshToken || !auth.clientId) {
      throw new Error("The ChatGPT session expired. Run `npm run chatgpt-auth login`.");
    }
    try {
      const tokens = await this.tokenRequest({
        grant_type: "refresh_token",
        client_id: auth.clientId,
        refresh_token: auth.refreshToken,
        resource: RESOURCE,
      });
      const next: StoredAuth = {
        ...auth,
        ...tokenFields(tokens, auth.scopes?.join(" ") ?? ""),
        refreshToken: typeof tokens.refresh_token === "string" ? tokens.refresh_token : auth.refreshToken,
      };
      this.write(next);
      return this.requirePlanSignIn().accessToken!;
    } catch (error) {
      if (error instanceof TokenError && DEAD_REFRESH_CODES.includes(error.code)) {
        this.write(withoutTokens(auth));
        throw new Error("The ChatGPT session is no longer valid. Run `npm run chatgpt-auth login`.");
      }
      throw error; // Temporary failures keep the credentials.
    }
  }

  private async tokenRequest(form: Record<string, string>): Promise<Record<string, unknown>> {
    const res = await fetch(this.endpoints.tokenUrl, {
      method: "POST",
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      const code = String(body.error?.code ?? body.error ?? body.code ?? "unknown_error");
      throw new TokenError(code, res.status);
    }
    return body;
  }

  private async discover(): Promise<{ issuer: string; jwks_uri: string; revocation_endpoint: string }> {
    const res = await fetch(this.endpoints.discoveryUrl, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`OpenID discovery failed with HTTP ${res.status}`);
    return (await res.json()) as { issuer: string; jwks_uri: string; revocation_endpoint: string };
  }

  private async verifyIdToken(jwt: string, audience: string, nonce: string): Promise<Record<string, unknown>> {
    const parts = jwt.split(".");
    if (parts.length !== 3) throw new Error("The ID token is missing or malformed.");
    const [header, payload] = parts.slice(0, 2).map((p) => JSON.parse(Buffer.from(p, "base64url").toString("utf8")));
    if (header.alg !== "RS256" && header.alg !== "ES256") throw new Error("Unsupported ID token algorithm.");

    const discovery = await this.discover();
    const res = await fetch(discovery.jwks_uri, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Could not load signing keys (HTTP ${res.status})`);
    const { keys } = (await res.json()) as { keys: Array<crypto.JsonWebKey & { kid?: string }> };
    const jwk = keys.find((k) => k.kid === header.kid && k.kty === (header.alg === "RS256" ? "RSA" : "EC"));
    if (!jwk) throw new Error("No signing key matches the ID token.");

    const valid = crypto.verify(
      "sha256",
      Buffer.from(`${parts[0]}.${parts[1]}`),
      { key: crypto.createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" },
      Buffer.from(parts[2]!, "base64url")
    );
    if (!valid) throw new Error("Invalid ID token signature.");
    if (payload.iss !== discovery.issuer) throw new Error("ID token issuer mismatch.");
    if (![payload.aud].flat().includes(audience)) throw new Error("ID token audience mismatch.");
    if (typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) throw new Error("ID token expired.");
    if (payload.nonce !== nonce) throw new Error("ID token nonce mismatch.");
    if (!payload.sub) throw new Error("ID token has no subject.");
    return payload;
  }

  /** Best effort: the list only feeds the model picker. */
  private async fetchModels(accessToken: string): Promise<ChatGptModel[]> {
    try {
      const res = await fetch(`${this.endpoints.apiBaseUrl}/models`, {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return [];
      const body = (await res.json()) as { models?: Array<{ slug?: string; display_name?: string; visibility?: string }> };
      return (body.models ?? [])
        .filter((m) => m.visibility === "list" && m.slug)
        .map((m) => ({ slug: m.slug!, name: m.display_name || m.slug! }));
    } catch {
      return [];
    }
  }

  private read(): StoredAuth | undefined {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8")) as StoredAuth;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new Error(`Could not read ${this.file}: ${(error as Error).message}`);
    }
  }

  private write(auth: StoredAuth): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(auth, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    fs.renameSync(temp, this.file);
  }

  /** The server and the CLI share the file, and refresh tokens rotate, so writers take turns. */
  private async withLock<T>(task: () => Promise<T>): Promise<T> {
    const lock = `${this.file}.lock`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const deadline = Date.now() + LOCK_STALE_MS + 5_000;
    for (;;) {
      try {
        fs.closeSync(fs.openSync(lock, "wx", 0o600));
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
        if (age > LOCK_STALE_MS) fs.rmSync(lock, { force: true });
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${lock}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    try {
      return await task();
    } finally {
      fs.rmSync(lock, { force: true });
    }
  }
}

class TokenError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(`Token request failed (HTTP ${status}, ${code})`);
  }
}

function tokenFields(tokens: Record<string, unknown>, fallbackScope: string): Partial<StoredAuth> {
  return {
    accessToken: String(tokens.access_token),
    ...(typeof tokens.refresh_token === "string" ? { refreshToken: tokens.refresh_token } : {}),
    expiresAt: Date.now() + Number(tokens.expires_in ?? 3600) * 1000,
    scopes: String(tokens.scope ?? fallbackScope).split(/\s+/).filter(Boolean),
  };
}

function withoutTokens(auth: StoredAuth): StoredAuth {
  const { hostId, clientId, issuer, subject, email } = auth;
  return { hostId, clientId, issuer, subject, email };
}

/** Listens on 127.0.0.1 for the redirect. Requests with the wrong `state` are ignored. */
async function listenForCallback(state: string, timeoutMs: number) {
  let settle!: { resolve: (p: URLSearchParams) => void; reject: (e: Error) => void };
  const result = new Promise<URLSearchParams>((resolve, reject) => (settle = { resolve, reject }));
  result.catch(() => {}); // Observed by the caller; avoids an unhandled rejection if it fails first.

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const reply = (status: number, message: string) => {
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8", connection: "close" });
      res.end(message);
    };
    if (url.pathname !== "/auth/callback" || url.searchParams.get("state") !== state) {
      return reply(400, "Unexpected request.");
    }
    const error = url.searchParams.get("error");
    if (error || !url.searchParams.get("code")) {
      reply(200, "Sign-in was not completed. You can close this tab.");
      return settle.reject(new Error(`Sign-in was not completed: ${error ?? "no code returned"}`));
    }
    reply(200, "Signed in. You can close this tab and return to the terminal.");
    settle.resolve(url.searchParams);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as { port: number };
  const timer = setTimeout(() => settle.reject(new Error("Timed out waiting for sign-in.")), timeoutMs);
  return {
    redirectUri: `http://127.0.0.1:${port}/auth/callback`,
    result,
    close: () => {
      clearTimeout(timer);
      server.close();
    },
  };
}
