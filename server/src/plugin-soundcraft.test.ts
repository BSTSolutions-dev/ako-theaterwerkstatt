import { afterEach, describe, expect, it } from "vitest";
import { Hub } from "./hub.js";
import { createSoundcraftPlugin, type ChannelKind, type MixerChannelPort, type MixerPort } from "./plugin-soundcraft.js";
import { simDimmerPlugin } from "./plugins-sim.js";
import { validateProfile, type Scene } from "./profiles.js";
import { PluginRegistry } from "./registry.js";
import type { DeviceProfile } from "./plugin.js";

/** Fake mixer connection that, like the real mixer, reports every change back. */
class FakeMixer implements MixerPort {
  open = false;
  connectError = false;
  sent: string[] = [];
  hosts: string[] = [];
  private conn = new Set<(o: boolean) => void>();
  private chans = new Map<string, { fader: number; mute: boolean; f: Set<(v: number) => void>; m: Set<(v: boolean) => void> }>();

  async connect() {
    if (this.connectError) throw new Error("unreachable");
  }
  async disconnect() {
    this.setOpen(false);
  }
  onConnection(cb: (o: boolean) => void) {
    this.conn.add(cb);
    return () => this.conn.delete(cb);
  }
  setOpen(o: boolean) {
    this.open = o;
    for (const c of this.conn) c(o);
  }
  private ch(type: ChannelKind, n: number) {
    const k = `${type}${n}`;
    if (!this.chans.has(k)) this.chans.set(k, { fader: 0.5, mute: false, f: new Set(), m: new Set() });
    return this.chans.get(k)!;
  }
  channel(type: ChannelKind, n: number): MixerChannelPort {
    const c = this.ch(type, n);
    return {
      onFader: (cb) => (c.f.add(cb), cb(c.fader), () => c.f.delete(cb)),
      onMute: (cb) => (c.m.add(cb), cb(c.mute), () => c.m.delete(cb)),
      setFader: (v) => {
        this.sent.push(`${type}${n}.fader=${v}`);
        c.fader = v;
        c.f.forEach((cb) => cb(v));
      },
      setMute: (m) => {
        this.sent.push(`${type}${n}.mute=${m}`);
        c.mute = m;
        c.m.forEach((cb) => cb(m));
      },
    };
  }
  /** A change made on the mixer itself. */
  external(type: ChannelKind, n: number, v: number) {
    const c = this.ch(type, n);
    c.fader = v;
    c.f.forEach((cb) => cb(v));
  }
}

const profile = (config: unknown): DeviceProfile => ({ id: "ui-1", name: "Ui24R", plugin: "soundcraft-ui", enabled: true, config });
const cfg = { host: "mixer.test.invalid", channels: [{ id: "ch1", name: "Rednerpult", type: "input", number: 1 }] };
const scene: Scene = { id: "s", name: "S", actions: [
  { device: "ui-1", fn: "ch1.fader", value: 0.7 },
  { device: "dim", fn: "level", value: 0.8 },
] };

let hubs: Hub[] = [];
afterEach(async () => {
  for (const h of hubs.splice(0)) await h.stop();
});
async function setup() {
  const mixer = new FakeMixer();
  const reg = new PluginRegistry();
  reg.register(createSoundcraftPlugin((host) => ((mixer.hosts.push(host), mixer))));
  reg.register(simDimmerPlugin);
  const hub = new Hub(reg, [profile(cfg), { id: "dim", name: "D", plugin: "sim-dimmer", enabled: true, config: {} }], [scene]);
  await hub.start();
  hubs.push(hub);
  const dev = () => hub.snapshot().devices.find((d) => d.id === "ui-1")!;
  return { mixer, hub, dev };
}

describe("soundcraft-ui plugin (fake mixer, no hardware)", () => {
  it("takes the host from the profile and starts offline until the connection opens", async () => {
    const { mixer, dev } = await setup();
    expect(mixer.hosts).toEqual(["mixer.test.invalid"]);
    expect(dev().status).toBe("offline");
    mixer.setOpen(true);
    expect(dev().status).toBe("online");
    expect(dev().values["ch1.fader"]).toEqual({ value: 0.5, source: "device" });
  });

  it("does not block server start when the mixer is unreachable", async () => {
    const mixer = new FakeMixer();
    mixer.connectError = true;
    const reg = new PluginRegistry();
    reg.register(createSoundcraftPlugin(() => mixer));
    const hub = new Hub(reg, [profile(cfg)], []);
    await hub.start();
    hubs.push(hub);
    expect(hub.snapshot().devices[0]!.status).toBe("offline");
  });

  it("sends nothing at start and shows a value only after the mixer reports it", async () => {
    const { mixer, hub, dev } = await setup();
    mixer.setOpen(true);
    expect(mixer.sent).toEqual([]);
    await hub.set("ui-1", "ch1.fader", 0.9);
    expect(mixer.sent).toEqual(["input1.fader=0.9"]);
    expect(dev().values["ch1.fader"]).toEqual({ value: 0.9, source: "device" });
    await hub.set("ui-1", "ch1.mute", 1);
    expect(dev().values["ch1.mute"]!.value).toBe(1);
  });

  it("picks up changes made on the mixer itself", async () => {
    const { mixer, dev } = await setup();
    mixer.setOpen(true);
    mixer.external("input", 1, 0.25);
    expect(dev().values["ch1.fader"]!.value).toBe(0.25);
  });

  it("rejects commands while disconnected and runs the reachable scene part", async () => {
    const { mixer, hub } = await setup();
    mixer.setOpen(true);
    mixer.setOpen(false);
    await expect(hub.set("ui-1", "ch1.fader", 0.3)).rejects.toThrow("Verbindung verloren");
    expect(mixer.sent).toEqual([]);
    const res = await hub.applyScene("s");
    expect(res.status).toBe("partial");
    expect(res.parts.find((p) => p.device === "ui-1")!.ok).toBe(false);
    expect(res.parts.find((p) => p.device === "dim")!.ok).toBe(true);
  });

  it("recovers after reconnect", async () => {
    const { mixer, hub, dev } = await setup();
    mixer.setOpen(true);
    mixer.setOpen(false);
    mixer.setOpen(true);
    expect(dev().status).toBe("online");
    await hub.set("ui-1", "ch1.fader", 0.4);
    expect(mixer.sent).toEqual(["input1.fader=0.4"]);
  });
});

describe("soundcraft-ui config", () => {
  const reg = new PluginRegistry();
  reg.register(createSoundcraftPlugin(() => new FakeMixer()));
  const bad = (c: unknown) => expect(() => validateProfile(profile(c), reg)).toThrow();
  it("accepts a valid profile", () => expect(() => validateProfile(profile(cfg), reg)).not.toThrow());
  it("rejects missing, URL-like or port-bearing hosts", () => {
    for (const host of [undefined, "", "ws://10.0.0.1", "10.0.0.1:80", "a b", "x/y"]) bad({ ...cfg, host });
  });
  it("rejects bad channels", () => {
    bad({ ...cfg, channels: [] });
    bad({ ...cfg, channels: [{ id: "A!", name: "x", type: "input", number: 1 }] });
    bad({ ...cfg, channels: [{ id: "a", name: "x", type: "input", number: 0 }] });
    bad({ ...cfg, channels: [{ id: "a", name: "x", type: "line", number: 3 }] });
    bad({ ...cfg, channels: [{ id: "a", name: "x", type: "bogus", number: 1 }] });
    bad({ ...cfg, channels: [{ id: "a", name: "x", type: "input", number: 1 }, { id: "b", name: "y", type: "input", number: 1 }] });
  });
});
