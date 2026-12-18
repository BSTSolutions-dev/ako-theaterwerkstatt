/**
 * Hardware check for one Art-Net node. Default is read-only (ArtPoll only).
 * Sending DMX needs --send. No IP is stored in the repo: the host is always an argument.
 *
 *   npx tsx scripts/artnet-check.ts --host <node> [--universe 0] [--channel 1] [--level 0.1]
 *                                   [--hold 3] [--listen-port 6454] [--send]
 */
import { createSocket } from "node:dgram";
import { parseArgs } from "node:util";
import { isBroadcastLike, parsePollReply } from "../src/artnet-probe.js";
import { buildArtDmx, buildArtPoll } from "../src/plugin-artnet.js";

const MAX_LEVEL = 0.25; // hard cap for a first test
const MAX_HOLD_S = 10;

const { values: a } = parseArgs({
  options: {
    host: { type: "string" }, port: { type: "string", default: "6454" },
    universe: { type: "string", default: "0" }, channel: { type: "string", default: "1" },
    level: { type: "string", default: "0.1" }, hold: { type: "string", default: "3" },
    "listen-port": { type: "string", default: "6454" }, send: { type: "boolean", default: false },
  },
});
function fail(msg: string): never {
  console.error(`ABBRUCH: ${msg}`);
  process.exit(2);
}
if (!a.host) fail("--host <Node-IP oder Name> fehlt (nie im Repo speichern)");
if (isBroadcastLike(a.host)) fail("Broadcast-Adressen sind verboten; genau ein Node als Ziel");
const port = Number(a.port), universe = Number(a.universe), channel = Number(a.channel);
const level = Number(a.level), hold = Number(a.hold), listenPort = Number(a["listen-port"]);
if (!(universe >= 0 && universe <= 32767)) fail("Universum 0..32767");
if (!(channel >= 1 && channel <= 512)) fail("Kanal 1..512");
if (!(level > 0 && level <= MAX_LEVEL)) fail(`Level muss in (0, ${MAX_LEVEL}] liegen (Erstest-Grenze)`);
if (!(hold > 0 && hold <= MAX_HOLD_S)) fail(`--hold 1..${MAX_HOLD_S} Sekunden`);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sock = createSocket({ type: "udp4", reuseAddr: true });
const seen = new Map<string, ReturnType<typeof parsePollReply>>();
sock.on("message", (m, r) => {
  const info = parsePollReply(m);
  if (info) seen.set(r.address, info);
});
const send = (buf: Buffer) => new Promise<void>((res, rej) => sock.send(buf, port, a.host!, (e) => (e ? rej(e) : res())));
let seq = 0;
const frame = (v: number) => {
  const data = new Uint8Array(512);
  data[channel - 1] = Math.round(v * 255);
  seq = seq === 255 ? 1 : seq + 1;
  return send(buildArtDmx(universe, seq, data));
};

let dmxStarted = false;
async function toZero() {
  if (!dmxStarted) return;
  for (let i = 0; i < 8; i++) { await frame(0).catch(() => {}); await sleep(125); }
}
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void toZero().finally(() => process.exit(130)));

try {
  await new Promise<void>((res, rej) => { sock.once("error", rej); sock.bind(listenPort, () => res()); });
  console.log(`1) ArtPoll an Node (Zuhören auf UDP ${listenPort}) ...`);
  for (let i = 0; i < 3; i++) { await send(buildArtPoll()); await sleep(1000); }
  if (seen.size === 0) fail("Keine ArtPollReply. Node aus, falsche Adresse, Firewall, oder Antworten gehen an Port 6454 (--listen-port prüfen).");
  for (const [ip, n] of seen) {
    console.log(`   Antwort von ${ip}: "${n!.shortName}" / "${n!.longName}", gibt Universen aus: [${n!.outputUniverses.join(", ")}] (aus ArtPollReply gelesen, nach Spec)`);
    if (!n!.outputUniverses.includes(universe)) console.log(`   WARNUNG: Universum ${universe} wird laut Node nicht ausgegeben.`);
  }
  if (!a.send) {
    console.log("Nur Erkennung. Für den DMX-Test: --send ergänzen (Level ≤ 25 %, 1 Kanal).");
  } else {
    console.log(`2) DMX: Universum ${universe}, Kanal ${channel}, Level ${level} für ${hold}s, dann zurück auf 0.`);
    console.log("   ACHTUNG: alle anderen Kanäle dieses Universums werden währenddessen auf 0 gesetzt.");
    dmxStarted = true;
    const end = Date.now() + hold * 1000;
    while (Date.now() < end) { await frame(level); await sleep(250); }
    await toZero();
    dmxStarted = false;
    console.log("3) Zurück auf 0 gesendet. Bitte vor Ort bestätigen: Reagierte genau der erwartete Scheinwerfer? Ging er wieder aus?");
  }
} catch (e) {
  console.error("Fehler:", (e as Error).message);
  await toZero();
  process.exitCode = 1;
} finally {
  sock.close();
}
