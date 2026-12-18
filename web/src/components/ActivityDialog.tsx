import { useCallback, useEffect, useState } from "react";
import { Dialog, DialogTrigger, Modal, ModalOverlay } from "react-aria-components";
import { ControlButton } from "./ControlButton";
import { StatusIndicator, type Tone } from "./StatusIndicator";

interface Entry { at: number; user: string; type: string; detail: string }

const TONE: Record<string, Tone> = { "login-failed": "warn", denied: "warn" };
const fmt = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** The server decides who may read the log (config right). The log only holds the most recent actions. */
export function ActivityDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  return (
    <DialogTrigger isOpen={isOpen} onOpenChange={(o) => !o && onClose()}>
      <ModalOverlay isDismissable className="overlay">
        <Modal className="modal modal--wide">
          <Dialog className="dialog" aria-label="Protokoll">
            <Body onClose={onClose} />
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

function Body({ onClose }: { onClose: () => void }) {
  const [users, setUsers] = useState<string[]>([]);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [user, setUser] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async (who: string) => {
    try {
      const r = await fetch(`/api/activity?limit=200${who ? `&user=${encodeURIComponent(who)}` : ""}`);
      if (!r.ok) return setError((await r.json().catch(() => ({}))).error ?? "Protokoll konnte nicht geladen werden");
      const d = await r.json();
      setError("");
      setUsers(d.users);
      setEntries(d.entries);
    } catch {
      setError("Verbindung verloren");
    }
  }, []);
  useEffect(() => { void load(user); }, [load, user]);

  return (
    <>
      <h2>Protokoll</h2>
      <p className="hint">Zeigt nur die letzten Aktionen (höchstens 500 insgesamt), ältere fallen weg.</p>
      <div className="dialog-actions">
        <label className="select-field">
          Benutzer
          <select value={user} onChange={(e) => setUser(e.target.value)}>
            <option value="">Alle</option>
            {users.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </label>
        <ControlButton onPress={() => void load(user)}>Aktualisieren</ControlButton>
      </div>
      <p className="error" role="alert">{error && <StatusIndicator tone="error">{error}</StatusIndicator>}</p>
      <ul className="log-list">
        {entries?.map((e, i) => (
          <li key={`${e.at}-${i}`}>
            <time dateTime={new Date(e.at).toISOString()}>{fmt.format(e.at)}</time>
            <span className="log-user">{e.user}</span>
            <span className="log-detail">{TONE[e.type] ? <StatusIndicator tone={TONE[e.type]!}>{e.detail}</StatusIndicator> : e.detail}</span>
          </li>
        ))}
        {entries?.length === 0 && <li className="empty">Noch keine Einträge.</li>}
        {entries === null && !error && <li className="empty">Lade …</li>}
      </ul>
      <div className="dialog-actions"><ControlButton onPress={onClose}>Schließen</ControlButton></div>
    </>
  );
}
