import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { toMe, type Account, type AccountStore, type Right } from "./accounts.js";
import { CommandError, type Hub } from "./hub.js";
import { simControls } from "./plugins-sim.js";
import { clearCookie, COOKIE, cookieFrom, LoginThrottle, Sessions, setCookie } from "./sessions.js";

interface Options {
  hub: Hub;
  accounts: AccountStore;
  sessions?: Sessions;
  /** Built web UI. Skipped if the folder does not exist. */
  staticDir?: string;
  /** Enables POST /api/sim/:id for simulated outages (needs the config right). */
  simControls?: boolean;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".json": "application/json",
};

type ClientMsg =
  | { type: "set"; device: string; fn: string; value: number }
  | { type: "scene"; scene: string };

function parse(raw: string): ClientMsg | null {
  try {
    const m = JSON.parse(raw);
    if (m?.type === "set" && typeof m.device === "string" && typeof m.fn === "string" && typeof m.value === "number") return m;
    if (m?.type === "scene" && typeof m.scene === "string") return m;
  } catch { /* ignore */ }
  return null;
}

/** Which right each action needs. The server checks this on every message. */
const NEEDS: Record<ClientMsg["type"], Right> = { set: "live", scene: "scene.run" };

function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients; browsers always send Origin on WebSocket
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function readBody(req: IncomingMessage, limit = 4096): Promise<string | null> {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
      if (body.length > limit) { resolve(null); req.destroy(); }
    });
    req.on("end", () => resolve(body));
    req.on("error", () => resolve(null));
  });
}

export function createApp(opts: Options): Server {
  const { hub, accounts } = opts;
  const sessions = opts.sessions ?? new Sessions();
  const throttle = new LoginThrottle();
  const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
    res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));

  /** The active account of a request, or undefined. Rights and disabled state are read fresh each time. */
  const accountOf = (req: IncomingMessage): Account | undefined => {
    const id = sessions.accountId(cookieFrom(req.headers.cookie));
    const a = id ? accounts.byId(id) : undefined;
    return a && !a.disabled ? a : undefined;
  };

  const http = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname.startsWith("/api/")) {
        if (req.method === "POST" && !sameOrigin(req)) return json(res, 403, { error: "Ungültiger Ursprung" });
        return await api(req, res, url.pathname);
      }
      if (req.method !== "GET") return void res.writeHead(404).end();
      return serveStatic(res, url.pathname);
    } catch {
      if (!res.headersSent) res.writeHead(500).end();
    }
  });

  async function api(req: IncomingMessage, res: ServerResponse, path: string) {
    if (path === "/api/me" && req.method === "GET") {
      const a = accountOf(req);
      return a ? json(res, 200, toMe(a)) : json(res, 401, { error: "Nicht angemeldet" });
    }
    if (path === "/api/login" && req.method === "POST") {
      const body = await readBody(req);
      let username = "", password = "";
      try {
        const b = JSON.parse(body ?? "");
        if (typeof b.username === "string" && typeof b.password === "string") ({ username, password } = b);
      } catch { /* fall through to 400 */ }
      if (!username || !password) return json(res, 400, { error: "Benutzername und Passwort angeben" });
      const key = `${username.toLowerCase()}|${req.socket.remoteAddress}`;
      if (throttle.blocked(key)) return json(res, 429, { error: "Zu viele Versuche, bitte eine Minute warten" });
      const a = await accounts.verify(username, password);
      if (!a) {
        throttle.fail(key);
        return json(res, 401, { error: "Benutzername oder Passwort falsch" });
      }
      throttle.ok(key);
      return json(res, 200, toMe(a), { "set-cookie": setCookie(sessions.create(a.id)) });
    }
    if (path === "/api/logout" && req.method === "POST") {
      sessions.destroy(cookieFrom(req.headers.cookie));
      return json(res, 200, {}, { "set-cookie": clearCookie });
    }
    if (path.startsWith("/api/sim/") && req.method === "POST" && opts.simControls) {
      const a = accountOf(req);
      if (!a) return json(res, 401, { error: "Nicht angemeldet" });
      if (!a.rights.includes("config")) return json(res, 403, { error: "Keine Berechtigung" });
      const ctl = simControls.get(path.slice("/api/sim/".length));
      try {
        const { online } = JSON.parse((await readBody(req)) ?? "");
        if (!ctl || typeof online !== "boolean") throw new Error();
        ctl.setOnline(online);
        return void res.writeHead(204).end();
      } catch {
        return json(res, 400, { error: "Ungültige Anfrage" });
      }
    }
    return json(res, 404, { error: "Nicht gefunden" });
  }

  function serveStatic(res: ServerResponse, pathname: string) {
    if (!opts.staticDir) return void res.writeHead(404).end();
    const rel = normalize(pathname === "/" ? "/index.html" : pathname).replace(/^(\.\.[/\\])+/, "");
    let file = join(opts.staticDir, rel);
    if (!file.startsWith(opts.staticDir) || !existsSync(file) || !statSync(file).isFile()) file = join(opts.staticDir, "index.html");
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  }

  // WebSocket: only logged-in accounts, only from the same origin.
  const wss = new WebSocketServer({ noServer: true });
  http.on("upgrade", (req, socket, head) => {
    const a = new URL(req.url ?? "/", "http://localhost").pathname === "/ws" && sameOrigin(req) ? accountOf(req) : undefined;
    if (!a) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return void socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => connect(ws, a.id));
  });

  function connect(ws: WebSocket, accountId: string) {
    const send = (m: unknown) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
    // Subscribe first, then send the snapshot: no change can fall between the two.
    const off = hub.subscribe((e) => send(e));
    const first = accounts.byId(accountId)!;
    send({ type: "snapshot", ...hub.snapshot(), me: toMe(first), sim: !!opts.simControls && first.rights.includes("config") });
    ws.on("close", off);
    ws.on("message", async (data) => {
      const m = parse(data.toString());
      if (!m) return send({ type: "error", message: "Ungültige Nachricht" });
      // Re-read the account for every message: a revoked right or disabled account applies at once.
      const a = accounts.byId(accountId);
      if (!a || a.disabled) return void ws.close(4401, "Nicht angemeldet");
      if (!a.rights.includes(NEEDS[m.type])) {
        return send({ type: "error", message: "Keine Berechtigung", device: m.type === "set" ? m.device : undefined, fn: m.type === "set" ? m.fn : undefined });
      }
      try {
        if (m.type === "set") await hub.set(m.device, m.fn, m.value);
        else await hub.applyScene(m.scene);
      } catch (err) {
        send({
          type: "error",
          message: err instanceof CommandError ? err.message : "Interner Fehler",
          device: m.type === "set" ? m.device : undefined,
          fn: m.type === "set" ? m.fn : undefined,
        });
      }
    });
  }

  http.on("close", () => wss.close());
  return http;
}

export { COOKIE };
