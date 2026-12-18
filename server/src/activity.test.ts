import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ActivityLog } from "./activity.js";
import { Client, login, PASSWORD, runCleanup, setup } from "./test-utils.js";

afterEach(runCleanup);

const ALL = ["live", "scene.run", "scene.edit", "config"] as const;
const texts = (log: ActivityLog, user?: string) => log.list(user).map((e) => `${e.user}: ${e.detail}`);
const open = async (port: number, name: string) => {
  const c = new Client(port, await login(port, name));
  await c.ready();
  return c;
};

describe("the log itself", () => {
  it("keeps only the most recent entries", () => {
    const log = new ActivityLog(undefined, 5);
    for (let i = 0; i < 12; i++) log.add("anna", "login", `Eintrag ${i}`);
    expect(log.list().map((e) => e.detail)).toEqual(["Eintrag 11", "Eintrag 10", "Eintrag 9", "Eintrag 8", "Eintrag 7"]);
  });

  it("merges a burst of changes to one control into one entry, but not other controls or users", () => {
    let t = 1000;
    const log = new ActivityLog(undefined, 50, () => t);
    for (let v = 10; v <= 50; v += 10) { log.add("anna", "set", `Fader ${v} %`, "mixer/ch1"); t += 100; }
    expect(log.list().length).toBe(1);
    expect(log.list()[0]!.detail).toBe("Fader 50 %");
    log.add("anna", "set", "Anderer Fader", "mixer/ch2");
    log.add("ben", "set", "Fader 60 %", "mixer/ch2");
    expect(log.list().length).toBe(3);
    t += 6000;
    log.add("ben", "set", "Fader 70 %", "mixer/ch2"); // pause: a new entry
    expect(log.list().length).toBe(4);
  });

  it("lists per user, newest first, and respects the limit", () => {
    const log = new ActivityLog();
    log.add("anna", "login", "a1"); log.add("ben", "login", "b1"); log.add("anna", "logout", "a2");
    expect(log.list("anna").map((e) => e.detail)).toEqual(["a2", "a1"]);
    expect(log.list(undefined, 1).map((e) => e.detail)).toEqual(["a2"]);
    expect(log.users()).toEqual(["anna", "ben"]);
  });

  it("survives a restart and keeps its limit; a damaged file does not stop the server", () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-act-"));
    const file = join(dir, "activity.json");
    const log = new ActivityLog(file, 3);
    for (let i = 0; i < 5; i++) log.add("anna", "login", `E${i}`);
    log.flush();
    expect(new ActivityLog(file, 3).list().map((e) => e.detail)).toEqual(["E4", "E3", "E2"]);
    expect(new ActivityLog(file, 2).list().length).toBe(2);
    writeFileSync(file, "{kaputt");
    expect(new ActivityLog(file).list()).toEqual([]);
    writeFileSync(file, JSON.stringify([{ at: 1, user: "x", type: "login", detail: "ok" }, { nonsense: true }]));
    expect(new ActivityLog(file).list().length).toBe(1);
  });

  it("writes only what it was given, in a private file", () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-act-"));
    const file = join(dir, "activity.json");
    const log = new ActivityLog(file);
    log.add("anna", "login", "Angemeldet");
    log.flush();
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8"))[0]).sort()).toEqual(["at", "detail", "type", "user"]);
  });
});

