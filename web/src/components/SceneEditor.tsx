import { useEffect, useMemo, useRef, useState } from "react";
import { Checkbox, Dialog, DialogTrigger, Input, Label, Modal, ModalOverlay, NumberField, TextField } from "react-aria-components";
import { canUse, type Device, type Me, type Scene, type SceneDraft } from "../types";
import { ControlButton } from "./ControlButton";
import { StatusIndicator } from "./StatusIndicator";

interface Props {
  me: Me;
  scenes: Scene[];
  devices: Device[];
  error?: string;
  saved: number;
  onSave: (scene: SceneDraft, password: string) => void;
  onDelete: (id: string, password: string) => void;
  onClearError: () => void;
  onClose: () => void;
}

type Row = { device: string; fn: string; label: string; kind: "level" | "toggle"; on: boolean; value: number };

/**
 * The overlay stays mounted and is opened with isOpen. Mounting it already open leaves it inert
 * in React Strict Mode (React Aria hides everything outside the modal and mis-tracks it).
 */
export function SceneEditor({ isOpen, ...p }: Props & { isOpen: boolean }) {
  return (
    <DialogTrigger isOpen={isOpen} onOpenChange={(o) => !o && p.onClose()}>
      <ModalOverlay isDismissable className="overlay">
        <Modal className="modal">
          <Dialog className="dialog" aria-label="Szenen bearbeiten">
            <Body {...p} />
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

/** The server checks rights and the password; hiding buttons here is only convenience. */
function Body(p: Props) {
  const [editing, setEditing] = useState<{ id?: string; name: string; shared: boolean; rows: Row[]; source?: Scene } | null>(null);
  const canShare = p.me.rights.includes("config");
  // The server also refuses scenes that reach devices the account may not use.
  const canEditScene = (s: Scene) => (!s.shared || canShare) && s.actions.every((a) => canUse(p.me, a.device));

  const allRows = useMemo<Row[]>(
    () => p.devices.filter((d) => canUse(p.me, d.id)).flatMap((d) => d.functions.map((f) => ({
      device: d.id, fn: f.id, kind: f.kind, on: false, value: f.kind === "level" ? 0.5 : 0,
      label: `${d.name}${f.group ? ` · ${f.group}` : ""} · ${f.label}`,
    }))),
    [p.devices, p.me],
  );

  const open = (scene?: Scene, copy = false) => {
    p.onClearError();
    const rows = allRows.map((r) => {
      const a = scene?.actions.find((x) => x.device === r.device && x.fn === r.fn);
      return a ? { ...r, on: true, value: a.value } : r;
    });
    setEditing({
      id: scene && !copy ? scene.id : undefined,
      name: scene ? (copy ? `${scene.name} (Kopie)` : scene.name) : "",
      shared: !!scene && !copy && scene.shared,
      rows,
      source: scene,
    });
  };

  // Close the form once the server confirmed the save or delete we sent.
  const sent = useRef<number | null>(null);
  useEffect(() => {
    if (sent.current !== null && p.saved > sent.current) { sent.current = null; setEditing(null); }
  }, [p.saved]);

  return (
    <>
          {!editing ? (
            <>
              <h2>Szenen</h2>
              <ul className="scene-list">
                {p.scenes.map((s) => (
                  <li key={s.id}>
                    <span className="scene-list-name">{s.name} <span className="tag">{s.shared ? "Geteilt" : "Meine"}</span></span>
                    {canEditScene(s) && <ControlButton onPress={() => open(s)}>Bearbeiten</ControlButton>}
                    <ControlButton onPress={() => open(s, true)}>Kopieren</ControlButton>
                  </li>
                ))}
              </ul>
              <div className="dialog-actions">
                <ControlButton onPress={() => open()}>Neue Szene</ControlButton>
                <ControlButton onPress={p.onClose}>Schließen</ControlButton>
              </div>
            </>
          ) : (
            <Form
              key={editing.id ?? "new"}
              editing={editing}
              canShare={canShare}
              error={p.error}
              onBack={() => { p.onClearError(); setEditing(null); }}
              capture={(rows) => rows.map((r) => {
                const v = p.devices.find((d) => d.id === r.device)?.values[r.fn];
                return v ? { ...r, on: true, value: v.value } : r;
              })}
              onSave={(name, rows, shared, password) => {
                p.onClearError();
                sent.current = p.saved;
                p.onSave({ id: editing.id, name, shared, actions: rows.filter((r) => r.on).map((r) => ({ device: r.device, fn: r.fn, value: r.value })) }, password);
              }}
              onDelete={editing.id ? (password) => { p.onClearError(); sent.current = p.saved; p.onDelete(editing.id!, password); } : undefined}
            />
          )}
    </>
  );
}

function Form({ editing, canShare, error, onBack, capture, onSave, onDelete }: {
  editing: { id?: string; name: string; shared: boolean; rows: Row[] };
  canShare: boolean;
  error?: string;
  onBack: () => void;
  capture: (rows: Row[]) => Row[];
  onSave: (name: string, rows: Row[], shared: boolean, password: string) => void;
  onDelete?: (password: string) => void;
}) {
  const [name, setName] = useState(editing.name);
  const [rows, setRows] = useState(editing.rows);
  const [shared, setShared] = useState(editing.shared);
  const [password, setPassword] = useState("");
  const patch = (i: number, c: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...c } : r)));
  const selected = rows.filter((r) => r.on).length;

  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(name, rows, shared, password); setPassword(""); }}>
      <h2>{editing.id ? "Szene bearbeiten" : "Neue Szene"}</h2>
      <TextField value={name} onChange={setName} isRequired className="field">
        <Label>Name</Label>
        <Input maxLength={40} />
      </TextField>
      <ul className="scene-rows">
        {rows.map((r, i) => (
          <li key={`${r.device}/${r.fn}`}>
            <Checkbox isSelected={r.on} onChange={(on) => patch(i, { on })} className="check">
              <span className="box" aria-hidden="true">{r.on ? "✓" : ""}</span>
              {r.label}
            </Checkbox>
            {r.kind === "level" ? (
              <NumberField aria-label={`${r.label} in Prozent`} value={Math.round(r.value * 100)} minValue={0} maxValue={100}
                isDisabled={!r.on} onChange={(v) => !Number.isNaN(v) && patch(i, { value: v / 100 })} className="fader-number">
                <Input inputMode="numeric" /><span className="unit" aria-hidden="true">%</span>
              </NumberField>
            ) : (
              <Checkbox isSelected={r.value === 1} isDisabled={!r.on} onChange={(v) => patch(i, { value: v ? 1 : 0 })} className="check">
                <span className="box" aria-hidden="true">{r.value === 1 ? "✓" : ""}</span>Ein
              </Checkbox>
            )}
          </li>
        ))}
      </ul>
      <ControlButton onPress={() => setRows(capture(rows))}>Aktuelle Werte übernehmen</ControlButton>
      {canShare && !editing.id && (
        <Checkbox isSelected={shared} onChange={setShared} className="check">
          <span className="box" aria-hidden="true">{shared ? "✓" : ""}</span>Für alle freigeben
        </Checkbox>
      )}
      <TextField type="password" value={password} onChange={setPassword} isRequired className="field">
        <Label>Passwort zur Bestätigung</Label>
        <Input autoComplete="current-password" />
      </TextField>
      <p className="error" role="alert">{error && <StatusIndicator tone="error">{error}</StatusIndicator>}</p>
      <div className="dialog-actions">
        <ControlButton type="submit" isDisabled={selected === 0 || !name.trim() || !password}>Speichern</ControlButton>
        {onDelete && <ControlButton isDisabled={!password} onPress={() => onDelete(password)}>Löschen</ControlButton>}
        <ControlButton onPress={onBack}>Zurück</ControlButton>
      </div>
    </form>
  );
}
