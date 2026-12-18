import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { AccountStore } from "./accounts.js";
import { Hub } from "./hub.js";
import { simDimmerPlugin, simMixerPlugin } from "./plugins-sim.js";
import { DEFAULT_PROFILES, DEFAULT_SCENES } from "./profiles.js";
import { PluginRegistry } from "./registry.js";
import { createApp } from "./server.js";
import { Client, cleanup, login, PASSWORD, runCleanup, setup } from "./test-utils.js";

afterEach(runCleanup);

const ALL = ["live", "scene.run", "scene.edit", "config"] as const;
const draft = { name: "S", actions: [{ device: "dimmer-buehne", fn: "level", value: 0.5 }] };

describe("every message type is gated by its own right", () => {
  // account with only the OTHER rights must be refused for each action
  const actions: Array<[string, (c: Client) => void, (typeof ALL)[number]]> = [
    ["set", (c) => c.send({ type: "set", device: "dimmer-buehne", fn: "level", value: 0.5 }), "live"],
    ["scene", (c) => c.send({ type: "scene", scene: "sprechveranstaltung" }), "scene.run"],
    ["scene.save", (c) => c.send({ type: "scene.save", scene: draft, password: PASSWORD }), "scene.edit"],
    ["scene.delete", (c) => c.send({ type: "scene.delete", scene: "sprechveranstaltung", password: PASSWORD }), "scene.edit"],
  ];
  for (const [name, send, needed] of actions) {
    it(`${name} needs ${needed} and nothing else is enough`, async () => {
      const others = ALL.filter((r) => r !== needed);
      const { port, hub } = await setup({ other: [...others], nur: [needed] });
      const denied = new Client(port, await login(port, "other"));
      await denied.ready();
      send(denied);
      await denied.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
      await denied.expectNone((m) => m.type === "value" || m.type === "sceneResult" || m.type === "sceneSaved");
      expect(hub.allScenes().length).toBe(1);
      expect(hub.snapshot().devices.every((d) => Object.keys(d.values).filter((k) => d.id !== "mixer-1").length === 0)).toBe(true);
    });
  }

  it("an account with no rights can connect but do nothing", async () => {
    const { port } = await setup({ leer: [] });
    const c = new Client(port, await login(port, "leer"));
    expect((await c.ready()).me.rights).toEqual([]);
    for (const [, send] of actions) send(c);
    await c.waitFor((m) => m.type === "error");
    await c.expectNone((m) => ["value", "sceneResult", "sceneSaved"].includes(m.type));
  });
});

describe("rights change while a slow password check is running", () => {
  it("scene.save is refused if the right was revoked during the check", async () => {
    const { port, hub, accounts } = await setup({ xx: ["scene.edit"] });
    const id = accounts.byName("xx")!.id;
    const c = new Client(port, await login(port, "xx"));
    await c.ready();
    const verify = accounts.verify.bind(accounts);
    accounts.verify = async (...args) => {
      const r = await verify(...args);
      accounts.setRights(id, []); // revoked while the hash was being checked
      return r;
    };
    c.send({ type: "scene.save", scene: draft, password: PASSWORD });
    await c.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
    expect(hub.allScenes().length).toBe(1);
  });

  it("scene.save is refused if the account was disabled during the check", async () => {
    const { port, hub, accounts } = await setup({ xx: ["scene.edit"] });
    const id = accounts.byName("xx")!.id;
    const c = new Client(port, await login(port, "xx"));
    await c.ready();
    const verify = accounts.verify.bind(accounts);
    accounts.verify = async (...args) => {
      const r = await verify(...args);
      accounts.setDisabled(id, true);
      return r;
    };
    c.send({ type: "scene.save", scene: draft, password: PASSWORD });
    expect(await c.closed()).toBe(4401);
    expect(hub.allScenes().length).toBe(1);
  });
});

describe("transport", () => {
  it("closes connections that send oversized messages", async () => {
    const { port } = await setup();
    const c = new Client(port, await login(port, "admin"));
    await c.ready();
    c.ws.send(JSON.stringify({ type: "scene.save", scene: { name: "x".repeat(200_000), actions: [] }, password: "x" }));
    expect(await c.closed()).toBe(1009);
  });

  it("rejects same-host requests from another port (another local web app)", async () => {
    const { port, base } = await setup();
    const cookie = await login(port, "admin");
    expect(new Client(port, cookie, `http://127.0.0.1:${port + 1}`).ws).toBeDefined();
    await new Promise((r) => setTimeout(r, 150));
    const r = await fetch(`${base}/api/accounts/x`, { method: "PATCH", headers: { cookie, origin: `http://127.0.0.1:${port + 1}` }, body: "{}" });
    expect(r.status).toBe(403);
    const ok = await new Client(port, cookie, `http://127.0.0.1:${port}`).ready(); // same origin works
    expect(ok.type).toBe("snapshot");
  });

  it("does not serve files outside the static folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-static-"));
    writeFileSync(join(dir, "index.html"), "<p>ui</p>");
    writeFileSync(join(dir, "..", `secret-${process.pid}.txt`), "GEHEIM");
    const r = new PluginRegistry();
    r.register(simMixerPlugin); r.register(simDimmerPlugin);
    const hub = new Hub(r, DEFAULT_PROFILES, DEFAULT_SCENES);
    await hub.start();
    const app = createApp({ hub, accounts: new AccountStore(), staticDir: dir });
    await new Promise<void>((res) => app.listen(0, "127.0.0.1", res));
    cleanup.push(() => hub.stop(), () => new Promise<void>((res) => app.close(() => res())));
    const port = (app.address() as AddressInfo).port;
    for (const p of ["/..%2fsecret-" + process.pid + ".txt", "/../secret-" + process.pid + ".txt", "/%2e%2e/secret-" + process.pid + ".txt"]) {
      const res = await fetch(`http://127.0.0.1:${port}${p}`);
      expect(await res.text()).not.toContain("GEHEIM");
    }
  });
});

describe("accounts", () => {
  it("usernames are unique regardless of case", async () => {
    const s = new AccountStore();
    await s.create("Anna", "ein langes passwort", []);
    await expect(s.create("anna", "ein langes passwort", [])).rejects.toThrow("existiert");
    expect((await s.verify("ANNA", "ein langes passwort"))?.username).toBe("Anna");
  });

  it("a disabled account's session cannot reach the account API", async () => {
    const { base, port, accounts } = await setup({ a1: [...ALL], b1: [...ALL] });
    const cookie = await login(port, "b1");
    accounts.setDisabled(accounts.byName("b1")!.id, true);
    const r = await fetch(`${base}/api/accounts`, { headers: { cookie } });
    expect(r.status).toBe(401);
  });

  it("an account's rights shown to the client never include other accounts' data", async () => {
    const { port } = await setup({ a1: ["scene.run"], b1: [...ALL] });
    const snap = await new Client(port, await login(port, "a1")).ready();
    expect(JSON.stringify(snap)).not.toMatch(/passwordHash|scrypt|"owner"/);
  });
});