describe("what the server records", () => {
  it("records logins, failed logins and logouts without the typed password or unknown names", async () => {
    const { port, base, activity } = await setup({ anna: [...ALL] });
    const attempt = (username: string, password: string) => fetch(`${base}/api/login`, { method: "POST", body: JSON.stringify({ username, password }) });
    await attempt("anna", "falsches passwort");
    await attempt("hier-wurde-das-passwort-eingetippt", "egal egal egal");
    const cookie = await login(port, "anna");
    await fetch(`${base}/api/logout`, { method: "POST", headers: { cookie } });
    expect(texts(activity)).toEqual(["anna: Abgemeldet", "anna: Angemeldet", "(unbekannt): Anmeldung fehlgeschlagen", "anna: Anmeldung fehlgeschlagen"]);
    const raw = JSON.stringify(activity.list());
    expect(raw).not.toContain("falsches passwort");
    expect(raw).not.toContain("hier-wurde-das-passwort-eingetippt");
    expect(raw).not.toContain(PASSWORD);
  });

  it("records control changes with device names and merges a drag", async () => {
    const { port, activity } = await setup({ anna: [...ALL] });
    const c = await open(port, "anna");
    for (const v of [0.2, 0.4, 0.6]) c.send({ type: "set", device: "mixer-1", fn: "ch1.fader", value: v });
    c.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 0.5 });
    await c.waitFor((m) => m.type === "value" && m.device === "dimmer-buehne");
    await new Promise((r) => setTimeout(r, 50));
    expect(texts(activity, "anna").filter((t) => t.includes("%"))).toEqual(["anna: Bühne, Helligkeit: 50 %", "anna: Mischpult (Simulation), Rednerpult Fader: 60 %"]);
  });

  it("records scene runs and edits with their outcome", async () => {
    const { port, activity } = await setup({ anna: [...ALL] });
    const c = await open(port, "anna");
    c.send({ type: "scene", scene: "sprechveranstaltung" });
    await c.waitFor((m) => m.type === "sceneResult");
    c.send({ type: "scene.save", scene: { name: "Mein Licht", actions: [{ device: "dimmer-buehne", fn: "level", value: 0.2 }] }, password: PASSWORD });
    await c.waitFor((m) => m.type === "sceneSaved");
    c.send({ type: "scene.save", scene: { name: "Nein", actions: [{ device: "dimmer-buehne", fn: "level", value: 0.2 }] }, password: "falsches passwort" });
    await c.waitFor((m) => m.type === "error" && m.message === "Passwort falsch");
    const t = texts(activity, "anna");
    expect(t).toContain("anna: Szene „Sprechveranstaltung“ angewendet");
    expect(t).toContain("anna: Szene „Mein Licht“ gespeichert");
    expect(t).toContain("anna: Szene ändern: Passwort falsch");
    expect(JSON.stringify(activity.list())).not.toContain("falsches passwort");
  });

  it("records refused actions", async () => {
    const { port, activity } = await setup({ lehrer: ["scene.run"] }, { lehrer: ["dimmer-buehne"] });
    const c = await open(port, "lehrer");
    c.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 0.5 });
    c.send({ type: "scene", scene: "sprechveranstaltung" });
    await c.waitFor((m) => m.type === "sceneResult");
    const t = texts(activity, "lehrer");
    expect(t).toContain("lehrer: Regler: keine Berechtigung");
    expect(t).toContain("lehrer: Szene „Sprechveranstaltung“ teilweise angewendet");
  });

  it("records account changes by who made them, without passwords", async () => {
    const { base, port, accounts, activity } = await setup({ admin: [...ALL] });
    const cookie = await login(port, "admin");
    const call = (method: string, path: string, body: unknown) => fetch(`${base}${path}`, { method, headers: { cookie }, body: JSON.stringify(body) });
    await call("POST", "/api/accounts", { username: "neu", password: "langes passwort", rights: ["live"], interfaces: [], adminPassword: PASSWORD });
    await call("PATCH", `/api/accounts/${accounts.byName("neu")!.id}`, { password: "noch ein passwort", disabled: true, adminPassword: PASSWORD });
    expect(texts(activity, "admin")).toContain("admin: Konto „neu“ angelegt");
    expect(texts(activity, "admin")).toContain("admin: Konto „neu“ geändert (Passwort, gesperrt)");
    expect(JSON.stringify(activity.list())).not.toMatch(/langes passwort|noch ein passwort/);
  });
});

describe("viewing the log", () => {
  it("is only for accounts with the config right", async () => {
    const { base, port } = await setup({ admin: [...ALL], lehrer: ["live", "scene.run"] });
    expect((await fetch(`${base}/api/activity`)).status).toBe(401);
    expect((await fetch(`${base}/api/activity`, { headers: { cookie: await login(port, "lehrer") } })).status).toBe(403);
    expect((await fetch(`${base}/api/activity`, { headers: { cookie: await login(port, "admin") } })).status).toBe(200);
  });

  it("filters by user and limits the count", async () => {
    const { base, port } = await setup({ admin: [...ALL], lehrer: ["live", "scene.run"] });
    await login(port, "lehrer");
    const cookie = await login(port, "admin");
    const get = async (q: string) => (await fetch(`${base}/api/activity${q}`, { headers: { cookie } })).json();
    const all = await get("");
    expect(all.users).toEqual(["admin", "lehrer"]);
    expect((await get("?user=lehrer")).entries.every((e: any) => e.user === "lehrer")).toBe(true);
    expect((await get("?limit=1")).entries.length).toBe(1);
    expect((await get("?limit=abc")).entries.length).toBeGreaterThan(0);
    expect(JSON.stringify(all)).not.toMatch(/"key"/);
  });
});
