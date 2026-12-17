import { createSocket, type Socket } from "node:dgram";
import { DeviceOfflineError, type DeviceProfile, type FunctionDef, type Plugin, type PluginEvent, type PluginInstance } from "./plugin.js";

/**
 * Art-Net plugin: sends ArtDMX (OpCode 0x5000) to one node and one universe.
 *
 * Send-only: a sent DMX value is NOT feedback from the fixture, so every function has
 * feedback=false and the core only ever shows these values as "sent". "online" means the local
 * UDP socket works and the last send was not rejected by the network stack. It does not mean the
 * node answered (that would need ArtPoll, not implemented yet).
 */
export interface ArtnetFixture {
  id: string;
  name: string;
  /** DMX start address 1..512. One channel, 8 bit, value 0..1 maps to 0..255. */
  channel: number;
}
export interface ArtnetConfig {
  /** IP or hostname of the Art-Net node. Comes from the profile, never from code. */
  host: string;
  port: number;
  /** 15-bit Port-Address (Net/Sub-Net/Universe), 0..32767. */
  universe: number;
  /** Resend interval for the last frame, ms. Nodes expect a steady refresh. */
  refreshMs: number;
  fixtures: ArtnetFixture[];
}

const ARTNET_PORT = 6454;
const HEADER = Buffer.from("Art-Net\0", "latin1");

/** Builds one ArtDMX packet carrying a full 512 channel universe. */
export function buildArtDmx(universe: number, sequence: number, data: Uint8Array): Buffer {
  const length = 512;
  const buf = Buffer.alloc(18 + length);
  HEADER.copy(buf, 0);
  buf.writeUInt16LE(0x5000, 8); // OpCode ArtDmx, little endian
  buf.writeUInt16BE(14, 10); // protocol version
  buf[12] = sequence;
  buf[13] = 0; // physical input port, informational
  buf[14] = universe & 0xff; // SubUni
  buf[15] = (universe >> 8) & 0x7f; // Net
  buf.writeUInt16BE(length, 16);
  buf.set(data.subarray(0, length), 18);
  return buf;
}

class ArtnetInstance implements PluginInstance {
  readonly functions: FunctionDef[];
  private socket?: Socket;
  private levels = new Uint8Array(512);
  private seq = 0;
  private timer?: NodeJS.Timeout;
  private online = false;
  /** Nothing is sent until the first command: a restart must not blackout the room. */
  private active = false;

  constructor(private config: ArtnetConfig, private emit: (e: PluginEvent) => void) {
    this.functions = config.fixtures.map((f) => ({ id: f.id, label: f.name, kind: "level" as const, feedback: false }));
  }

  async start(): Promise<void> {
    const socket = createSocket("udp4");
    this.socket = socket;
    socket.on("error", () => this.setOnline(false)); // async socket errors, e.g. ICMP unreachable
    await new Promise<void>((res, rej) => {
      socket.once("error", rej);
      socket.bind(0, () => {
        socket.off("error", rej);
        res();
      });
    });
    this.setOnline(true);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    const s = this.socket;
    this.socket = undefined;
    if (s) await new Promise<void>((res) => s.close(() => res()));
  }

  async execute(fn: string, value: number): Promise<void> {
    const fixture = this.config.fixtures.find((f) => f.id === fn);
    if (!fixture) throw new Error(`Unbekannte Funktion: ${fn}`);
    this.levels[fixture.channel - 1] = Math.round(Math.min(1, Math.max(0, value)) * 255);
    if (!this.active) {
      this.active = true;
      this.timer = setInterval(() => void this.send().catch(() => {}), this.config.refreshMs);
      this.timer.unref();
    }
    await this.send();
  }

  private send(): Promise<void> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new DeviceOfflineError());
    this.seq = this.seq === 255 ? 1 : this.seq + 1; // 0 would disable sequencing
    const packet = buildArtDmx(this.config.universe, this.seq, this.levels);
    return new Promise((res, rej) => {
      socket.send(packet, this.config.port, this.config.host, (err) => {
        if (err) {
          this.setOnline(false);
          rej(new DeviceOfflineError());
        } else {
          this.setOnline(true);
          res();
        }
      });
    });
  }

  private setOnline(online: boolean): void {
    if (online === this.online) return;
    this.online = online;
    this.emit({ type: "status", status: online ? "online" : "offline" });
  }
}

export const artnetPlugin: Plugin<ArtnetConfig> = {
  id: "artnet",
  label: "Art-Net (DMX über Netzwerk)",
  domain: "light",
  parseConfig(raw) {
    const c = raw as Partial<ArtnetConfig> | null;
    if (typeof c?.host !== "string" || c.host.trim() === "") throw new Error("artnet: host fehlt");
    const port = c.port ?? ARTNET_PORT;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("artnet: ungültiger Port");
    const universe = c.universe ?? 0;
    if (!Number.isInteger(universe) || universe < 0 || universe > 32767) throw new Error("artnet: Universum muss 0..32767 sein");
    const refreshMs = c.refreshMs ?? 1000;
    if (!Number.isInteger(refreshMs) || refreshMs < 100 || refreshMs > 4000) throw new Error("artnet: refreshMs muss 100..4000 sein");
    if (!Array.isArray(c.fixtures) || c.fixtures.length === 0) throw new Error("artnet: fixtures fehlt");
    const ids = new Set<string>();
    const channels = new Set<number>();
    for (const f of c.fixtures) {
      if (typeof f?.id !== "string" || !/^[a-z0-9][a-z0-9.-]*$/.test(f.id) || typeof f.name !== "string" || ids.has(f.id)) {
        throw new Error("artnet: ungültige Fixture");
      }
      if (!Number.isInteger(f.channel) || f.channel < 1 || f.channel > 512) throw new Error(`artnet: Kanal von ${f.id} muss 1..512 sein`);
      if (channels.has(f.channel)) throw new Error(`artnet: Kanal ${f.channel} doppelt belegt`);
      ids.add(f.id);
      channels.add(f.channel);
    }
    return { host: c.host.trim(), port, universe, refreshMs, fixtures: c.fixtures };
  },
  create: (_profile: DeviceProfile, config, emit) => new ArtnetInstance(config, emit),
};
