import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Checkbox, Dialog, DialogTrigger, Input, Label, Modal, ModalOverlay, TextField } from "react-aria-components";
import type { Device, Listed, Right } from "../types";
import { ControlButton } from "./ControlButton";
import { StatusIndicator } from "./StatusIndicator";

const RIGHTS: { id: Right; label: string }[] = [
  { id: "live", label: "Regler bedienen" },
  { id: "scene.run", label: "Szenen starten" },
  { id: "scene.edit", label: "Eigene Szenen bearbeiten" },
  { id: "config", label: "Anlage und Konten verwalten" },
];

async function api(method: string, path: string, body?: unknown): Promise<{ ok: boolean; data: any }> {
  try {
    const r = await fetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, data: { error: "Verbindung verloren" } };
  }
}

/** Display and convenience only: the server checks the config right and the admin password on every change. */
export function AccountsDialog({ isOpen, myName, devices, onClose }: { isOpen: boolean; myName: string; devices: Device[]; onClose: () => void }) {
  return (
    <DialogTrigger isOpen={isOpen} onOpenChange={(o) => !o && onClose()}>
      <ModalOverlay isDismissable className="overlay">
        <Modal className="modal">
          <Dialog className="dialog" aria-label="Konten">
            <Body myName={myName} devices={devices} onClose={onClose} />
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

function Body({ myName, devices, onClose }: { myName: string; devices: Device[]; onClose: () => void }) {
  const [list, setList] = useState<Listed[] | null>(null);
  const [editing, setEditing] = useState<Listed | "new" | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const r = await api("GET", "/api/accounts");
    if (r.ok) setList(r.data as Listed[]); else setError(r.data.error ?? "Konten konnten nicht geladen werden");
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (editing) {
    return (
      <AccountForm
        account={editing === "new" ? null : editing}
        isSelf={editing !== "new" && editing.username === myName}
        devices={devices}
        onBack={() => setEditing(null)}
        onDone={async () => { setEditing(null); await load(); }}
      />
    );
  }
  return (
    <>
      <h2>Konten</h2>
      <p className="error" role="alert">{error && <StatusIndicator tone="error">{error}</StatusIndicator>}</p>
      <ul className="scene-list">
        {list?.map((a) => (
          <li key={a.id}>
            <span className="scene-list-name">
              {a.username} {a.disabled && <span className="tag">Gesperrt</span>}
              <span className="rights-line">{a.rights.length ? RIGHTS.filter((r) => a.rights.includes(r.id)).map((r) => r.label).join(", ") : "Keine Rechte"}</span>
              <span className="rights-line">Geräte: {a.interfaces.includes("*") ? "alle" : a.interfaces.length ? a.interfaces.map((id) => devices.find((d) => d.id === id)?.name ?? id).join(", ") : "keine"}</span>
            </span>
            <ControlButton onPress={() => setEditing(a)}>Bearbeiten</ControlButton>
          </li>
        ))}
        {list === null && !error && <li className="empty">Lade …</li>}
      </ul>
      <div className="dialog-actions">
        <ControlButton onPress={() => setEditing("new")}>Neues Konto</ControlButton>
        <ControlButton onPress={onClose}>Schließen</ControlButton>
      </div>
    </>
  );
}

function AccountForm({ account, isSelf, devices, onBack, onDone }: { account: Listed | null; isSelf: boolean; devices: Device[]; onBack: () => void; onDone: () => void }) {
  const [username, setUsername] = useState(account?.username ?? "");
  const [password, setPassword] = useState("");
  const [rights, setRights] = useState<Right[]>(account?.rights ?? ["scene.run"]);
  const [interfaces, setInterfaces] = useState<string[]>(account?.interfaces ?? []);
  const [disabled, setDisabled] = useState(account?.disabled ?? false);
  const [adminPassword, setAdminPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = account
      ? await api("PATCH", `/api/accounts/${account.id}`, { rights, interfaces, disabled, adminPassword, ...(password ? { password } : {}) })
      : await api("POST", "/api/accounts", { username, password, rights, interfaces, adminPassword });
    setBusy(false);
    setAdminPassword("");
    if (r.ok) onDone(); else setError(r.data.error ?? "Speichern fehlgeschlagen");
  }

  return (
    <form onSubmit={submit}>
      <h2>{account ? `Konto ${account.username}` : "Neues Konto"}</h2>
      {!account && (
        <TextField value={username} onChange={setUsername} isRequired className="field">
          <Label>Benutzername</Label>
          <Input autoComplete="off" autoCapitalize="none" />
        </TextField>
      )}
      <TextField type="password" value={password} onChange={setPassword} isRequired={!account} className="field">
        <Label>{account ? "Neues Passwort (leer lassen, um es zu behalten)" : "Passwort (mindestens 8 Zeichen)"}</Label>
        <Input autoComplete="new-password" />
      </TextField>
      <fieldset className="rights">
        <legend>Rechte</legend>
        {RIGHTS.map((r) => (
          <Checkbox key={r.id} isSelected={rights.includes(r.id)} isDisabled={isSelf && r.id === "config"} className="check"
            onChange={(on) => setRights(on ? [...rights, r.id] : rights.filter((x) => x !== r.id))}>
            <span className="box" aria-hidden="true">{rights.includes(r.id) ? "✓" : ""}</span>{r.label}
          </Checkbox>
        ))}
      </fieldset>
      <fieldset className="rights">
        <legend>Geräte, die dieses Konto benutzen darf</legend>
        <Checkbox isSelected={interfaces.includes("*")} onChange={(on) => setInterfaces(on ? ["*"] : [])} className="check">
          <span className="box" aria-hidden="true">{interfaces.includes("*") ? "✓" : ""}</span>Alle Geräte
        </Checkbox>
        {devices.map((d) => (
          <Checkbox key={d.id} isSelected={interfaces.includes("*") || interfaces.includes(d.id)} isDisabled={interfaces.includes("*")} className="check"
            onChange={(on) => setInterfaces(on ? [...interfaces, d.id] : interfaces.filter((x) => x !== d.id))}>
            <span className="box" aria-hidden="true">{interfaces.includes("*") || interfaces.includes(d.id) ? "✓" : ""}</span>{d.name}
          </Checkbox>
        ))}
      </fieldset>
      {account && (
        <Checkbox isSelected={disabled} isDisabled={isSelf} onChange={setDisabled} className="check">
          <span className="box" aria-hidden="true">{disabled ? "✓" : ""}</span>Konto sperren
        </Checkbox>
      )}
      <TextField type="password" value={adminPassword} onChange={setAdminPassword} isRequired className="field">
        <Label>Ihr Passwort zur Bestätigung</Label>
        <Input autoComplete="current-password" />
      </TextField>
      <p className="error" role="alert">{error && <StatusIndicator tone="error">{error}</StatusIndicator>}</p>
      <div className="dialog-actions">
        <ControlButton type="submit" isDisabled={busy || !adminPassword}>Speichern</ControlButton>
        <ControlButton onPress={onBack}>Zurück</ControlButton>
      </div>
    </form>
  );
}
