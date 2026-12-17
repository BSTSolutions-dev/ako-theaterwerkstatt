import { randomBytes } from "node:crypto";

const TTL_MS = 12 * 60 * 60 * 1000;
export const COOKIE = "tw_session";

/** In-memory sessions: a server restart logs everyone out, which is fine for one room. */
export class Sessions {
  private map = new Map<string, { accountId: string; expires: number }>();

  create(accountId: string): string {
    const token = randomBytes(32).toString("base64url");
    this.map.set(token, { accountId, expires: Date.now() + TTL_MS });
    return token;
  }
  accountId(token: string | undefined): string | undefined {
    if (!token) return undefined;
    const s = this.map.get(token);
    if (!s) return undefined;
    if (s.expires < Date.now()) {
      this.map.delete(token);
      return undefined;
    }
    return s.accountId;
  }
  destroy(token: string | undefined): void {
    if (token) this.map.delete(token);
  }
}

export function cookieFrom(header: string | undefined, name = COOKIE): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

export function setCookie(token: string): string {
  // HttpOnly: not readable by scripts. SameSite=Strict: not sent from other sites.
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${TTL_MS / 1000}`;
}
export const clearCookie = `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;

/** Blocks password guessing: 5 failures per user+address lock further tries for one minute. */
export class LoginThrottle {
  private fails = new Map<string, { n: number; until: number }>();
  constructor(private now = () => Date.now()) {}
  blocked(key: string): boolean {
    const f = this.fails.get(key);
    return !!f && f.n >= 5 && f.until > this.now();
  }
  fail(key: string): void {
    const f = this.fails.get(key);
    const n = f && f.until > this.now() ? f.n + 1 : 1;
    this.fails.set(key, { n, until: this.now() + 60_000 });
  }
  ok(key: string): void {
    this.fails.delete(key);
  }
}
