/**
 * OpenRouter PKCE: the user approves in the browser and the server receives an API key for them.
 * https://openrouter.ai/docs/guides/overview/auth/oauth
 */
import crypto from "node:crypto";

export const OPENROUTER_API_BASE_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_PENDING_TTL_MS = 10 * 60_000;

export function createPkce(): { state: string; verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  return {
    state: crypto.randomBytes(24).toString("base64url"),
    verifier,
    challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
  };
}

/** HTTPS, or plain HTTP on this machine only. */
export function isAllowedCallbackUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 512) return false;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export function openRouterAuthorizeUrl(callbackUrl: string, challenge: string, state: string): string {
  const url = new URL("https://openrouter.ai/auth");
  url.searchParams.set("callback_url", callbackUrl);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  url.searchParams.set("key_label", "OpenHarness");
  return url.toString();
}

export async function exchangeOpenRouterCode(code: string, verifier: string): Promise<string> {
  const res = await fetch(`${OPENROUTER_API_BASE_URL}/auth/keys`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`OpenRouter rejected the code (HTTP ${res.status}).`);
  const key = ((await res.json()) as { key?: unknown }).key;
  if (typeof key !== "string" || !key) throw new Error("OpenRouter returned no key.");
  return key;
}
