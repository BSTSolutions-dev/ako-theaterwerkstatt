import { DeviceOfflineError, type DeviceProfile, type FunctionDef, type Plugin, type PluginEvent, type PluginInstance } from "./plugin.js";

/**
 * Simulated plugins. They implement the same contract as real ones; the core has no special
 * path for them. Outages are driven through simControls, which only the dev HTTP route uses.
 */
export interface SimControl {
  setOnline(online: boolean): void;
  /** Simulates a change made on the device's own control surface. */
  external(fn: string, value: number): void;
}
export const simControls = new Map<string, SimControl>();

abstract class SimInstance implements PluginInstance {
  abstract functions: FunctionDef[];
  protected online = true;
  protected values = new Map<string, number>();
  /** Every command the simulated hardware received, for tests. */
  readonly received: Array<{ fn: string; value: number }> = [];

  constructor(protected profile: DeviceProfile, protected emit: (e: PluginEvent) => void) {}

  start(): void {
    simControls.set(this.profile.id, {
      setOnline: (o) => this.setOnline(o),
      external: (fn, v) => this.external(fn, v),
    });
    this.setOnline(true);
  }
  stop(): void {
    simControls.delete(this.profile.id);
  }
  async execute(fn: string, value: number): Promise<void> {
    if (!this.online) throw new DeviceOfflineError();
    this.received.push({ fn, value });
    this.values.set(fn, value);
    this.afterExecute(fn, value);
  }
  protected afterExecute(_fn: string, _value: number): void {}
  protected reportAll(): void {}

  private setOnline(online: boolean): void {
    this.online = online;
    this.emit({ type: "status", status: online ? "online" : "offline" });
    if (online) this.reportAll();
  }
  private external(fn: string, value: number): void {
    if (!this.online) return;
    this.values.set(fn, value);
    this.afterExecute(fn, value);
  }
}

class SimMixer extends SimInstance {
  functions: FunctionDef[];
  constructor(profile: DeviceProfile, channels: Channel[], emit: (e: PluginEvent) => void) {
    super(profile, emit);
    this.functions = channels.flatMap((c) => [
      { id: `${c.id}.fader`, label: "Fader", kind: "level" as const, group: c.name, feedback: true },
      { id: `${c.id}.mute`, label: "Stumm", kind: "toggle" as const, group: c.name, feedback: true },
    ]);
    for (const f of this.functions) this.values.set(f.id, f.kind === "level" ? 0.5 : 0);
  }
  protected afterExecute(fn: string, value: number): void {
    this.emit({ type: "value", fn, value }); // mixers report their real state back
  }
  protected reportAll(): void {
    for (const [fn, value] of this.values) this.emit({ type: "value", fn, value });
  }
}

/** Send-only like DMX: no feedback, so the core never marks values as confirmed. */
class SimDimmer extends SimInstance {
  functions: FunctionDef[] = [{ id: "level", label: "Helligkeit", kind: "level", feedback: false }];
}

interface Channel {
  id: string;
  name: string;
}

export const simMixerPlugin: Plugin<{ channels: Channel[] }> = {
  id: "sim-mixer",
  label: "Mischpult (Simulation)",
  domain: "audio",
  parseConfig(raw) {
    const channels = (raw as { channels?: unknown })?.channels;
    if (!Array.isArray(channels) || channels.length === 0) throw new Error("sim-mixer: channels fehlt");
    const seen = new Set<string>();
    for (const c of channels) {
      if (typeof c?.id !== "string" || !/^[a-z0-9]+$/.test(c.id) || typeof c?.name !== "string" || seen.has(c.id)) {
        throw new Error("sim-mixer: ungültiger Kanal");
      }
      seen.add(c.id);
    }
    return { channels: channels as Channel[] };
  },
  create: (profile, config, emit) => new SimMixer(profile, config.channels, emit),
};

export const simDimmerPlugin: Plugin<Record<string, never>> = {
  id: "sim-dimmer",
  label: "Dimmer (Simulation)",
  domain: "light",
  parseConfig: () => ({}),
  create: (profile, _config, emit) => new SimDimmer(profile, emit),
};
