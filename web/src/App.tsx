import { useState } from "react";
import { Tab, TabList, TabPanel, Tabs } from "react-aria-components";
import { ActivityDialog } from "./components/ActivityDialog";
import { AccountsDialog } from "./components/AccountsDialog";
import { ChannelStrip } from "./components/ChannelStrip";
import { ControlButton } from "./components/ControlButton";
import { Fader } from "./components/Fader";
import { SceneButton } from "./components/SceneButton";
import { SceneEditor } from "./components/SceneEditor";
import { StatusIndicator } from "./components/StatusIndicator";
import { canUse, type Device, type Me, type Scene } from "./types";
import { useHub, type HubState } from "./useHub";

const DOMAIN_LABEL = { light: "Licht", audio: "Ton" } as const;

/** Describes the last run of a scene, or says it was changed by hand since. */
function sceneStatus(scene: Scene, s: HubState): { text: string; tone: "ok" | "warn" | "error" | "muted"; active: boolean } | null {
  const r = s.lastResult;
  if (!r || r.sceneId !== scene.id) return null;
  const okParts = new Set(r.parts.filter((p) => p.ok).map((p) => `${p.device}/${p.fn}`));
  const stillMatches = scene.actions
    .filter((a) => okParts.has(`${a.device}/${a.fn}`))
    .every((a) => Math.abs((s.devices[a.device]?.values[a.fn]?.value ?? NaN) - a.value) < 0.005);
  if (r.status === "failed") return { text: "Nicht angewendet", tone: "error", active: false };
  if (!stillMatches) return { text: "Manuell geändert", tone: "muted", active: false };
  if (r.status === "applied") return { text: "Angewendet", tone: "ok", active: true };
  const bad = [...new Set(r.parts.filter((p) => !p.ok).map((p) => p.device))].map((id) => {
    const d = s.devices[id];
    const what = d ? DOMAIN_LABEL[d.domain] : id;
    const reason = r.parts.find((p) => p.device === id && !p.ok)?.error;
    return reason === "Verbindung verloren" ? `${what} offline` : `${what}: ${reason}`;
  });
  return { text: `Teilweise angewendet: ${bad.join(", ")}`, tone: "warn", active: false };
}

export function App({ me, onLogout, onAuthLost }: { me: Me; onLogout: () => void; onAuthLost: () => void }) {
  const { state, set, runScene, saveScene, deleteScene, dismissError } = useHub(onAuthLost);
  const [editorOpen, setEditorOpen] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const canLive = me.rights.includes("live");
  const canRunScene = me.rights.includes("scene.run");
  const devices = state.order.map((id) => state.devices[id]!).filter(Boolean);
  const offline = devices.filter((d) => d.status !== "online");
  const lastScene = state.scenes.find((s) => s.id === state.lastResult?.sceneId);
  const lastStatus = lastScene ? sceneStatus(lastScene, state) : null;

  return (
    <Tabs className="app" defaultSelectedKey="light">
      <header className="bar">
        <h1 className="brand">Theaterwerkstatt</h1>
        <TabList aria-label="Bereich" className="tabs">
          <Tab id="light" className="tab">Licht</Tab>
          <Tab id="audio" className="tab">Ton</Tab>
        </TabList>
        <div className="bar-status">
          {state.sim && <span className="sim-tag">Simulation</span>}
          {me.rights.includes("config") && <ControlButton onPress={() => setAccountsOpen(true)}>Konten</ControlButton>}
          {me.rights.includes("config") && <ControlButton onPress={() => setLogOpen(true)}>Protokoll</ControlButton>}
          <span className="user">{me.username}</span>
          <ControlButton onPress={onLogout}>Abmelden</ControlButton>
          {state.conn !== "open"
            ? <StatusIndicator tone="error">{state.conn === "connecting" ? "Verbinde …" : "Verbindung verloren"}</StatusIndicator>
            : offline.length > 0
              ? <StatusIndicator tone="warn">{offline.map((d) => `${DOMAIN_LABEL[d.domain]} offline`).join(", ")}</StatusIndicator>
              : <StatusIndicator tone="ok">Verbunden</StatusIndicator>}
        </div>
      </header>

      <section className="scenes" aria-label="Szenen">
        <div className="scene-row">
          {state.scenes.map((sc) => (
            <SceneButton key={sc.id} name={sc.name} active={sceneStatus(sc, state)?.active ?? false} disabled={!canRunScene} onPress={() => runScene(sc.id)} />
          ))}
          {me.rights.includes("scene.edit") && <ControlButton onPress={() => { dismissError(); setEditorOpen(true); }}>Szenen bearbeiten</ControlButton>}
        </div>
        {/* fixed height: the result line never shifts the controls below */}
        <p className="scene-status" role="status">
          {lastStatus && lastScene
            ? <StatusIndicator tone={lastStatus.tone}>{`${lastScene.name}: ${lastStatus.text}`}</StatusIndicator>
            : ""}
          {state.error && !editorOpen && <> <StatusIndicator tone="error">{state.error}</StatusIndicator> <button className="link" onClick={dismissError}>Schließen</button></>}
        </p>
      </section>

      <main className="main">
        <TabPanel id="light" className="panel"><LightPanel devices={devices.filter((d) => d.domain === "light")} state={state} set={set} canLive={canLive} me={me} /></TabPanel>
        <TabPanel id="audio" className="panel"><AudioPanel devices={devices.filter((d) => d.domain === "audio")} state={state} set={set} canLive={canLive} me={me} /></TabPanel>
      </main>

      <SceneEditor isOpen={editorOpen} me={me} scenes={state.scenes} devices={devices} error={state.error} saved={state.saved}
          onSave={saveScene} onDelete={deleteScene} onClearError={dismissError} onClose={() => setEditorOpen(false)} />

      <ActivityDialog isOpen={logOpen} onClose={() => setLogOpen(false)} />
      <AccountsDialog isOpen={accountsOpen} myName={me.username} devices={devices} onClose={() => setAccountsOpen(false)} />

      {state.sim && (
        <footer className="sim-panel" aria-label="Simulation">
          <span>Simulation, nur zum Testen:</span>
          {devices.map((d) => (
            <ControlButton
              key={d.id}
              onPress={() => void fetch(`/api/sim/${d.id}`, { method: "POST", body: JSON.stringify({ online: d.status !== "online" }) })}
            >
              {d.name} {d.status === "online" ? "ausfallen lassen" : "wieder verbinden"}
            </ControlButton>
          ))}
        </footer>
      )}
    </Tabs>
  );
}

