import { useEffect, useState } from "react";
import { client } from "@/lib/client";
import { errorMessage } from "@/lib/format";
import { useApp, useCatalog } from "@/lib/hooks";
import { buttonPrimary, buttonSecondary, Card } from "./controls";

const CHANGED_EVENT = "oh-openrouter-changed";

/** One-click OpenRouter sign-in. The server keeps the key; the browser never sees it. */
export function OpenRouterConnect({ version, onChange }: { version?: number; onChange?: () => void }) {
  const { notify } = useApp();
  const { refresh: refreshCatalog } = useCatalog();
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const load = () => {
      void client.userProviders
        .list()
        .then((providers) => setConnected(providers.some((provider) => provider.id === "openrouter")))
        .catch(() => setConnected(false));
    };
    const onExternalChange = () => { load(); onChange?.(); };
    load();
    window.addEventListener(CHANGED_EVENT, onExternalChange);
    return () => window.removeEventListener(CHANGED_EVENT, onExternalChange);
  }, [version]);

  const connect = async () => {
    setBusy(true);
    try {
      const { authorizeUrl } = await client.openRouter.start(`${window.location.origin}/settings`);
      window.location.assign(authorizeUrl);
    } catch (err) {
      notify("error", errorMessage(err));
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm("Remove OpenRouter and its saved key from this account?")) return;
    setBusy(true);
    try {
      await client.userProviders.delete("openrouter");
      setConnected(false);
      onChange?.();
      await refreshCatalog();
      notify("success", "OpenRouter removed.");
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="OpenRouter">
      <p className="text-muted">
        {connected
          ? "Connected. The key is stored encrypted on the server."
          : "Sign in to OpenRouter to use its models without copying an API key. The key is stored encrypted on the server."}
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" className={buttonPrimary} disabled={busy} onClick={() => void connect()}>
          {connected ? "Reconnect" : "Connect OpenRouter"}
        </button>
        {connected && (
          <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void disconnect()}>
            Disconnect
          </button>
        )}
      </div>
    </Card>
  );
}

/** Finishes the sign-in when OpenRouter redirects back to /settings. */
export function OpenRouterReturn() {
  const { notify } = useApp();
  const { refresh: refreshCatalog } = useCatalog();

  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (url.pathname !== "/settings" || !code || !state) return;
    // Drop the one-time code from the address bar and history before using it.
    url.searchParams.delete("code");
    url.searchParams.delete("state");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
    void client.openRouter
      .exchange(code, state)
      .then(async () => {
        window.dispatchEvent(new Event(CHANGED_EVENT));
        await refreshCatalog();
        notify("success", "OpenRouter is connected.");
      })
      .catch((err) => notify("error", `Could not connect OpenRouter: ${errorMessage(err)}`));
  }, []);

  return null;
}
