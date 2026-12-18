import { afterEach, describe, expect, it } from "vitest";
import { AccountStore } from "./accounts.js";
import { LoginThrottle } from "./sessions.js";
import { Client, login, PASSWORD, runCleanup, setup } from "./test-utils.js";

afterEach(runCleanup);

const state = (hub: any, dev: string, fn: string) => hub.snapshot().devices.find((d: any) => d.id === dev).values[fn];

describe("scene-only account (ADR-003)", () => {
  it("can run a stored scene but cannot set live controls by direct server call", async () => {
    const { port, hub } = await setup({ lehrer: ["scene.run"] });
    const c = new Client(port, await login(port, "lehrer"));
    const snap = await c.ready();
    expect(snap.me).toEqual({ username: "lehrer", rights: ["scene.run"], interfaces: ["*"] });

    // direct commands, bypassing any UI
    c.send({ type: "set", device: "mixer-1", fn: "ch1.fader", value: 1 });
    c.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 1 });
    await c.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung" && m.fn === "level");
    await c.expectNone((m) => m.type === "value");
    expect(state(hub, "dimmer-buehne", "level")).toBeUndefined();
    expect(state(hub, "mixer-1", "ch1.fader")?.value).toBe(0.5); // untouched device default

    // the stored scene works and only does what it stores
    c.send({ type: "scene", scene: "sprechveranstaltung" });
    expect((await c.waitFor((m) => m.type === "sceneResult")).result.status).toBe("applied");
    expect(state(hub, "dimmer-buehne", "level")?.value).toBe(0.8);
  });

  it("cannot reach the simulation controls (config right)", async () => {
    const { port, base } = await setup({ lehrer: ["scene.run"] });
    const cookie = await login(port, "lehrer");
    const r = await fetch(`${base}/api/sim/mixer-1`, { method: "POST", headers: { cookie }, body: JSON.stringify({ online: false }) });
    expect(r.status).toBe(403);
    expect((await new Client(port, cookie).ready()).sim).toBe(false);
  });
});

describe("rights", () => {
  it("a live-only account cannot run scenes", async () => {
    const { port } = await setup({ techniker: ["live"] });
    const c = new Client(port, await login(port, "techniker"));
    await c.ready();
    c.send({ type: "scene", scene: "sprechveranstaltung" });
    await c.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
    await c.expectNone((m) => m.type === "sceneResult");
  });

  it("a revoked right applies to an open connection at once", async () => {
    const { port, accounts } = await setup({ xx: ["live"] });
    const c = new Client(port, await login(port, "xx"));
    await c.ready();
    c.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 0.2 });
    await c.waitFor((m) => m.type === "value");
    accounts.setRights(accounts.byName("xx")!.id, []);
    c.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 0.9 });
    await c.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
  });

  it("a disabled account is disconnected", async () => {
    const { port, accounts } = await setup({ xx: ["live"] });
    const c = new Client(port, await login(port, "xx"));
    await c.ready();
    accounts.setDisabled(accounts.byName("xx")!.id, true);
    c.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 0.5 });
    expect(await c.closed()).toBe(4401);
  });
});

describe("login", () => {
  it("rejects connections without a session, with a forged cookie and from another origin", async () => {
    const { port } = await setup();
    for (const c of [new Client(port), new Client(port, "tw_session=erfunden"), new Client(port, await login(port, "admin"), "http://evil.example")]) {
      await new Promise((r) => setTimeout(r, 100));
      expect(c.msgs).toEqual([]);
      expect(c.ws.readyState).toBeGreaterThan(1); // closing or closed
    }
  });

  it("rejects wrong passwords and unknown users with the same message", async () => {
    const { base } = await setup();
    const bad = async (username: string, password: string) => {
      const r = await fetch(`${base}/api/login`, { method: "POST", body: JSON.stringify({ username, password }) });
      return [r.status, (await r.json()).error, r.headers.get("set-cookie")];
    };
    expect(await bad("admin", "falsch falsch")).toEqual(await bad("niemand", "falsch falsch"));
    expect((await bad("admin", "falsch falsch"))[0]).toBe(401);
  });

  it("sets a HttpOnly, SameSite=Strict cookie and logout invalidates it", async () => {
    const { base, port } = await setup();
    const r = await fetch(`${base}/api/login`, { method: "POST", body: JSON.stringify({ username: "admin", password: PASSWORD }) });
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const c = cookie.split(";")[0]!;
    expect((await fetch(`${base}/api/me`, { headers: { cookie: c } })).status).toBe(200);
    await fetch(`${base}/api/logout`, { method: "POST", headers: { cookie: c } });
    expect((await fetch(`${base}/api/me`, { headers: { cookie: c } })).status).toBe(401);
    expect(await new Client(port, c).closed()).toBeDefined();
  });

  it("refuses cross-site POSTs", async () => {
    const { base } = await setup();
    const r = await fetch(`${base}/api/login`, { method: "POST", headers: { origin: "http://evil.example" }, body: JSON.stringify({ username: "admin", password: PASSWORD }) });
    expect(r.status).toBe(403);
  });

  it("locks after five wrong attempts, even for the right password", async () => {
    const { base } = await setup();
    const attempt = (password: string) => fetch(`${base}/api/login`, { method: "POST", body: JSON.stringify({ username: "admin", password }) }).then((r) => r.status);
    for (let i = 0; i < 5; i++) expect(await attempt("falsch falsch")).toBe(401);
    expect(await attempt(PASSWORD)).toBe(429);
  });

  it("parallel guesses cannot slip past the limit", async () => {
    const { base } = await setup();
    const codes = await Promise.all(Array.from({ length: 12 }, () =>
      fetch(`${base}/api/login`, { method: "POST", body: JSON.stringify({ username: "admin", password: "falsch falsch" }) }).then((r) => r.status)));
    expect(codes.filter((c) => c === 401).length).toBe(5);
    expect(codes.filter((c) => c === 429).length).toBe(7);
  });

  it("a disabled account cannot log in", async () => {
    const { base, accounts } = await setup({ xx: ["live"] });
    accounts.setDisabled(accounts.byName("xx")!.id, true);
    const r = await fetch(`${base}/api/login`, { method: "POST", body: JSON.stringify({ username: "xx", password: PASSWORD }) });
    expect(r.status).toBe(401);
  });
});

describe("accounts", () => {
  it("never stores the password and validates input", async () => {
    const s = new AccountStore();
    const a = await s.create("anna", "ein langes passwort", ["live"]);
    expect(JSON.stringify(a)).not.toContain("ein langes passwort");
    expect(a.passwordHash).toMatch(/^scrypt\$/);
    await expect(s.create("anna", "ein langes passwort", [])).rejects.toThrow("existiert");
    await expect(s.create("bo", "kurz", [])).rejects.toThrow("zu kurz");
    await expect(s.create("bo", "ein langes passwort", ["root" as any])).rejects.toThrow("Unbekanntes Recht");
    await expect(s.create("a b", "ein langes passwort", [])).rejects.toThrow("Benutzername");
  });

  it("lock timing: throttle window expires", () => {
    let now = 0;
    const t = new LoginThrottle(() => now);
    for (let i = 0; i < 5; i++) expect(t.take("k")).toBe(true);
    expect(t.take("k")).toBe(false);
    now = 61_000;
    expect(t.take("k")).toBe(true);
  });
});
