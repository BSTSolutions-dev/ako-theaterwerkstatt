import { afterEach, expect, it } from "vitest";
import { Client, login, runCleanup, setup } from "./test-utils.js";

afterEach(runCleanup);

it("two browsers see the same changes without reload", async () => {
  const { port } = await setup();
  const cookie = await login(port, "admin");
  const a = new Client(port, cookie), b = new Client(port, await login(port, "admin"));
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
  const a = new Client(port, await login(port, "admin"));
  await a.ready();
  a.send({ type: "set", device: "mixer-1", fn: "ch1.mute", value: 1 });
  await a.waitFor((m) => m.type === "value" && m.fn === "ch1.mute");
  const snap = await new Client(port, await login(port, "admin")).ready();
  expect(snap.devices.find((d: any) => d.id === "mixer-1").values["ch1.mute"].value).toBe(1);
});

it("shows an outage to all browsers and reports a partial scene", async () => {
  const { port, base } = await setup();
  const cookie = await login(port, "admin");
  const a = new Client(port, cookie), b = new Client(port, cookie);
  await a.ready(); await b.ready();
  const r = await fetch(`${base}/api/sim/mixer-1`, { method: "POST", headers: { cookie }, body: JSON.stringify({ online: false }) });
  expect(r.status).toBe(204);
  await b.waitFor((m) => m.type === "status" && m.status === "offline");
  a.send({ type: "scene", scene: "sprechveranstaltung" });
  const res = await b.waitFor((m) => m.type === "sceneResult");
  expect(res.result.status).toBe("partial");
});

it("answers invalid input with an error and keeps the connection", async () => {
  const { port } = await setup();
  const a = new Client(port, await login(port, "admin"));
  await a.ready();
  a.send({ type: "set", device: "mixer-1", fn: "ch1.fader", value: 7 });
  expect((await a.waitFor((m) => m.type === "error")).message).toBe("Ungültiger Wert");
  a.ws.send("kein json");
  await a.waitFor((m) => m.type === "error" && m.message === "Ungültige Nachricht");
});
