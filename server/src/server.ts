import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { ALL_INTERFACES, RIGHTS, canUse, toListed, toMe, type Account, type AccountStore, type Right } from "./accounts.js";
import { ActivityLog } from "./activity.js";
import { CommandError, type Hub } from "./hub.js";
import type { Scene } from "./profiles.js";
import { randomBytes } from "node:crypto";
import { simControls } from "./plugins-sim.js";
import { clearCookie, COOKIE, cookieFrom, LoginThrottle, Sessions, setCookie } from "./sessions.js";

interface Options {
  hub: Hub;
  accounts: AccountStore;
  sessions?: Sessions;
  /** Recent user actions. A throwaway in-memory log is used if none is given. */
  activity?: ActivityLog;
  /** Built web UI. Skipped if the folder does not exist. */
  staticDir?: string;
  /** Enables POST /api/sim/:id for simulated outages (needs the config right). */
  simControls?: boolean;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".json": "application/json",
};

interface SceneDraft {
  id?: string;
  name: string;
  actions: { device: string; fn: string; value: number }[];
  shared?: boolean;
}

type ClientMsg =
  | { type: "set"; device: string; fn: string; value: number }
  | { type: "scene"; scene: string }
  | { type: "scene.save"; scene: SceneDraft; password: string }
  | { type: "scene.delete"; scene: string; password: string };

function parse(raw: string): ClientMsg | null {
  try {
    const m = JSON.parse(raw);
    if (m?.type === "set" && typeof m.device === "string" && typeof m.fn === "string" && typeof m.value === "number") return m;
    if (m?.type === "scene" && typeof m.scene === "string") return m;
    if (m?.type === "scene.delete" && typeof m.scene === "string" && typeof m.password === "string") return m;
    const d = m?.scene;
    if (m?.type === "scene.save" && typeof m.password === "string" && typeof d?.name === "string" && Array.isArray(d.actions)
      && (d.id === undefined || typeof d.id === "string")
      && d.actions.every((a: any) => typeof a?.device === "string" && typeof a?.fn === "string" && typeof a?.value === "number")) return m;
  } catch { /* ignore */ }
  return null;
}

/** Which right each action needs. The server checks this on every message. */
const NEEDS: Record<ClientMsg["type"], Right> = { set: "live", scene: "scene.run", "scene.save": "scene.edit", "scene.delete": "scene.edit" };

