import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AccountStore, canUse } from "./accounts.js";
import { Client, login, PASSWORD, runCleanup, setup } from "./test-utils.js";

afterEach(runCleanup);

const ALL = ["live", "scene.run", "scene.edit", "config"] as const;
const val = (hub: any, dev: string, fn: string) => hub.snapshot().devices.find((d: any) => d.id === dev).values[fn];
const open = async (port: number, name: string) => {
  const c = new Client(port, await login(port, name));
  await c.ready();
  return c;
};
// "licht" may only use the lights, "ton" only the mixer
const world = () =>
  setup(
    { licht: [...ALL], ton: [...ALL], leer: [...ALL], admin: [...ALL] },
    { licht: ["dimmer-buehne", "dimmer-publikum"], ton: ["mixer-1"], leer: [], admin: ["*"] },
  );

describe("live control is scoped to the account's devices", () => {
  it("allows its own devices and refuses the others", async () => {
    const { port, hub } = await world();
    const c = await open(port, "licht");
    c.send({ type: "set", device: "mixer-1", fn: "ch1.fader", value: 1 });
    await c.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung" && m.device === "mixer-1");
    expect(val(hub, "mixer-1", "ch1.fader")?.value).toBe(0.5); // untouched
    c.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 0.3 });
    await c.waitFor((m) => m.type === "value" && m.device === "dimmer-buehne");
    expect(val(hub, "dimmer-buehne", "level")?.value).toBe(0.3);
  });

  it("an account with no devices can connect but control nothing", async () => {
    const { port, hub } = await world();
    const c = await open(port, "leer");
    for (const [device, fn] of [["mixer-1", "ch1.mute"], ["dimmer-buehne", "level"]] as const) c.send({ type: "set", device, fn, value: 1 });
    await c.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
    await c.expectNone((m) => m.type === "value");
    c.send({ type: "scene", scene: "sprechveranstaltung" });
    expect((await c.waitFor((m) => m.type === "sceneResult")).result.status).toBe("failed");
    expect(val(hub, "dimmer-buehne", "level")).toBeUndefined();
  });

  it("'*' covers devices that are added later", () => {
    expect(canUse({ interfaces: ["*"] }, "irgendein-neues-geraet")).toBe(true);
    expect(canUse({ interfaces: ["mixer-1"] }, "mixer-1")).toBe(true);
    expect(canUse({ interfaces: ["mixer-1"] }, "mixer-2")).toBe(false);
    expect(canUse({ interfaces: [] }, "mixer-1")).toBe(false);
  });

  it("a change of the device list applies to an open connection at once", async () => {
    const { port, hub, accounts } = await world();
    const c = await open(port, "licht");
    accounts.setInterfaces(accounts.byName("licht")!.id, []);
    c.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 0.9 });
    await c.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
    expect(val(hub, "dimmer-buehne", "level")).toBeUndefined();
  });
});

