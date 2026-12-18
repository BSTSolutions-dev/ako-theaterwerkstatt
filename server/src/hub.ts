import { DeviceOfflineError, type ConnectionStatus, type DeviceProfile, type Domain, type FunctionDef, type PluginEvent, type PluginInstance } from "./plugin.js";
import { validateProfile, type Scene } from "./profiles.js";
import type { PluginRegistry } from "./registry.js";

export interface ValueEntry {
  value: number;
  /** device: reported back by the device. sent: only sent, no feedback (e.g. DMX). */
  source: "device" | "sent";
}

export interface DeviceView {
  id: string;
  name: string;
  plugin: string;
  domain: Domain;
  status: ConnectionStatus;
  functions: FunctionDef[];
  values: Record<string, ValueEntry>;
}

export interface Snapshot {
  devices: DeviceView[];
  scenes: Scene[];
}

export type HubEvent =
  | { type: "value"; device: string; fn: string; entry: ValueEntry }
  | { type: "status"; device: string; status: ConnectionStatus }
  | { type: "sceneResult"; result: SceneResult }
  | { type: "scenes" }; // the scene list changed; subscribers re-read it per account

export interface PartResult {
  device: string;
  fn: string;
  ok: boolean;
  error?: string;
}
export interface SceneResult {
  sceneId: string;
  status: "applied" | "partial" | "failed";
  parts: PartResult[];
  at: number;
}

export class CommandError extends Error {}

interface Device {
  profile: DeviceProfile;
  domain: Domain;
  instance: PluginInstance;
  status: ConnectionStatus;
  values: Map<string, ValueEntry>;
}

/** Owns live state, applies commands and scenes, and fans events out to subscribers. */
export class Hub {
  private devices = new Map<string, Device>();
  private listeners = new Set<(e: HubEvent) => void>();

  constructor(
    private registry: PluginRegistry,
    private profiles: DeviceProfile[],
    scenes: Scene[],
  ) {
    this.scenes = structuredClone(scenes); // callers' lists (and defaults) stay untouched
  }
  private scenes: Scene[];

  allScenes(): Scene[] {
    return this.scenes;
  }

  /** Creates or replaces a scene after checking every action against the live device list. */
  saveScene(scene: Scene): void {
    const name = scene.name.trim();
    if (name.length < 1 || name.length > 40) throw new CommandError("Name muss 1 bis 40 Zeichen lang sein");
    if (scene.actions.length === 0 || scene.actions.length > 100) throw new CommandError("Eine Szene braucht 1 bis 100 Aktionen");
    const seen = new Set<string>();
    for (const a of scene.actions) {
      const def = this.devices.get(a.device)?.instance.functions.find((f) => f.id === a.fn);
      if (!def) throw new CommandError("Unbekanntes Gerät oder unbekannte Funktion");
      if (!Number.isFinite(a.value) || a.value < 0 || a.value > 1 || (def.kind === "toggle" && a.value !== 0 && a.value !== 1)) {
        throw new CommandError("Ungültiger Wert");
      }
      if (seen.has(`${a.device}/${a.fn}`)) throw new CommandError("Funktion doppelt in der Szene");
      seen.add(`${a.device}/${a.fn}`);
    }
    const clean: Scene = { id: scene.id, name, actions: scene.actions.map(({ device, fn, value }) => ({ device, fn, value })), ...(scene.owner ? { owner: scene.owner } : {}) };
    const i = this.scenes.findIndex((s) => s.id === scene.id);
    if (i >= 0) this.scenes[i] = clean; else this.scenes.push(clean);
    this.emit({ type: "scenes" });
  }

  deleteScene(id: string): void {
    const i = this.scenes.findIndex((s) => s.id === id);
    if (i < 0) throw new CommandError("Unbekannte Szene");
    this.scenes.splice(i, 1);
    this.emit({ type: "scenes" });
  }

  /** Starts enabled devices. Sends no commands: a restart never replays scenes (ADR-004). */
  async start(): Promise<void> {
    for (const profile of this.profiles) {
      if (!profile.enabled) continue;
      validateProfile(profile, this.registry);
      const plugin = this.registry.get(profile.plugin)!;
      const config = plugin.parseConfig(profile.config);
      const dev: Device = {
        profile,
        domain: plugin.domain,
        status: "offline",
        values: new Map(),
        instance: undefined as unknown as PluginInstance,
      };
      dev.instance = plugin.create(profile, config, (e) => this.onPluginEvent(dev, e));
      this.devices.set(profile.id, dev);
    }
    for (const dev of this.devices.values()) await dev.instance.start();
  }

