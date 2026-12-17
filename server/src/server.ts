import { createServer, type IncomingMessage, type Server } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { CommandError, type Hub } from "./hub.js";
import { simControls } from "./plugins-sim.js";

interface Options {
  hub: Hub;
  /** Built web UI. Skipped if the folder does not exist. */
  staticDir?: string;
  /** Enables POST /api/sim/:id for simulated outages. */
  simControls?: boolean;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".json": "application/json",
};

type ClientMsg =
  | { type: "set"; device: string; fn: string; value: number; id?: number }
  | { type: "scene"; scene: string; id?: number };

function parse(raw: string): ClientMsg | null {
  try {
    const m = JSON.parse(raw);
    if (m?.type === "set" && typeof m.device === "string" && typeof m.fn === "string" && typeof m.value === "number") return m;
    if (m?.type === "scene" && typeof m.scene === "string") return m;
  } catch { /* ignore */ }
  return null;
}

export function createApp(opts: Options): Server {
  const { hub } = opts;
  const http = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (opts.simControls && req.method === "POST" && url.pathname.startsWith("/api/sim/")) {
      return handleSim(req, res, url.pathname.slice("/api/sim/".length));
    }
    if (!opts.staticDir || req.method !== "GET") return void res.writeHead(404).end();
    const rel = normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^(\.\.[/\\])+/, "");
    let file = join(opts.staticDir, rel);
    if (!file.startsWith(opts.staticDir) || !existsSync(file) || !statSync(file).isFile()) file = join(opts.staticDir, "index.html");
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });

  const wss = new WebSocketServer({ server: http, path: "/ws" });
  wss.on("connection", (ws: WebSocket) => {
    const send = (m: unknown) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
    // Subscribe first, then send the snapshot: no change can fall between the two.
    const off = hub.subscribe((e) => send(e));
    send({ type: "snapshot", ...hub.snapshot(), sim: !!opts.simControls });
    ws.on("close", off);
    ws.on("message", async (data) => {
      const m = parse(data.toString());
      if (!m) return send({ type: "error", message: "Ungültige Nachricht" });
      try {
        if (m.type === "set") await hub.set(m.device, m.fn, m.value);
        else await hub.applyScene(m.scene);
      } catch (err) {
        if (!(err instanceof CommandError)) throw err;
        send({ type: "error", device: m.type === "set" ? m.device : undefined, fn: m.type === "set" ? m.fn : undefined, message: err.message });
      }
    });
  });

  function handleSim(req: IncomingMessage, res: import("node:http").ServerResponse, id: string) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const ctl = simControls.get(id);
      try {
        const { online } = JSON.parse(body);
        if (!ctl || typeof online !== "boolean") throw new Error();
        ctl.setOnline(online);
        res.writeHead(204).end();
      } catch {
        res.writeHead(400).end();
      }
    });
  }
  return http;
}