/** Shared scenes are visible to everyone who may run scenes; personal scenes only to their owner. */
const visibleTo = (s: Scene, a: Account) => !s.owner || s.owner === a.id;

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
  const activity = opts.activity ?? new ActivityLog();
  const pct = (v: number) => `${Math.round(v * 100)} %`;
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
        if (req.method !== "GET" && !sameOrigin(req)) return json(res, 403, { error: "Ungültiger Ursprung" });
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
      // The typed name is only logged if it belongs to a real account: people mistype passwords into this field.
      const known = accounts.byName(username)?.username ?? "(unbekannt)";
      if (!throttle.take(key)) {
        activity.add(known, "login-failed", "Anmeldung gesperrt (zu viele Versuche)");
        return json(res, 429, { error: "Zu viele Versuche, bitte eine Minute warten" });
      }
      const a = await accounts.verify(username, password);
      if (!a) {
        activity.add(known, "login-failed", "Anmeldung fehlgeschlagen");
        return json(res, 401, { error: "Benutzername oder Passwort falsch" });
      }
      throttle.ok(key);
      activity.add(a.username, "login", "Angemeldet");
      return json(res, 200, toMe(a), { "set-cookie": setCookie(sessions.create(a.id)) });
    }
    if (path === "/api/logout" && req.method === "POST") {
      const who = accountOf(req);
      if (who) activity.add(who.username, "logout", "Abgemeldet");
      sessions.destroy(cookieFrom(req.headers.cookie));
      return json(res, 200, {}, { "set-cookie": clearCookie });
    }
    if (path === "/api/activity" && req.method === "GET") {
      const a = accountOf(req);
      if (!a) return json(res, 401, { error: "Nicht angemeldet" });
      if (!a.rights.includes("config")) return json(res, 403, { error: "Keine Berechtigung" });
      const q = new URL(req.url ?? "/", "http://localhost").searchParams;
      const limit = Number(q.get("limit") ?? 100);
      return json(res, 200, { users: activity.users(), entries: activity.list(q.get("user") ?? undefined, Number.isFinite(limit) ? limit : 100) });
    }
    if (path === "/api/accounts" || path.startsWith("/api/accounts/")) return await accountsApi(req, res, path);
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

  /**
   * Account administration: needs the config right AND the admin's own password for every change.
   * It refuses changes that would lock everyone out of administration.
   */
  async function accountsApi(req: IncomingMessage, res: ServerResponse, path: string) {
    const admin = accountOf(req);
    if (!admin) return json(res, 401, { error: "Nicht angemeldet" });
    if (!admin.rights.includes("config")) return json(res, 403, { error: "Keine Berechtigung" });
    if (path === "/api/accounts" && req.method === "GET") return json(res, 200, accounts.list().map(toListed));

    let b: any;
    try { b = JSON.parse((await readBody(req)) ?? ""); } catch { return json(res, 400, { error: "Ungültige Anfrage" }); }
    if (typeof b?.adminPassword !== "string") return json(res, 400, { error: "Passwort zur Bestätigung fehlt" });
    const key = `${admin.username.toLowerCase()}|${req.socket.remoteAddress}`;
    if (!throttle.take(key)) return json(res, 429, { error: "Zu viele Versuche, bitte eine Minute warten" });
    if (!(await accounts.verify(admin.username, b.adminPassword))) return json(res, 403, { error: "Passwort falsch" });
    throttle.ok(key);

    const known = new Set([ALL_INTERFACES, ...hub.deviceIds()]);
    const interfacesKnown = (l: unknown): l is string[] => Array.isArray(l) && l.every((x) => typeof x === "string" && known.has(x));
    const rightsOk = (r: unknown): r is Right[] => Array.isArray(r) && r.every((x) => RIGHTS.includes(x));
    try {
      if (path === "/api/accounts" && req.method === "POST") {
        if (typeof b.username !== "string" || typeof b.password !== "string" || !rightsOk(b.rights)) throw new Error("Ungültige Anfrage");
        if (b.interfaces !== undefined && !interfacesKnown(b.interfaces)) throw new Error("Unbekanntes Gerät in der Geräteliste");
        const created = await accounts.create(b.username, b.password, b.rights, b.interfaces ?? []);
        activity.add(admin.username, "account", `Konto „${created.username}“ angelegt`);
        return json(res, 201, toListed(created));
      }
      const target = accounts.byId(path.slice("/api/accounts/".length));
      if (req.method === "PATCH" && target) {
        if (b.rights !== undefined && !rightsOk(b.rights)) throw new Error("Ungültige Anfrage");
        if (b.disabled !== undefined && typeof b.disabled !== "boolean") throw new Error("Ungültige Anfrage");
        if (b.interfaces !== undefined && !interfacesKnown(b.interfaces)) throw new Error("Unbekanntes Gerät in der Geräteliste");
        if (b.password !== undefined && typeof b.password !== "string") throw new Error("Ungültige Anfrage");
        const rights: Right[] = b.rights ?? target.rights;
        const disabled: boolean = b.disabled ?? target.disabled;
        // Keep at least one active account that can administer, and never let admins lock themselves out.
        const others = accounts.list().filter((x) => x.id !== target.id && !x.disabled && x.rights.includes("config"));
        if ((!rights.includes("config") || disabled) && target.rights.includes("config") && !target.disabled && others.length === 0) {
          throw new Error("Es muss mindestens ein aktives Konto mit Recht „config“ bleiben");
        }
        if (target.id === admin.id && (disabled || !rights.includes("config"))) throw new Error("Das eigene Konto kann nicht gesperrt oder herabgestuft werden");
        if (b.password !== undefined) await accounts.setPassword(target.id, b.password);
        accounts.setRights(target.id, rights);
        if (b.interfaces !== undefined) accounts.setInterfaces(target.id, b.interfaces);
        accounts.setDisabled(target.id, disabled);
        if (b.password !== undefined || disabled) sessions.destroyAccount(target.id);
        const changed = [b.rights !== undefined && "Rechte", b.interfaces !== undefined && "Geräte", b.password !== undefined && "Passwort", b.disabled !== undefined && (disabled ? "gesperrt" : "entsperrt")].filter(Boolean);
        activity.add(admin.username, "account", `Konto „${target.username}“ geändert (${changed.join(", ") || "nichts"})`);
        return json(res, 200, toListed(target));
      }
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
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
  // 64 KiB is far more than any message needs; the ws default of 100 MiB would let one account exhaust memory.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  http.on("upgrade", (req, socket, head) => {
    const a = new URL(req.url ?? "/", "http://localhost").pathname === "/ws" && sameOrigin(req) ? accountOf(req) : undefined;
    if (!a) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return void socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => connect(ws, a.id, req.socket.remoteAddress, cookieFrom(req.headers.cookie)));
  });

  function connect(ws: WebSocket, accountId: string, remote: string | undefined, token: string | undefined) {
    const send = (m: unknown) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
    // Subscribe first, then send the snapshot: no change can fall between the two.
    // Clients get a scene list without account ids: "shared" says whether it belongs to everyone.
    const mine = () => hub.allScenes()
      .filter((sc) => { const a = accounts.byId(accountId); return !!a && visibleTo(sc, a); })
      .map(({ owner, ...rest }) => ({ ...rest, shared: !owner }));
    const off = hub.subscribe((e) => {
      if (e.type === "scenes") return send({ type: "scenes", scenes: mine() });
      if (e.type === "sceneResult" && !mine().some((sc) => sc.id === e.result.sceneId)) return; // not someone else's personal scene
      send(e);
    });
    const first = accounts.byId(accountId)!;
    send({ type: "snapshot", ...hub.snapshot(), scenes: mine(), me: toMe(first), sim: !!opts.simControls && first.rights.includes("config") });
    ws.on("close", off);
    ws.on("error", () => ws.terminate()); // e.g. oversized message: close this client, never crash the server
    ws.on("message", async (data) => {
      const m = parse(data.toString());
      if (!m) return send({ type: "error", message: "Ungültige Nachricht" });
      // Re-read the account for every message: a revoked right or disabled account applies at once.
      const a = accounts.byId(accountId);
      if (!a || a.disabled || sessions.accountId(token) !== accountId) return void ws.close(4401, "Nicht angemeldet");
      if (!a.rights.includes(NEEDS[m.type])) {
        activity.add(a.username, "denied", `${m.type === "set" ? "Regler" : m.type === "scene" ? "Szene starten" : "Szene ändern"}: keine Berechtigung`);
        return send({ type: "error", message: "Keine Berechtigung", device: m.type === "set" ? m.device : undefined, fn: m.type === "set" ? m.fn : undefined });
      }
      try {
        if (m.type === "set") {
          const what = hub.describe(m.device, m.fn);
          if (!canUse(a, m.device, m.fn)) {
            activity.add(a.username, "denied", `${what.device}: keine Berechtigung`);
            throw new CommandError("Keine Berechtigung");
          }
          await hub.set(m.device, m.fn, m.value);
          activity.add(a.username, "set", `${what.device}, ${what.fn}: ${pct(m.value)}`, `${m.device}/${m.fn}`);
        } else if (m.type === "scene") {
          const sc = hub.allScenes().find((x) => x.id === m.scene);
          if (!sc || !visibleTo(sc, a)) throw new CommandError("Unbekannte Szene");
          // A scene only reaches the devices this account may use; the rest is reported as refused.
          const result = await hub.applyScene(m.scene, (device) => canUse(a, device));
          const label = { applied: "angewendet", partial: "teilweise angewendet", failed: "nicht angewendet" }[result.status];
          activity.add(a.username, "scene", `Szene „${sc.name}“ ${label}`);
        } else {
          // Saving changes stored behaviour: ask for the password again, with the same lockout as the login.
          const key = `${a.username.toLowerCase()}|${remote}`;
          if (!throttle.take(key)) throw new CommandError("Zu viele Versuche, bitte eine Minute warten");
          if (!(await accounts.verify(a.username, m.password))) {
            activity.add(a.username, "denied", "Szene ändern: Passwort falsch");
            throw new CommandError("Passwort falsch");
          }
          throttle.ok(key);
          // The password check takes time: rights or the session may have changed meanwhile, so check again.
          const now = accounts.byId(accountId);
          if (!now || now.disabled || sessions.accountId(token) !== accountId) return void ws.close(4401, "Nicht angemeldet");
          if (!now.rights.includes(NEEDS[m.type])) throw new CommandError("Keine Berechtigung");
          if (m.type === "scene.save") {
            saveScene(now, m.scene);
            activity.add(now.username, "scene-edit", `Szene „${m.scene.name.trim()}“ gespeichert`);
          } else {
            const name = hub.allScenes().find((x) => x.id === m.scene)?.name ?? "?";
            deleteScene(now, m.scene);
            activity.add(now.username, "scene-edit", `Szene „${name}“ gelöscht`);
          }
          send({ type: "sceneSaved" });
        }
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

  /** Own scenes need scene.edit. Shared scenes need config. Someone else's personal scene does not exist for you. */
  function editable(a: Account, sc: Scene): boolean {
    if (!visibleTo(sc, a)) throw new CommandError("Unbekannte Szene");
    if (!sc.owner && !a.rights.includes("config")) throw new CommandError("Keine Berechtigung");
    // Changing or deleting a scene that reaches devices this account may not use would let it act on them.
    if (!sc.actions.every((x) => canUse(a, x.device, x.fn))) throw new CommandError("Keine Berechtigung");
    return true;
  }

  function saveScene(a: Account, d: SceneDraft) {
    // A scene may only contain actions on devices the author may use (otherwise it is live control by detour).
    if (!d.actions.every((x) => canUse(a, x.device, x.fn))) throw new CommandError("Keine Berechtigung für eines der Geräte");
    const existing = d.id ? hub.allScenes().find((x) => x.id === d.id) : undefined;
    if (d.id && !existing) throw new CommandError("Unbekannte Szene");
    if (existing) {
      editable(a, existing);
      hub.saveScene({ id: existing.id, name: d.name, actions: d.actions, ...(existing.owner ? { owner: existing.owner } : {}) });
    } else {
      if (d.shared && !a.rights.includes("config")) throw new CommandError("Keine Berechtigung");
      // A new scene is always an independent copy: it never shares edits with the scene it was made from.
      hub.saveScene({ id: randomBytes(6).toString("hex"), name: d.name, actions: d.actions, ...(d.shared ? {} : { owner: a.id }) });
    }
  }

  function deleteScene(a: Account, id: string) {
    const sc = hub.allScenes().find((x) => x.id === id);
    if (!sc) throw new CommandError("Unbekannte Szene");
    editable(a, sc);
    hub.deleteScene(id);
  }

  http.on("close", () => wss.close());
  return http;
}

export { COOKIE };
