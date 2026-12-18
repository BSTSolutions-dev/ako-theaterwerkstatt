import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type ActivityType = "login" | "login-failed" | "logout" | "set" | "scene" | "scene-edit" | "account" | "denied";

export interface ActivityEntry {
  /** Unix time in milliseconds. */
  at: number;
  /** Account name the action was done by (or "(unbekannt)" for a failed login with an unknown name). */
  user: string;
  type: ActivityType;
  /** Short German text for the log view. Never contains passwords. */
  detail: string;
  /** Identifies what a "set" changed, so a fader drag becomes one entry instead of dozens. */
  key?: string;
}

const COALESCE_MS = 5000;

/**
 * Keeps only the most recent actions (default 500 in total), in memory and in one small JSON file.
 * It is an activity view for the admin, not an audit trail: old entries fall off by design.
 */
export class ActivityLog {
  private entries: ActivityEntry[] = [];
  private timer?: NodeJS.Timeout;

  constructor(private file?: string, private max = 500, private now = () => Date.now()) {
    if (file && existsSync(file)) {
      try {
        const data = JSON.parse(readFileSync(file, "utf8"));
        if (Array.isArray(data)) this.entries = data.filter(valid).slice(-max);
      } catch { /* a damaged log is not worth stopping the server for */ }
    }
  }

  add(user: string, type: ActivityType, detail: string, key?: string): void {
    const at = this.now();
    const last = this.entries[this.entries.length - 1];
    if (key && last && last.user === user && last.type === type && last.key === key && at - last.at < COALESCE_MS) {
      last.at = at; // moving a fader sends many values: show the latest one only
      last.detail = detail;
    } else {
      this.entries.push({ at, user, type, detail, ...(key ? { key } : {}) });
      if (this.entries.length > this.max) this.entries.splice(0, this.entries.length - this.max);
    }
    this.schedule();
  }

  /** Newest first. */
  list(user?: string, limit = 100): ActivityEntry[] {
    const all = user ? this.entries.filter((e) => e.user === user) : this.entries;
    return all.slice(-Math.max(1, Math.min(limit, this.max))).reverse().map(({ key, ...e }) => e);
  }

  users(): string[] {
    return [...new Set(this.entries.map((e) => e.user))].sort((a, b) => a.localeCompare(b));
  }

  /** Writes now. Called on shutdown; otherwise writes are batched. */
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.entries), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  private schedule(): void {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => this.flush(), 2000);
    this.timer.unref();
  }
}

function valid(e: any): e is ActivityEntry {
  return typeof e?.at === "number" && typeof e?.user === "string" && typeof e?.type === "string" && typeof e?.detail === "string";
}
