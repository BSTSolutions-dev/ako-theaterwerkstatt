import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import WebSocket from "ws";
import { Hub } from "./hub.js";
import { simDimmerPlugin, simMixerPlugin } from "./plugins-sim.js";
import { DEFAULT_PROFILES, DEFAULT_SCENES } from "./profiles.js";
import { PluginRegistry } from "./registry.js";
import { createApp } from "./server.js";

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

async function setup() {
  const r = new PluginRegistry();
  r.register(simMixerPlugin);
  r.register(simDimmerPlugin);
  const hub = new Hub(r, DEFAULT_PROFILES, DEFAULT_SCENES);
  await hub.start();
  const app = createApp({ hub, simControls: true });
  await new Promise<void>((res) => app.listen(0, "127.0.0.1", res));
  cleanup.push(() => hub.stop(), () => new Promise<void>((res) => app.close(() => res())));
  return { hub, port: (app.address() as AddressInfo).port };
}

class Client {
  msgs: any[] = [];
  ws: WebSocket;
  constructor(port: number) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on("message", (d) => this.msgs.push(JSON.parse(d.toString())));
    cleanup.push(() => this.ws.close());
  }
  ready() { return this.waitFor((m) => m.type === "snapshot"); }
  send(m: unknown) { this.ws.send(JSON.stringify(m)); }
  async waitFor(pred: (m: any) => boolean): Promise<any> {
    for (let i = 0; i < 200; i++) {
      const m = this.msgs.find(pred);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("timeout, got " + JSON.stringify(this.msgs.map((m) => m.type)));
  }
}

it("two browsers see the same changes without reload", async () => {
  const { port } = await setup();
  const a = new Client(port), b = new Client(port);
  await a.ready(); await b.ready();
  a.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 0.6 });
  const m = await b.waitFor((m) => m.type === "value" && m.fn === "level");
  expect(m.entry).toEqual({ value: 0.6, source: "sent" });
  b.send({ type: "scene", scene: "sprechveranstaltung" });
  const res = await a.waitFor((m) => m.type === "sceneResult");
  expect(res.result.status).toBe("applied");
});

it("a late browser gets the current state in its snapshot", async () => {
  const { port } = await setup();
  const a = new Client(port);
  await a.ready();
  a.send({ type: "set", device: "mixer-1", fn: "ch1.mute", value: 1 });
  await a.waitFor((m) => m.type === "value" && m.fn === "ch1.mute");
  const late = new Client(port);
  const snap = await late.ready();
  expect(snap.devices.find((d: any) => d.id === "mixer-1").values["ch1.mute"].value).toBe(1);
});

it("shows an outage to all browsers and reports a partial scene", async () => {
  const { port } = await setup();
  const a = new Client(port), b = new Client(port);
  await a.ready(); await b.ready();
  const r = await fetch(`http://127.0.0.1:${port}/api/sim/mixer-1`, { method: "POST", body: JSON.stringify({ online: false }) });
  expect(r.status).toBe(204);
  await b.waitFor((m) => m.type === "status" && m.status === "offline");
  a.send({ type: "scene", scene: "sprechveranstaltung" });
  const res = await b.waitFor((m) => m.type === "sceneResult");
  expect(res.result.status).toBe("partial");
});

it("answers invalid input with an error and keeps the connection", async () => {
  const { port } = await setup();
  const a = new Client(port);
  await a.ready();
  a.send({ type: "set", device: "mixer-1", fn: "ch1.fader", value: 7 });
  expect((await a.waitFor((m) => m.type === "error")).message).toBe("Ungültiger Wert");
  a.ws.send("kein json");
  await a.waitFor((m) => m.type === "error" && m.message === "Ungültige Nachricht");
});
