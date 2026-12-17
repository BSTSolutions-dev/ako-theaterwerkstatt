/**
 * Hardware check for the soundcraft-ui plugin, run by hand in the test VM against a real mixer.
 * It uses the same plugin and adapter as the server. Read-only unless --write is given.
 *
 *   npm run check:soundcraft -w server -- --host <host> --model ui24 [--channel input:1] [--write] [--reconnect]
 *
 * --write      moves the fader of the chosen channel by 0.02 and back (audible if the channel is live!).
 * --reconnect  waits up to 3 minutes for you to cut and restore the mixer's network link.
 * The host may also come from SOUNDCRAFT_HOST. Exit code 1 if any step failed.
 */
import { createSoundcraftPlugin, type ChannelKind, type MixerModel } from "../plugin-soundcraft.js";
import type { PluginEvent } from "../plugin.js";
import { soundcraftPortFactory } from "../soundcraft-port.js";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);

const host = opt("host") ?? process.env.SOUNDCRAFT_HOST;
const model = (opt("model") ?? "") as MixerModel;
const [type = "input", numStr = "1"] = (opt("channel") ?? "input:1").split(":");
if (!host || !model) {
  console.error("Aufruf: --host <host> --model ui12|ui16|ui24 [--channel input:1] [--write] [--reconnect]");
  process.exit(2);
}

let failed = false;
const report = (ok: boolean | "skip", name: string, detail = "") => {
  if (ok === false) failed = true;
  console.log(`${ok === "skip" ? "SKIP" : ok ? "PASS" : "FAIL"}  ${name}${detail ? ` – ${detail}` : ""}`);
};

const plugin = createSoundcraftPlugin(soundcraftPortFactory);
const config = plugin.parseConfig({
  host, model, channels: [{ id: "t", name: "Test", type: type as ChannelKind, number: Number(numStr) }],
});
const events: PluginEvent[] = [];
const waiters: Array<() => void> = [];
const instance = plugin.create({ id: "check", name: "check", plugin: plugin.id, enabled: true, config }, config, (e) => {
  events.push(e);
  waiters.splice(0).forEach((w) => w());
});

const waitFor = (pred: () => boolean, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      if (pred()) return resolve(true);
      if (Date.now() - started > ms) return resolve(false);
      const t = setTimeout(tick, 100);
      waiters.push(() => { clearTimeout(t); tick(); });
    };
    tick();
  });
const last = (fn: string) => [...events].reverse().find((e): e is Extract<PluginEvent, { type: "value" }> => e.type === "value" && e.fn === fn);
const status = () => [...events].reverse().find((e) => e.type === "status");

console.log(`Prüfe ${model} an ${host}, Kanal ${type} ${numStr}. Es wird nichts gesendet, außer mit --write.`);
await instance.start();

report(await waitFor(() => status()?.type === "status" && (status() as { status: string }).status === "online", 10_000), "verbindet sich (online innerhalb 10 s)");
report(await waitFor(() => !!last("t.fader") && !!last("t.mute"), 5_000), "meldet Fader- und Stumm-Zustand zurück", `fader=${last("t.fader")?.value} mute=${last("t.mute")?.value}`);
const f = last("t.fader")?.value;
if (f !== undefined) report(f >= 0 && f <= 1, "Fader-Wert liegt in 0..1");

if (flag("write") && f !== undefined) {
  const target = f > 0.98 ? f - 0.02 : f + 0.02;
  await instance.execute("t.fader", target);
  report(await waitFor(() => Math.abs((last("t.fader")?.value ?? -1) - target) < 0.005, 3_000), "eigener Fader-Befehl wird zurückgemeldet", `Ziel ${target.toFixed(3)}, gemeldet ${last("t.fader")?.value}`);
  await instance.execute("t.fader", f);
  report(await waitFor(() => Math.abs((last("t.fader")?.value ?? -1) - f) < 0.005, 3_000), "Ausgangswert wiederhergestellt", `gemeldet ${last("t.fader")?.value}`);
} else report("skip", "Schreibtest", "ohne --write");

if (flag("reconnect")) {
  console.log("Bitte jetzt die Netzverbindung des Pults trennen (max. 3 Minuten) …");
  const wentOff = await waitFor(() => (status() as { status?: string } | undefined)?.status === "offline", 180_000);
  report(wentOff, "erkennt den Ausfall (offline)");
  if (wentOff) {
    await instance.execute("t.fader", 0.5).then(
      () => report(false, "Befehl bei Ausfall wird abgewiesen"),
      () => report(true, "Befehl bei Ausfall wird abgewiesen"),
    );
    console.log("Verbindung wieder herstellen …");
    report(await waitFor(() => (status() as { status?: string } | undefined)?.status === "online", 180_000), "verbindet sich nach Ausfall von selbst wieder");
  }
} else report("skip", "Reconnect-Test", "ohne --reconnect");

await instance.stop();
console.log(failed ? "ERGEBNIS: mindestens ein Schritt fehlgeschlagen" : "ERGEBNIS: alle ausgeführten Schritte bestanden");
process.exit(failed ? 1 : 0);