type PanelProps = { devices: Device[]; state: HubState; set: (d: string, f: string, v: number) => void; canLive: boolean; me: Me };

function LightPanel({ devices, state, set, canLive, me }: PanelProps) {
  const zones = devices.flatMap((d) => d.functions.filter((f) => f.kind === "level").map((f) => ({ d, f })));
  if (zones.length === 0) return <p className="empty">Keine Lichtzonen eingerichtet.</p>;
  return (
    <div className="zones">
      {zones.map(({ d, f }) => {
        const entry = d.values[f.id];
        const offline = d.status !== "online";
        const locked = !canLive || !canUse(me, d.id); // display only: the server checks both
        const fail = state.failed[`${d.id}/${f.id}`];
        return (
          <section key={`${d.id}/${f.id}`} className="zone" aria-label={`Zone ${d.name}`}>
            <h3 className="zone-name">{d.name}</h3>
            <Fader label={`${d.name} Helligkeit`} orientation="horizontal" value={entry?.value} disabled={offline || locked} onCommit={(v) => set(d.id, f.id, v)} />
            <div className="strip-note">
              {offline ? <StatusIndicator tone="warn">Veraltet</StatusIndicator>
                : locked ? <StatusIndicator tone="muted">Keine Berechtigung</StatusIndicator>
                : fail ? <StatusIndicator tone="error">Nicht angewendet</StatusIndicator>
                : !entry ? <StatusIndicator tone="muted">Noch nicht gesendet</StatusIndicator>
                : entry.source === "sent" ? <StatusIndicator tone="muted">Gesendet, ohne Rückmeldung</StatusIndicator> : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function AudioPanel({ devices, state, set, canLive, me }: PanelProps) {
  const strips = devices.flatMap((d) => {
    const groups = new Map<string, Device["functions"]>();
    for (const f of d.functions) groups.set(f.group ?? f.label, [...(groups.get(f.group ?? f.label) ?? []), f]);
    return [...groups].flatMap(([name, fns]) => {
      const fader = fns.find((f) => f.kind === "level");
      return fader ? [{ d, name, fader, mute: fns.find((f) => f.kind === "toggle") }] : [];
    });
  });
  if (strips.length === 0) return <p className="empty">Keine Kanäle eingerichtet.</p>;
  return (
    <div className="strips">
      {strips.map(({ d, name, fader, mute }) => (
        <ChannelStrip key={`${d.id}/${name}`} device={d} name={name} fader={fader} mute={mute} failed={state.failed} set={set} canLive={canLive && canUse(me, d.id)} />
      ))}
    </div>
  );
}
