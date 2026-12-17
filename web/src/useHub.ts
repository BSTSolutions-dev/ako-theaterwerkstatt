import { useCallback, useEffect, useReducer, useRef } from "react";
import type { Device, Me, Scene, SceneDraft, SceneResult, ValueEntry } from "./types";

export interface HubState {
  conn: "connecting" | "open" | "closed";
  devices: Record<string, Device>;
  order: string[];
  scenes: Scene[];
  sim: boolean;
  me?: Me;
  lastResult?: SceneResult;
  /** "device/fn" of scene parts that were not applied, until the control gets a new value. */
  failed: Record<string, string>;
  error?: string;
  /** Counts confirmed scene saves/deletes, so the editor knows when to close. */
  saved: number;
}

const initial: HubState = { conn: "connecting", devices: {}, order: [], scenes: [], sim: false, failed: {}, saved: 0 };

type Action = { type: "conn"; conn: HubState["conn"] } | { type: "msg"; msg: any } | { type: "dismissError" };

function reduce(s: HubState, a: Action): HubState {
  if (a.type === "conn") return { ...s, conn: a.conn };
  if (a.type === "dismissError") return { ...s, error: undefined };
  const m = a.msg;
  switch (m.type) {
    case "snapshot":
      return {
        ...s, conn: "open", scenes: m.scenes, sim: !!m.sim, me: m.me as Me, failed: {},
        devices: Object.fromEntries((m.devices as Device[]).map((d) => [d.id, d])),
        order: (m.devices as Device[]).map((d) => d.id),
      };
    case "value": {
      const d = s.devices[m.device];
      if (!d) return s;
      const failed = { ...s.failed };
      delete failed[`${m.device}/${m.fn}`];
      return { ...s, failed, devices: { ...s.devices, [d.id]: { ...d, values: { ...d.values, [m.fn]: m.entry as ValueEntry } } } };
    }
    case "status": {
      const d = s.devices[m.device];
      return d ? { ...s, devices: { ...s.devices, [d.id]: { ...d, status: m.status } } } : s;
    }
    case "sceneResult": {
      const result = m.result as SceneResult;
      const failed = { ...s.failed };
      for (const p of result.parts) {
        const k = `${p.device}/${p.fn}`;
        if (p.ok) delete failed[k]; else failed[k] = p.error ?? "Nicht angewendet";
      }
      return { ...s, lastResult: result, failed };
    }
    case "scenes":
      return { ...s, scenes: m.scenes as Scene[] };
    case "sceneSaved":
      return { ...s, saved: s.saved + 1, error: undefined };
    case "error":
      return { ...s, error: m.message };
    default:
      return s;
  }
}

/** Connects to the server, reconnects after a drop, and never replays commands. */
export function useHub(onAuthLost: () => void) {
  const [state, dispatch] = useReducer(reduce, initial);
  const ws = useRef<WebSocket | null>(null);

  useEffect(() => {
    let closed = false;
    let timer: number | undefined;
    const connect = () => {
      const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
      const sock = new WebSocket(url);
      ws.current = sock;
      sock.onmessage = (e) => dispatch({ type: "msg", msg: JSON.parse(e.data) });
      sock.onclose = () => {
        dispatch({ type: "conn", conn: "closed" });
        if (closed) return;
        // A closed socket may mean the session ended: go back to the login instead of retrying forever.
        void fetch("/api/me").then((r) => {
          if (r.status === 401) onAuthLost();
          else timer = window.setTimeout(connect, 1500);
        }, () => { timer = window.setTimeout(connect, 1500); });
      };
    };
    connect();
    return () => { closed = true; window.clearTimeout(timer); ws.current?.close(); };
  }, [onAuthLost]);

  const send = useCallback((m: unknown) => {
    // Offline commands are dropped, not queued: nothing is repeated later without being asked.
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m));
  }, []);

  return {
    state,
    set: useCallback((device: string, fn: string, value: number) => send({ type: "set", device, fn, value }), [send]),
    runScene: useCallback((scene: string) => send({ type: "scene", scene }), [send]),
    saveScene: useCallback((scene: SceneDraft, password: string) => send({ type: "scene.save", scene, password }), [send]),
    deleteScene: useCallback((scene: string, password: string) => send({ type: "scene.delete", scene, password }), [send]),
    dismissError: useCallback(() => dispatch({ type: "dismissError" }), []),
  };
}
