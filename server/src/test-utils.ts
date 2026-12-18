import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { AccountStore, type Right } from "./accounts.js";
import { ActivityLog } from "./activity.js";
import { Hub } from "./hub.js";
import { simDimmerPlugin, simMixerPlugin } from "./plugins-sim.js";
import { DEFAULT_PROFILES, DEFAULT_SCENES } from "./profiles.js";
import { PluginRegistry } from "./registry.js";
import { createApp } from "./server.js";

export const cleanup: Array<() => Promise<void> | void> = [];
export async function runCleanup() {
  for (const c of cleanup.splice(0).reverse()) await c();
}

export const PASSWORD = "correct horse battery";

export async function setup(users: Record<string, Right[]> = { admin: ["live", "scene.run", "scene.edit", "config"] }, interfaces: Record<string, string[]> = {}) {
  const r = new PluginRegistry();
  r.register(simMixerPlugin);
  r.register(simDimmerPlugin);
  const hub = new Hub(r, DEFAULT_PROFILES, DEFAULT_SCENES);
  await hub.start();
  const accounts = new AccountStore();
  for (const [name, rights] of Object.entries(users)) await accounts.create(name, PASSWORD, rights, interfaces[name] ?? ["*"]); // all devices unless a test narrows it
  const activity = new ActivityLog();
  const app = createApp({ hub, accounts, activity, simControls: true });
  await new Promise<void>((res) => app.listen(0, "127.0.0.1", res));
  cleanup.push(() => hub.stop(), () => new Promise<void>((res) => app.close(() => res())));
  const port = (app.address() as AddressInfo).port;
  return { hub, accounts, activity, port, base: `http://127.0.0.1:${port}` };
}

/** Logs in over HTTP and returns the session cookie. */
export async function login(port: number, username: string, password = PASSWORD): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/api/login`, { method: "POST", body: JSON.stringify({ username, password }) });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

export class Client {
  msgs: any[] = [];
  ws: WebSocket;
  constructor(port: number, cookie?: string, origin?: string) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) } });
    this.ws.on("message", (d) => this.msgs.push(JSON.parse(d.toString())));
    this.ws.on("error", () => {});
    cleanup.push(() => this.ws.close());
  }
  ready() { return this.waitFor((m) => m.type === "snapshot"); }
  send(m: unknown) { this.ws.send(JSON.stringify(m)); }
  closed(): Promise<number> {
    return new Promise((res) => (this.ws.readyState === WebSocket.CLOSED ? res(0) : this.ws.on("close", (code) => res(code))));
  }
  async waitFor(pred: (m: any) => boolean): Promise<any> {
    for (let i = 0; i < 200; i++) {
      const m = this.msgs.find(pred);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("timeout, got " + JSON.stringify(this.msgs.map((m) => m.type)));
  }
  /** Waits briefly and asserts nothing matching arrived. */
  async expectNone(pred: (m: any) => boolean, ms = 150) {
    await new Promise((r) => setTimeout(r, ms));
    if (this.msgs.some(pred)) throw new Error("unexpected message: " + JSON.stringify(this.msgs.find(pred)));
  }
}
