import { createSocket, type Socket } from "node:dgram";
import { lookup } from "node:dns/promises";
import { DeviceOfflineError, type DeviceProfile, type FunctionDef, type Plugin, type PluginEvent, type PluginInstance } from "./plugin.js";

/**
 * Art-Net plugin: sends ArtDMX (OpCode 0x5000) to one node and one universe.
 *
 * Send-only: a sent DMX value is NOT feedback from the fixture, so every function has
 * feedback=false and the core only ever shows these values as "sent".
 *
 * Reachability is separate from values: with `poll` on, the plugin sends ArtPoll to the node and
 * counts it as online only while an ArtPollReply from the node's address keeps arriving. That
 * shows the NODE is alive, not that the fixtures behind it work. With `poll` off, "online" only
 * means the local socket works and the last send was not rejected by the network stack.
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
  /** Send ArtPoll and require ArtPollReply for "online". */
  poll: boolean;
  pollIntervalMs: number;
  /** Local UDP port for receiving replies. Nodes answer to 6454; 0 = any (tests, special setups). */
  listenPort: number;
}

const ARTNET_PORT = 6454;
const HEADER = Buffer.from("Art-Net\0", "latin1");

/** Builds an ArtPoll packet (v14, 14 bytes): TalkToMe 0 = reply only to polls. */
export function buildArtPoll(): Buffer {
  const buf = Buffer.alloc(14);
  HEADER.copy(buf, 0);
  buf.writeUInt16LE(0x2000, 8);
  buf.writeUInt16BE(14, 10);
  return buf;
}

/** True if the datagram is an ArtPollReply (OpCode 0x2100). */
export function isArtPollReply(msg: Buffer): boolean {
  return msg.length >= 10 && msg.subarray(0, 8).equals(HEADER) && msg.readUInt16LE(8) === 0x2100;
}

export interface ArtnetDeps {
  createSocket: () => Socket;
  lookup: (host: string) => Promise<string>;
}
const realDeps: ArtnetDeps = {
  createSocket: () => createSocket({ type: "udp4", reuseAddr: true }),
  lookup: async (host) => (await lookup(host, { family: 4 })).address,
};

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
  private refreshTimer?: NodeJS.Timeout;
  private pollTimer?: NodeJS.Timeout;
  private status: "online" | "offline" | undefined;
  /** Nothing is sent until the first command: a restart must not blackout the room. */
  private active = false;
  private socketReady = false;
  private sendOk = true;
  private lastReply = 0;
  private nodeAddress?: string;

  constructor(private config: ArtnetConfig, private emit: (e: PluginEvent) => void, private deps: ArtnetDeps) {
    this.functions = config.fixtures.map((f) => ({ id: f.id, label: f.name, kind: "level" as const, feedback: false }));
  }

  async start(): Promise<void> {
    const socket = this.deps.createSocket();
    this.socket = socket;
    socket.on("error", () => {
      this.sendOk = false; // e.g. ICMP unreachable; the next successful send or poll clears it
      this.recompute();
    });
    socket.on("message", (msg, rinfo) => {
      // Only a reply from the configured node counts, not any Art-Net device on the network.
      if (isArtPollReply(msg) && rinfo.address === this.nodeAddress) {
        this.lastReply = Date.now();
        this.recompute();
      }
    });
    await new Promise<void>((res, rej) => {
      socket.once("error", rej);
      socket.bind(this.config.listenPort, () => {
        socket.off("error", rej);
        res();
      });
    });
    this.socketReady = true;
    if (this.config.poll) {
      void this.pollOnce();
      this.pollTimer = setInterval(() => void this.pollOnce(), this.config.pollIntervalMs);
      this.pollTimer.unref();
    }
    this.recompute();
  }

  async stop(): Promise<void> {
    clearInterval(this.refreshTimer);
    clearInterval(this.pollTimer);
    this.refreshTimer = this.pollTimer = undefined;
    const s = this.socket;
    this.socket = undefined;
    this.socketReady = false;
    if (s) await new Promise<void>((res) => s.close(() => res()));
  }

  async execute(fn: string, value: number): Promise<void> {
    const fixture = this.config.fixtures.find((f) => f.id === fn);
    if (!fixture) throw new Error(`Unbekannte Funktion: ${fn}`);
    if (this.status !== "online") throw new DeviceOfflineError();
    this.levels[fixture.channel - 1] = Math.round(Math.min(1, Math.max(0, value)) * 255);
    if (!this.active) {
      this.active = true;
      this.refreshTimer = setInterval(() => void this.sendFrame().catch(() => {}), this.config.refreshMs);
      this.refreshTimer.unref();
    }
    await this.sendFrame();
  }

  private async pollOnce(): Promise<void> {
    try {
      this.nodeAddress = await this.deps.lookup(this.config.host);
      await this.sendPacket(buildArtPoll());
    } catch {
      /* sendPacket/lookup failure already lowers reachability via recompute */
      this.sendOk = false;
    }
    this.recompute();
  }

  private sendFrame(): Promise<void> {
    this.seq = this.seq === 255 ? 1 : this.seq + 1; // 0 would disable sequencing
    return this.sendPacket(buildArtDmx(this.config.universe, this.seq, this.levels));
  }

  private sendPacket(packet: Buffer): Promise<void> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new DeviceOfflineError());
    return new Promise((res, rej) => {
      socket.send(packet, this.config.port, this.config.host, (err) => {
        this.sendOk = !err;
        this.recompute();
        if (err) rej(new DeviceOfflineError());
        else res();
      });
    });
  }

  private recompute(): void {
    const reachable = !this.config.poll || Date.now() - this.lastReply <= this.config.pollIntervalMs * 3;
    const status = this.socketReady && this.sendOk && reachable ? "online" : "offline";
    if (status === this.status) return;
    this.status = status;
    this.emit({ type: "status", status });
  }
}

export function createArtnetPlugin(deps: ArtnetDeps = realDeps): Plugin<ArtnetConfig> {
  return {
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
    const poll = c.poll ?? true;
    if (typeof poll !== "boolean") throw new Error("artnet: poll muss true/false sein");
    const pollIntervalMs = c.pollIntervalMs ?? 3000;
    if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 100 || pollIntervalMs > 30000) throw new Error("artnet: pollIntervalMs muss 100..30000 sein");
    const listenPort = c.listenPort ?? ARTNET_PORT;
    if (!Number.isInteger(listenPort) || listenPort < 0 || listenPort > 65535) throw new Error("artnet: ungültiger listenPort");
    return { host: c.host.trim(), port, universe, refreshMs, fixtures: c.fixtures, poll, pollIntervalMs, listenPort };
  },
  create: (_profile: DeviceProfile, config, emit) => new ArtnetInstance(config, emit, deps),
  };
}
export const artnetPlugin = createArtnetPlugin();
