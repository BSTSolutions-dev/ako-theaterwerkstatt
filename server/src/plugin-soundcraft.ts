import { DeviceOfflineError, type DeviceProfile, type FunctionDef, type Plugin, type PluginEvent, type PluginInstance } from "./plugin.js";

/**
 * Soundcraft Ui12/Ui16/Ui24R plugin (ADR-002). The protocol library (soundcraft-ui-connection,
 * github.com/fmalcher/soundcraft-ui) stays behind the small MixerPort interface below: the core
 * and the tests never touch it, and a library change stays inside this file.
 *
 * Status: tested against a fake MixerPort only. NOT yet tested against real hardware.
 */

export type ChannelKind = "input" | "line" | "player" | "aux" | "fx" | "sub" | "vca";
const MAX_NUMBER: Record<ChannelKind, number> = { input: 24, line: 2, player: 2, aux: 10, fx: 4, sub: 6, vca: 6 };

export interface SoundcraftChannel {
  id: string;
  name: string;
  type: ChannelKind;
  number: number;
}
export interface SoundcraftConfig {
  /** Host name or IPv4 address of the mixer, taken from the device profile. */
  host: string;
  channels: SoundcraftChannel[];
}

/** What the plugin needs from a mixer connection. Values are 0..1; mute is boolean. */
export interface MixerChannelPort {
  onFader(cb: (v: number) => void): () => void;
  onMute(cb: (muted: boolean) => void): () => void;
  setFader(v: number): void;
  setMute(muted: boolean): void;
}
export interface MixerPort {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Called on every connection change; the library reconnects by itself. */
  onConnection(cb: (open: boolean) => void): () => void;
  channel(type: ChannelKind, number: number): MixerChannelPort;
}
export type MixerPortFactory = (host: string) => MixerPort;

const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

function parseConfig(raw: unknown): SoundcraftConfig {
  const r = raw as { host?: unknown; channels?: unknown } | null;
  if (typeof r?.host !== "string" || !HOST_RE.test(r.host)) {
    throw new Error("soundcraft-ui: host fehlt oder ist ungültig (Hostname oder IPv4, ohne Schema/Port)");
  }
  if (!Array.isArray(r.channels) || r.channels.length === 0) throw new Error("soundcraft-ui: channels fehlt");
  const ids = new Set<string>();
  const used = new Set<string>();
  for (const c of r.channels) {
    const type = c?.type as ChannelKind;
    if (typeof c?.id !== "string" || !/^[a-z0-9]+$/.test(c.id) || ids.has(c.id) || typeof c?.name !== "string" || !c.name) {
      throw new Error("soundcraft-ui: ungültiger Kanal (id/name)");
    }
    if (!(type in MAX_NUMBER) || !Number.isInteger(c.number) || c.number < 1 || c.number > MAX_NUMBER[type]) {
      throw new Error(`soundcraft-ui: ungültiger Kanaltyp oder -nummer bei ${c.id}`);
    }
    if (used.has(`${type}${c.number}`)) throw new Error(`soundcraft-ui: ${type} ${c.number} doppelt belegt`);
    ids.add(c.id);
    used.add(`${type}${c.number}`);
  }
  return { host: r.host, channels: r.channels.map((c) => ({ id: c.id, name: c.name, type: c.type, number: c.number })) };
}

class SoundcraftInstance implements PluginInstance {
  readonly functions: FunctionDef[];
  private online = false;
  private port?: MixerPort;
  private unsubs: Array<() => void> = [];
  private ports = new Map<string, MixerChannelPort>();

  constructor(
    private config: SoundcraftConfig,
    private factory: MixerPortFactory,
    private emit: (e: PluginEvent) => void,
  ) {
    this.functions = config.channels.flatMap((c) => [
      { id: `${c.id}.fader`, label: "Fader", kind: "level" as const, group: c.name, feedback: true },
      { id: `${c.id}.mute`, label: "Stumm", kind: "toggle" as const, group: c.name, feedback: true },
    ]);
  }

  /** Never blocks on the mixer: an unreachable mixer must not keep the server from starting. */
  start(): void {
    const port = this.factory(this.config.host);
    this.port = port;
    for (const c of this.config.channels) {
      const ch = port.channel(c.type, c.number);
      this.ports.set(c.id, ch);
      this.unsubs.push(
        ch.onFader((v) => this.emit({ type: "value", fn: `${c.id}.fader`, value: clamp01(v) })),
        ch.onMute((m) => this.emit({ type: "value", fn: `${c.id}.mute`, value: m ? 1 : 0 })),
      );
    }
    this.unsubs.push(port.onConnection((open) => this.setOnline(open)));
    port.connect().catch(() => this.setOnline(false)); // the library keeps retrying by itself
  }

  async stop(): Promise<void> {
    for (const u of this.unsubs.splice(0)) u();
    this.online = false;
    await this.port?.disconnect().catch(() => {});
  }

  async execute(fn: string, value: number): Promise<void> {
    if (!this.online) throw new DeviceOfflineError();
    const [id = "", what] = fn.split(".");
    const ch = this.ports.get(id);
    if (!ch) throw new Error(`Unbekannte Funktion ${fn}`);
    if (what === "fader") ch.setFader(clamp01(value));
    else if (what === "mute") ch.setMute(value === 1);
    else throw new Error(`Unbekannte Funktion ${fn}`);
    // No value event here: the UI only shows what the mixer reports back.
  }

  private setOnline(open: boolean): void {
    if (open === this.online) return;
    this.online = open;
    this.emit({ type: "status", status: open ? "online" : "offline" });
  }
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function createSoundcraftPlugin(factory: MixerPortFactory): Plugin<SoundcraftConfig> {
  return {
    id: "soundcraft-ui",
    label: "Soundcraft Ui12/Ui16/Ui24R",
    domain: "audio",
    parseConfig,
    create: (_profile: DeviceProfile, config, emit) => new SoundcraftInstance(config, factory, emit),
  };
}
