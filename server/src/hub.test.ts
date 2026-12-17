import { afterEach, describe, expect, it } from "vitest";
import { Hub, type HubEvent } from "./hub.js";
import { simControls, simDimmerPlugin, simMixerPlugin } from "./plugins-sim.js";
import { DEFAULT_PROFILES, DEFAULT_SCENES, validateProfile } from "./profiles.js";
import { PluginRegistry } from "./registry.js";

function registry() {
  const r = new PluginRegistry();
  r.register(simMixerPlugin);
  r.register(simDimmerPlugin);
  return r;
}

let hubs: Hub[] = [];
async function makeHub() {
  const hub = new Hub(registry(), DEFAULT_PROFILES, DEFAULT_SCENES);
  await hub.start();
  hubs.push(hub);
  return hub;
}
afterEach(async () => {
  for (const h of hubs) await h.stop();
  hubs = [];
});

const dev = (hub: Hub, id: string) => hub.snapshot().devices.find((d) => d.id === id)!;

describe("scene Sprechveranstaltung", () => {
  it("controls light and sound together", async () => {
    const hub = await makeHub();
    const res = await hub.applyScene("sprechveranstaltung");
    expect(res.status).toBe("applied");
    expect(dev(hub, "mixer-1").values["ch1.fader"]).toEqual({ value: 0.7, source: "device" });
    expect(dev(hub, "dimmer-buehne").values["level"]).toEqual({ value: 0.8, source: "sent" });
  });

  it("runs the reachable part and reports the outage when the mixer is offline", async () => {
    const hub = await makeHub();
    simControls.get("mixer-1")!.setOnline(false);
    const res = await hub.applyScene("sprechveranstaltung");
    expect(res.status).toBe("partial");
    expect(res.parts.filter((p) => !p.ok).every((p) => p.device === "mixer-1" && p.error)).toBe(true);
    expect(dev(hub, "dimmer-buehne").values["level"]?.value).toBe(0.8);
    expect(dev(hub, "mixer-1").status).toBe("offline");
  });

  it("reports failed when nothing is reachable", async () => {
    const hub = await makeHub();
    for (const id of ["mixer-1", "dimmer-buehne", "dimmer-publikum"]) simControls.get(id)!.setOnline(false);
    expect((await hub.applyScene("sprechveranstaltung")).status).toBe("failed");
  });
});

describe("live state", () => {
  it("never marks a sent DMX-like value as device feedback", async () => {
    const hub = await makeHub();
    await hub.set("dimmer-buehne", "level", 0.4);
    expect(dev(hub, "dimmer-buehne").values["level"]?.source).toBe("sent");
  });

  it("takes changes from the mixer's own surface as feedback", async () => {
    const hub = await makeHub();
    const events: HubEvent[] = [];
    hub.subscribe((e) => events.push(e));
    simControls.get("mixer-1")!.external("ch2.fader", 0.9);
    expect(events).toContainEqual({ type: "value", device: "mixer-1", fn: "ch2.fader", entry: { value: 0.9, source: "device" } });
  });

  it("keeps the last value when a device drops, and does not replay it on return", async () => {
    const hub = await makeHub();
    await hub.set("mixer-1", "ch1.fader", 0.2);
    simControls.get("mixer-1")!.setOnline(false);
    expect(dev(hub, "mixer-1").values["ch1.fader"]?.value).toBe(0.2); // stale, UI marks it
    await expect(hub.set("mixer-1", "ch1.fader", 0.3)).rejects.toThrow("Verbindung verloren");
    simControls.get("mixer-1")!.setOnline(true);
    expect(dev(hub, "mixer-1").status).toBe("online");
  });

  it("sends no commands on start or reconnect", async () => {
    const hub = await makeHub();
    // the sim instance logs every command it receives; none must exist
    const instance = (hub as any).devices.get("mixer-1").instance;
    simControls.get("mixer-1")!.setOnline(false);
    simControls.get("mixer-1")!.setOnline(true);
    expect(instance.received).toEqual([]);
    expect((hub as any).devices.get("dimmer-buehne").instance.received).toEqual([]);
    expect(dev(hub, "dimmer-buehne").values).toEqual({}); // unknown until commanded
  });

  it("rejects invalid commands", async () => {
    const hub = await makeHub();
    await expect(hub.set("nope", "x", 0)).rejects.toThrow();
    await expect(hub.set("mixer-1", "ch1.fader", 1.5)).rejects.toThrow("Ungültiger Wert");
    await expect(hub.set("mixer-1", "ch1.mute", 0.5)).rejects.toThrow("Ungültiger Wert");
    await expect(hub.set("mixer-1", "ch9.fader", 0.5)).rejects.toThrow("Unbekannte Funktion");
  });
});

describe("profiles", () => {
  it("validates against the plugin", () => {
    const r = registry();
    expect(() => validateProfile(DEFAULT_PROFILES[0]!, r)).not.toThrow();
    expect(() => validateProfile({ ...DEFAULT_PROFILES[0]!, plugin: "weg" }, r)).toThrow("Unbekanntes Plugin");
    expect(() => validateProfile({ ...DEFAULT_PROFILES[0]!, config: { channels: [] } }, r)).toThrow();
    expect(() => validateProfile({ ...DEFAULT_PROFILES[0]!, id: "192.168.1.5" }, r)).toThrow("Ungültige Geräte-ID"); // no IPs as ids
  });

  it("does not start disabled profiles", async () => {
    const hub = new Hub(registry(), [{ ...DEFAULT_PROFILES[1]!, enabled: false }], []);
    await hub.start();
    expect(hub.snapshot().devices).toEqual([]);
  });
});
