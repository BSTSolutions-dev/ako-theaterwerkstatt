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
  /** Ends every session of one account, e.g. after a password reset. */
  destroyAccount(accountId: string): void {
    for (const [t, s] of this.map) if (s.accountId === accountId) this.map.delete(t);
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

/**
 * Blocks password guessing: 5 attempts per user+address within a minute, then a one-minute lock.
 * take() counts the attempt BEFORE the password is checked, so parallel requests cannot slip past
 * the limit while earlier checks are still running. A correct password clears the count with ok().
 */
export class LoginThrottle {
  private tries = new Map<string, { n: number; since: number }>();
  constructor(private now = () => Date.now()) {}
  /** Returns false if the key is locked; otherwise counts one attempt. */
  take(key: string): boolean {
    const t = this.tries.get(key);
    if (!t || this.now() - t.since > 60_000) {
      this.tries.set(key, { n: 1, since: this.now() });
      return true;
    }
    if (t.n >= 5) return false;
    t.n++;
    return true;
  }
  ok(key: string): void {
    this.tries.delete(key);
  }
}
