import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { ALL_INTERFACES, AccountStore } from "./accounts.js";
import { ActivityLog } from "./activity.js";
import { Hub } from "./hub.js";
import { simDimmerPlugin, simMixerPlugin } from "./plugins-sim.js";
import { Store } from "./profiles.js";
import { PluginRegistry } from "./registry.js";
import { createApp } from "./server.js";

const host = process.env.HOST ?? "127.0.0.1"; // no accounts yet: stay on localhost
const port = Number(process.env.PORT ?? 8080);
const dataDir = resolve(process.env.DATA_DIR ?? "data");

const registry = new PluginRegistry();
registry.register(simMixerPlugin);
registry.register(simDimmerPlugin);

const store = new Store(dataDir);
const accounts = new AccountStore(resolve(dataDir, "accounts.json"));
if (accounts.list().length === 0) {
  // First start: one admin account with a random password, printed once and never stored in clear.
  const password = randomBytes(9).toString("base64url");
  await accounts.create("admin", password, ["live", "scene.run", "scene.edit", "config"], [ALL_INTERFACES]);
  console.log(`Erster Start: Konto "admin", Passwort: ${password}\nBitte notieren; weitere Konten: npm run account -w server`);
}

const hub = new Hub(registry, store.profiles(), store.scenes());
await hub.start();
hub.subscribe((e) => { if (e.type === "scenes") store.saveScenes(hub.allScenes()); });

const staticDir = resolve(import.meta.dirname, "../../web/dist");
const activity = new ActivityLog(resolve(dataDir, "activity.json"));
const app = createApp({
  hub,
  accounts,
  activity,
  staticDir: existsSync(staticDir) ? staticDir : undefined,
  simControls: process.env.SIM_CONTROLS !== "0", // prototype runs simulated devices only
});
app.listen(port, host, () => console.log(`Theaterwerkstatt: http://${host}:${port} (nur Simulation)`));
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => { activity.flush(); await hub.stop(); process.exit(0); });
}
