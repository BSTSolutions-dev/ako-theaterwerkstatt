import { useCallback, useEffect, useState, type FormEvent } from "react";
import { App } from "./App";
import { ControlButton } from "./components/ControlButton";
import { StatusIndicator } from "./components/StatusIndicator";
import type { Me } from "./types";

/** Shows the login until the server confirms a session. Rights shown here only steer the display. */
export function Gate() {
  const [me, setMe] = useState<Me | null | undefined>(undefined); // undefined: checking

  useEffect(() => {
    void fetch("/api/me").then(async (r) => setMe(r.ok ? ((await r.json()) as Me) : null), () => setMe(null));
  }, []);

  const onAuthLost = useCallback(() => setMe(null), []);
  const logout = useCallback(async () => {
    await fetch("/api/logout", { method: "POST" });
    setMe(null);
  }, []);

  if (me === undefined) return null;
  return me ? <App me={me} onLogout={logout} onAuthLost={onAuthLost} /> : <Login onLogin={setMe} />;
}

function Login({ onLogin }: { onLogin: (m: Me) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/login", { method: "POST", body: JSON.stringify({ username: f.get("username"), password: f.get("password") }) });
      const body = await r.json();
      if (r.ok) onLogin(body as Me); else setError(body.error ?? "Anmeldung fehlgeschlagen");
    } catch {
      setError("Verbindung verloren");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="login" onSubmit={submit}>
      <h1>Theaterwerkstatt</h1>
      <label>Benutzername<input name="username" autoComplete="username" autoCapitalize="none" required autoFocus /></label>
      <label>Passwort<input name="password" type="password" autoComplete="current-password" required /></label>
      <p className="error" role="alert">{error && <StatusIndicator tone="error">{error}</StatusIndicator>}</p>
      <ControlButton type="submit" isDisabled={busy}>Anmelden</ControlButton>
    </form>
  );
}
