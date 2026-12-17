import { createSocket, type Socket } from "node:dgram";
import { afterEach, describe, expect, it } from "vitest";
import { Hub } from "./hub.js";
import { artnetPlugin, buildArtDmx } from "./plugin-artnet.js";
import { PluginRegistry } from "./registry.js";

const received: Buffer[] = [];
let node: Socket | undefined;
let hub: Hub | undefined;

async function startNode(): Promise<number> {
  received.length = 0;
  node = createSocket("udp4");
  node.on("message", (m) => received.push(m));
  await new Promise<void>((r) => node!.bind(0, "127.0.0.1", () => r()));
  return node.address().port;
}
async function makeHub(port: number, extra: object = {}) {
  const r = new PluginRegistry();
  r.register(artnetPlugin);
  hub = new Hub(r, [{ id: "licht", name: "Licht", plugin: "artnet", enabled: true,
    config: { host: "127.0.0.1", port, universe: 3, refreshMs: 100, fixtures: [
      { id: "buehne", name: "Bühne", channel: 1 }, { id: "publikum", name: "Publikum", channel: 5 }], ...extra } }], []);
  await hub.start();
  return hub;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const device = () => hub!.snapshot().devices.find((d) => d.id === "licht")!;

afterEach(async () => {
  await hub?.stop();
  hub = undefined;
  await new Promise<void>((r) => (node ? node.close(() => r()) : r()));
  node = undefined;
});

describe("ArtDMX packet", () => {
  it("has the Art-Net header, universe split and 512 data bytes", () => {
    const data = new Uint8Array(512);
    data[0] = 200;
    const p = buildArtDmx(0x1234, 7, data);
    expect(p.subarray(0, 8).toString("latin1")).toBe("Art-Net\0");
    expect(p.readUInt16LE(8)).toBe(0x5000);
    expect(p.readUInt16BE(10)).toBe(14);
    expect(p[12]).toBe(7);
    expect(p[14]).toBe(0x34); // SubUni
    expect(p[15]).toBe(0x12); // Net
    expect(p.readUInt16BE(16)).toBe(512);
    expect(p.length).toBe(18 + 512);
    expect(p[18]).toBe(200);
  });
});

describe("config", () => {
  const ok = { host: "node.local", fixtures: [{ id: "a", name: "A", channel: 1 }] };
  it("applies defaults", () => {
    expect(artnetPlugin.parseConfig(ok)).toMatchObject({ port: 6454, universe: 0, refreshMs: 1000 });
  });
  it.each([
    [{ ...ok, host: "" }],
    [{ ...ok, universe: 40000 }],
    [{ ...ok, fixtures: [] }],
    [{ ...ok, fixtures: [{ id: "a", name: "A", channel: 513 }] }],
    [{ ...ok, fixtures: [{ id: "a", name: "A", channel: 1 }, { id: "b", name: "B", channel: 1 }] }],
    [{ ...ok, refreshMs: 10 }],
  ])("rejects invalid config %#", (cfg) => {
    expect(() => artnetPlugin.parseConfig(cfg)).toThrow();
  });
});

describe("artnet device via hub", () => {
  it("sends nothing at startup (no blackout on restart)", async () => {
    const port = await startNode();
    await makeHub(port);
    await wait(300);
    expect(received).toHaveLength(0);
    expect(device().status).toBe("online");
  });

  it("sends the value, refreshes it and reports it only as 'sent', never as device feedback", async () => {
    const port = await startNode();
    await makeHub(port);
    await hub!.set("licht", "buehne", 0.5);
    await wait(350);
    expect(received.length).toBeGreaterThanOrEqual(3); // first frame + refreshes
    const p = received[0]!;
    expect(p[14]).toBe(3);
    expect(p[18]).toBe(128);
    expect(p[18 + 4]).toBe(0);
    expect(device().values["buehne"]?.source).toBe("sent");
    expect(device().functions.find((f) => f.id === "buehne")?.feedback).toBe(false);
  });

  it("keeps other channels when one changes", async () => {
    const port = await startNode();
    await makeHub(port);
    await hub!.set("licht", "buehne", 1);
    await hub!.set("licht", "publikum", 0.2);
    await wait(150);
    const last = received.at(-1)!;
    expect(last[18]).toBe(255);
    expect(last[18 + 4]).toBe(51);
  });
});
