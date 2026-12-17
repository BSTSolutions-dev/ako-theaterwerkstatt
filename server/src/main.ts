import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Hub } from "./hub.js";
import { createSoundcraftPlugin } from "./plugin-soundcraft.js";
import { soundcraftPortFactory } from "./soundcraft-port.js";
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
registry.register(createSoundcraftPlugin(soundcraftPortFactory));

const store = new Store(dataDir);
const hub = new Hub(registry, store.profiles(), store.scenes());
await hub.start();

const staticDir = resolve(import.meta.dirname, "../../web/dist");
const app = createApp({
  hub,
  staticDir: existsSync(staticDir) ? staticDir : undefined,
  simControls: process.env.SIM_CONTROLS !== "0", // prototype runs simulated devices only
});
app.listen(port, host, () => console.log(`Theaterwerkstatt: http://${host}:${port} (nur Simulation)`));
process.on("SIGINT", async () => { await hub.stop(); process.exit(0); });
