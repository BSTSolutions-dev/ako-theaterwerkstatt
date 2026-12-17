import { createSocket, type Socket } from "node:dgram";
import { afterEach, describe, expect, it } from "vitest";
import { Hub } from "./hub.js";
import { artnetPlugin, buildArtDmx, buildArtPoll, createArtnetPlugin, isArtPollReply } from "./plugin-artnet.js";
import { PluginRegistry } from "./registry.js";

const received: Buffer[] = [];
let node: Socket | undefined;
let hub: Hub | undefined;
/** The fake node answers ArtPoll while true. */
let replying = true;
const polls: Buffer[] = [];

function pollReply(): Buffer {
  const b = Buffer.alloc(239);
  Buffer.from("Art-Net\0", "latin1").copy(b, 0);
  b.writeUInt16LE(0x2100, 8);
  return b;
}

async function startNode(): Promise<number> {
  received.length = 0;
  polls.length = 0;
  replying = true;
  node = createSocket("udp4");
  node.on("message", (m, rinfo) => {
    if (m.readUInt16LE(8) === 0x2000) {
      polls.push(m);
      // Real nodes answer to port 6454; the test plugin listens on an ephemeral port instead.
      if (replying) node!.send(pollReply(), rinfo.port, rinfo.address);
    } else received.push(m);
  });
  await new Promise<void>((r) => node!.bind(0, "127.0.0.1", () => r()));
  return node.address().port;
}
async function makeHub(port: number, extra: object = {}, plugin = artnetPlugin) {
  const r = new PluginRegistry();
  r.register(plugin);
  hub = new Hub(r, [{ id: "licht", name: "Licht", plugin: "artnet", enabled: true,
    config: { host: "127.0.0.1", port, universe: 3, refreshMs: 100, pollIntervalMs: 100, listenPort: 0, fixtures: [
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
    expect(polls.length).toBeGreaterThan(0);
    expect(device().status).toBe("online");
  });

  it("sends the value, refreshes it and reports it only as 'sent', never as device feedback", async () => {
    const port = await startNode();
    await makeHub(port);
    await wait(100);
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
    await wait(100);
    await hub!.set("licht", "buehne", 1);
    await hub!.set("licht", "publikum", 0.2);
    await wait(150);
    const last = received.at(-1)!;
    expect(last[18]).toBe(255);
    expect(last[18 + 4]).toBe(51);
  });

  it("stays offline and sends no DMX while the node does not answer ArtPoll", async () => {
    const port = await startNode();
    replying = false;
    await makeHub(port);
    await wait(250);
    expect(device().status).toBe("offline");
    await expect(hub!.set("licht", "buehne", 1)).rejects.toThrow();
    expect(received).toHaveLength(0);
  });

  it("goes offline when the node stops answering and recovers when it answers again", async () => {
    const port = await startNode();
    await makeHub(port);
    await wait(150);
    expect(device().status).toBe("online");
    replying = false;
    await wait(600); // > 3 poll intervals
    expect(device().status).toBe("offline");
    replying = true;
    await wait(300);
    expect(device().status).toBe("online");
    await hub!.set("licht", "buehne", 0.5);
  });

  it("ignores ArtPollReply from another address", async () => {
    const port = await startNode();
    replying = false;
    await makeHub(port);
    // a stranger on another loopback address answers; the plugin only trusts the configured node
    const stranger = createSocket("udp4");
    await new Promise<void>((r) => stranger.bind(0, "127.0.0.2", () => r()));
    const events: string[] = [];
    hub!.subscribe((e) => e.type === "status" && events.push(e.status));
    await new Promise<void>((r) => stranger.send(pollReply(), (hub as any).devices.get("licht").instance.socket.address().port, "127.0.0.1", () => r()));
    await wait(150);
    stranger.close();
    expect(device().status).toBe("offline");
  });

  it("goes offline on a send error and recovers once sending works again", async () => {
    const port = await startNode();
    let failing = false;
    const plugin = createArtnetPlugin({
      createSocket: () => {
        const s = createSocket("udp4");
        const send = s.send.bind(s) as (...a: any[]) => void;
        (s as any).send = (...a: any[]) => {
          const cb = a.at(-1) as (e: Error | null) => void;
          if (failing) cb(new Error("EHOSTUNREACH"));
          else send(...a);
        };
        return s;
      },
      lookup: async () => "127.0.0.1",
    });
    await makeHub(port, {}, plugin);
    await wait(150);
    expect(device().status).toBe("online");
    failing = true;
    await wait(250);
    expect(device().status).toBe("offline");
    failing = false;
    await wait(300);
    expect(device().status).toBe("online");
  });

  it("works without polling (poll:false) and then reports online from the local socket only", async () => {
    const port = await startNode();
    replying = false;
    await makeHub(port, { poll: false });
    expect(device().status).toBe("online");
    await hub!.set("licht", "buehne", 1);
    await wait(50);
    expect(received.length).toBeGreaterThan(0);
    expect(polls).toHaveLength(0);
  });
});

describe("ArtPoll packets", () => {
  it("builds a v14 ArtPoll and recognises ArtPollReply", () => {
    const p = buildArtPoll();
    expect(p.length).toBe(14);
    expect(p.readUInt16LE(8)).toBe(0x2000);
    expect(p.readUInt16BE(10)).toBe(14);
    expect(isArtPollReply(pollReply())).toBe(true);
    expect(isArtPollReply(p)).toBe(false);
    expect(isArtPollReply(Buffer.from("garbage"))).toBe(false);
  });
});