describe("scenes only reach devices the account may use", () => {
  it("running a shared scene applies the permitted part and reports the rest as refused", async () => {
    const { port, hub } = await world();
    const c = await open(port, "licht");
    c.send({ type: "scene", scene: "sprechveranstaltung" });
    const r = (await c.waitFor((m) => m.type === "sceneResult")).result;
    expect(r.status).toBe("partial");
    expect(r.parts.filter((p: any) => !p.ok).every((p: any) => p.device === "mixer-1" && p.error === "Keine Berechtigung")).toBe(true);
    expect(val(hub, "dimmer-buehne", "level")?.value).toBe(0.8);
    expect(val(hub, "mixer-1", "ch1.fader")?.value).toBe(0.5); // mixer untouched
  });

  it("a scene cannot be saved with an action on a device the author may not use", async () => {
    const { port, hub } = await world();
    const c = await open(port, "licht");
    const draft = (device: string, fn: string) => ({ name: "Test", actions: [{ device, fn, value: 0.5 }] });
    c.send({ type: "scene.save", scene: draft("mixer-1", "ch1.fader"), password: PASSWORD });
    await c.waitFor((m) => m.type === "error" && m.message.startsWith("Keine Berechtigung"));
    await c.expectNone((m) => m.type === "sceneSaved");
    expect(hub.allScenes().length).toBe(1);
    c.send({ type: "scene.save", scene: draft("dimmer-buehne", "level"), password: PASSWORD });
    await c.waitFor((m) => m.type === "sceneSaved");
  });

  it("a scene cannot be smuggled in by editing an existing own scene", async () => {
    const { port, hub } = await world();
    const c = await open(port, "licht");
    c.send({ type: "scene.save", scene: { name: "Mein Licht", actions: [{ device: "dimmer-buehne", fn: "level", value: 0.2 }] }, password: PASSWORD });
    await c.waitFor((m) => m.type === "sceneSaved");
    const id = hub.allScenes().find((s) => s.owner)!.id;
    c.send({ type: "scene.save", scene: { id, name: "Mein Licht", actions: [{ device: "mixer-1", fn: "ch1.mute", value: 1 }] }, password: PASSWORD });
    await c.waitFor((m) => m.type === "error" && m.message.startsWith("Keine Berechtigung"));
    expect(hub.allScenes().find((s) => s.id === id)!.actions[0]!.device).toBe("dimmer-buehne");
  });

  it("a scene touching devices outside the account cannot be edited or deleted by it", async () => {
    const { port, hub } = await world();
    // "licht" has every right but only the lights: it must not change or delete the shared scene that also drives the mixer
    const c = await open(port, "licht");
    c.send({ type: "scene.delete", scene: "sprechveranstaltung", password: PASSWORD });
    await c.waitFor((m) => m.type === "error");
    expect(hub.allScenes().some((s) => s.id === "sprechveranstaltung")).toBe(true);
    const admin = await open(port, "admin"); // all devices: allowed
    admin.send({ type: "scene.save", scene: { id: "sprechveranstaltung", name: "Sprechen", actions: [{ device: "dimmer-buehne", fn: "level", value: 0.4 }] }, password: PASSWORD });
    await admin.waitFor((m) => m.type === "sceneSaved");
  });
});

describe("administration", () => {
  const call = async (base: string, cookie: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method, headers: { cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text();
    return { status: r.status, body: t ? JSON.parse(t) : undefined };
  };

  it("sets devices when creating and changing accounts, and rejects unknown devices", async () => {
    const { base, port, accounts } = await world();
    const cookie = await login(port, "admin");
    const make = (interfaces?: unknown) => call(base, cookie, "POST", "/api/accounts", { username: "neu", password: "langes passwort", rights: ["scene.run"], interfaces, adminPassword: PASSWORD });
    expect((await make(["gibt-es-nicht"])).status).toBe(400);
    expect((await make("mixer-1")).status).toBe(400);
    expect(accounts.byName("neu")).toBeUndefined();
    const ok = await make(["mixer-1"]);
    expect(ok.status).toBe(201);
    expect(ok.body.interfaces).toEqual(["mixer-1"]);
    const id = ok.body.id;
    expect((await call(base, cookie, "PATCH", `/api/accounts/${id}`, { interfaces: ["*"], adminPassword: PASSWORD })).status).toBe(200);
    expect(accounts.byId(id)!.interfaces).toEqual(["*"]);
    expect((await call(base, cookie, "PATCH", `/api/accounts/${id}`, { interfaces: ["nope"], adminPassword: PASSWORD })).status).toBe(400);
    expect(accounts.byId(id)!.interfaces).toEqual(["*"]);
  });

  it("a new account without a device list gets no devices", async () => {
    const { base, port } = await world();
    const r = await call(base, await login(port, "admin"), "POST", "/api/accounts", { username: "neu", password: "langes passwort", rights: ["live"], adminPassword: PASSWORD });
    expect(r.body.interfaces).toEqual([]);
  });

  it("accounts files from before interfaces existed stay unrestricted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-acc-"));
    const file = join(dir, "accounts.json");
    writeFileSync(file, JSON.stringify([{ id: "a1", username: "alt", passwordHash: "x", rights: ["live"], disabled: false }]));
    expect(new AccountStore(file).byName("alt")!.interfaces).toEqual(["*"]);
  });
});
