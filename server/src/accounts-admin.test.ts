import { afterEach, describe, expect, it } from "vitest";
import { Client, login, PASSWORD, runCleanup, setup } from "./test-utils.js";

afterEach(runCleanup);

const ALL = ["live", "scene.run", "scene.edit", "config"] as const;
const both = () => setup({ admin: [...ALL], lehrer: ["scene.run"], zweiter: [...ALL] });

async function call(base: string, cookie: string | undefined, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(`${base}${path}`, { method, headers: { ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : undefined };
}

describe("access", () => {
  it("is closed to anonymous users and to accounts without the config right", async () => {
    const { base, port } = await both();
    const lehrer = await login(port, "lehrer");
    for (const cookie of [undefined, lehrer]) {
      const want = cookie ? 403 : 401;
      expect((await call(base, cookie, "GET", "/api/accounts")).status).toBe(want);
      expect((await call(base, cookie, "POST", "/api/accounts", { username: "neu", password: "langes passwort", rights: ["live"], adminPassword: PASSWORD })).status).toBe(want);
      expect((await call(base, cookie, "PATCH", "/api/accounts/x", { rights: ["config"], adminPassword: PASSWORD })).status).toBe(want);
    }
  });

  it("lists accounts without password hashes", async () => {
    const { base, port } = await both();
    const r = await call(base, await login(port, "admin"), "GET", "/api/accounts");
    expect(r.status).toBe(200);
    expect(r.body.map((a: any) => a.username).sort()).toEqual(["admin", "lehrer", "zweiter"]);
    expect(JSON.stringify(r.body)).not.toMatch(/passwordHash|scrypt/);
  });

  it("refuses cross-site changes", async () => {
    const { base, port } = await both();
    const r = await call(base, await login(port, "admin"), "POST", "/api/accounts", { username: "neu", password: "langes passwort", rights: [], adminPassword: PASSWORD }, { origin: "http://evil.example" });
    expect(r.status).toBe(403);
  });
});

describe("changes need the admin's own password", () => {
  it("creates an account only with the right password", async () => {
    const { base, port, accounts } = await both();
    const cookie = await login(port, "admin");
    const body = { username: "neu", password: "langes passwort", rights: ["scene.run"] };
    expect((await call(base, cookie, "POST", "/api/accounts", { ...body, adminPassword: "falsches passwort" })).status).toBe(403);
    expect((await call(base, cookie, "POST", "/api/accounts", body)).status).toBe(400);
    expect(accounts.byName("neu")).toBeUndefined();
    expect((await call(base, cookie, "POST", "/api/accounts", { ...body, adminPassword: PASSWORD })).status).toBe(201);
    await expect(login(port, "neu", "langes passwort")).resolves.toMatch(/^tw_session=/);
  });

  it("validates input", async () => {
    const { base, port } = await both();
    const cookie = await login(port, "admin");
    const bad = (b: any) => call(base, cookie, "POST", "/api/accounts", { adminPassword: PASSWORD, ...b }).then((r) => r.status);
    expect(await bad({ username: "neu", password: "kurz", rights: [] })).toBe(400);
    expect(await bad({ username: "neu", password: "langes passwort", rights: ["root"] })).toBe(400);
    expect(await bad({ username: "admin", password: "langes passwort", rights: [] })).toBe(400); // duplicate
  });

  it("shares the lockout with login: guessing the admin password through the API is limited", async () => {
    const { base, port } = await both();
    const cookie = await login(port, "admin"); // 1 attempt, cleared on success
    const codes = await Promise.all(Array.from({ length: 10 }, () =>
      call(base, cookie, "POST", "/api/accounts", { username: "neu", password: "langes passwort", rights: [], adminPassword: "falsches passwort" }).then((r) => r.status)));
    expect(codes.filter((c) => c === 403).length).toBe(5);
    expect(codes.filter((c) => c === 429).length).toBe(5);
  });
});

describe("effects", () => {
  it("revoking rights applies to an open connection", async () => {
    const { base, port, accounts } = await both();
    const lehrer = new Client(port, await login(port, "lehrer"));
    await lehrer.ready();
    const id = accounts.byName("lehrer")!.id;
    const r = await call(base, await login(port, "admin"), "PATCH", `/api/accounts/${id}`, { rights: [], adminPassword: PASSWORD });
    expect(r.status).toBe(200);
    lehrer.send({ type: "scene", scene: "sprechveranstaltung" });
    await lehrer.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
  });

  it("a password reset ends the old sessions, closes open sockets and replaces the password", async () => {
    const { base, port, accounts } = await both();
    const old = await login(port, "lehrer");
    const c = new Client(port, old);
    await c.ready();
    const id = accounts.byName("lehrer")!.id;
    expect((await call(base, await login(port, "admin"), "PATCH", `/api/accounts/${id}`, { password: "neues passwort", adminPassword: PASSWORD })).status).toBe(200);
    expect((await call(base, old, "GET", "/api/me")).status).toBe(401);
    c.send({ type: "scene", scene: "sprechveranstaltung" });
    expect(await c.closed()).toBe(4401);
    await expect(login(port, "lehrer", PASSWORD)).rejects.toThrow();
    await expect(login(port, "lehrer", "neues passwort")).resolves.toBeTruthy();
  });

  it("disabling an account logs it out", async () => {
    const { base, port, accounts } = await both();
    const cookie = await login(port, "lehrer");
    const id = accounts.byName("lehrer")!.id;
    await call(base, await login(port, "admin"), "PATCH", `/api/accounts/${id}`, { disabled: true, adminPassword: PASSWORD });
    expect((await call(base, cookie, "GET", "/api/me")).status).toBe(401);
  });

  it("logout closes open sockets of that session", async () => {
    const { base, port } = await both();
    const cookie = await login(port, "lehrer");
    const c = new Client(port, cookie);
    await c.ready();
    await call(base, cookie, "POST", "/api/logout");
    c.send({ type: "scene", scene: "sprechveranstaltung" });
    expect(await c.closed()).toBe(4401);
  });
});

describe("lock-out protection", () => {
  it("an admin cannot disable or downgrade themselves", async () => {
    const { base, port, accounts } = await both();
    const cookie = await login(port, "admin");
    const id = accounts.byName("admin")!.id;
    expect((await call(base, cookie, "PATCH", `/api/accounts/${id}`, { disabled: true, adminPassword: PASSWORD })).status).toBe(400);
    expect((await call(base, cookie, "PATCH", `/api/accounts/${id}`, { rights: ["live"], adminPassword: PASSWORD })).status).toBe(400);
    expect(accounts.byId(id)!.rights).toContain("config");
  });

  it("the last active admin cannot be removed by another admin either", async () => {
    const { base, port, accounts } = await both();
    const admin = await login(port, "admin");
    const z = accounts.byName("zweiter")!.id;
    // admin disables zweiter: allowed, admin remains
    expect((await call(base, admin, "PATCH", `/api/accounts/${z}`, { disabled: true, adminPassword: PASSWORD })).status).toBe(200);
    // now admin is the only one: re-enable is fine, but stripping config from a lone admin is not possible even for themselves
    const a = accounts.byName("admin")!.id;
    expect((await call(base, admin, "PATCH", `/api/accounts/${a}`, { rights: [], adminPassword: PASSWORD })).status).toBe(400);
  });
});