  async stop(): Promise<void> {
    for (const dev of this.devices.values()) await dev.instance.stop();
  }

  subscribe(fn: (e: HubEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  snapshot(): Snapshot {
    return {
      scenes: this.scenes,
      devices: [...this.devices.values()].map((d) => ({
        id: d.profile.id,
        name: d.profile.name,
        plugin: d.profile.plugin,
        domain: d.domain,
        status: d.status,
        functions: d.instance.functions,
        values: Object.fromEntries(d.values),
      })),
    };
  }

  /** Sends one command. Throws CommandError with a user-readable message. */
  async set(deviceId: string, fn: string, value: number): Promise<void> {
    const dev = this.devices.get(deviceId);
    if (!dev) throw new CommandError("Unbekanntes Gerät");
    const def = dev.instance.functions.find((f) => f.id === fn);
    if (!def) throw new CommandError("Unbekannte Funktion");
    if (!Number.isFinite(value) || value < 0 || value > 1 || (def.kind === "toggle" && value !== 0 && value !== 1)) {
      throw new CommandError("Ungültiger Wert");
    }
    if (dev.status !== "online") throw new CommandError("Verbindung verloren");
    try {
      await dev.instance.execute(fn, value);
    } catch (err) {
      if (err instanceof DeviceOfflineError) {
        this.setStatus(dev, "offline");
        throw new CommandError("Verbindung verloren");
      }
      throw new CommandError("Gerät hat den Befehl abgelehnt");
    }
    // Only devices with feedback confirm their state via a "value" event.
    // A value merely sent (DMX) is stored as such and never shown as confirmed.
    if (!def.feedback) this.setValue(dev, fn, { value, source: "sent" });
  }

  /** Runs every reachable part of a scene and reports the rest as failed. */
  /** Names for the activity log. Unknown ids come back as given. */
  describe(device: string, fn?: string): { device: string; fn: string } {
    const d = this.devices.get(device);
    const f = d?.instance.functions.find((x) => x.id === fn);
    return { device: d?.profile.name ?? device, fn: f ? `${f.group ? `${f.group} ` : ""}${f.label}` : (fn ?? "") };
  }

  deviceIds(): string[] {
    return [...this.devices.keys()];
  }

  /** allow limits which devices a scene may touch for the caller; other parts are reported as refused. */
  async applyScene(sceneId: string, allow: (device: string) => boolean = () => true): Promise<SceneResult> {
    const scene = this.scenes.find((s) => s.id === sceneId);
    if (!scene) throw new CommandError("Unbekannte Szene");
    const parts: PartResult[] = [];
    for (const a of scene.actions) {
      if (!allow(a.device)) {
        parts.push({ device: a.device, fn: a.fn, ok: false, error: "Keine Berechtigung" });
        continue;
      }
      try {
        await this.set(a.device, a.fn, a.value);
        parts.push({ device: a.device, fn: a.fn, ok: true });
      } catch (err) {
        parts.push({ device: a.device, fn: a.fn, ok: false, error: (err as Error).message });
      }
    }
    const ok = parts.filter((p) => p.ok).length;
    const result: SceneResult = {
      sceneId,
      status: ok === parts.length ? "applied" : ok === 0 ? "failed" : "partial",
      parts,
      at: Date.now(),
    };
    this.emit({ type: "sceneResult", result });
    return result;
  }

  private onPluginEvent(dev: Device, e: PluginEvent): void {
    if (e.type === "status") this.setStatus(dev, e.status);
    else this.setValue(dev, e.fn, { value: e.value, source: "device" });
  }

  private setStatus(dev: Device, status: ConnectionStatus): void {
    if (dev.status === status) return;
    dev.status = status;
    this.emit({ type: "status", device: dev.profile.id, status });
  }

  private setValue(dev: Device, fn: string, entry: ValueEntry): void {
    dev.values.set(fn, entry);
    this.emit({ type: "value", device: dev.profile.id, fn, entry });
  }

  private emit(e: HubEvent): void {
    for (const l of this.listeners) l(e);
  }
}
