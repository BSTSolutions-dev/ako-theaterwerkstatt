import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

/** Separate rights (ADR-003). Running a stored scene never implies live control. */
export const RIGHTS = ["live", "scene.run", "scene.edit", "config"] as const;
export type Right = (typeof RIGHTS)[number];

/** "*" in Account.interfaces means every device, including ones added later. */
export const ALL_INTERFACES = "*";

export interface Account {
  id: string;
  username: string;
  /** scrypt$salt$hash, base64. Never the password. */
  passwordHash: string;
  rights: Right[];
  /**
   * Which devices (interfaces such as the mixer or a DMX node) the account may use at all.
   * This scopes every right: live control, running scenes and saving scenes only reach these devices.
   */
  interfaces: string[];
  disabled: boolean;
}

export interface Me {
  username: string;
  rights: Right[];
  interfaces: string[];
}

/**
 * The single place that decides whether an account may touch a device. Rights say WHAT an account
 * may do; this says WHERE. The fn argument is unused today and kept so finer rules (per channel)
 * can be added later without touching the callers.
 */
export function canUse(a: Pick<Account, "interfaces">, device: string, _fn?: string): boolean {
  return a.interfaces.includes(ALL_INTERFACES) || a.interfaces.includes(device);
}

const interfacesOk = (l: unknown): l is string[] =>
  Array.isArray(l) && l.every((x) => typeof x === "string" && (x === ALL_INTERFACES || /^[a-z0-9][a-z0-9-]*$/.test(x)));

async function hash(password: string): Promise<string> {
  const salt = randomBytes(16);
  const h = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${h.toString("base64")}`;
}

async function check(password: string, stored: string): Promise<boolean> {
  const [alg, salt, h] = stored.split("$");
  if (alg !== "scrypt" || !salt || !h) return false;
  const expected = Buffer.from(h, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

const DUMMY = hash("dummy-password-for-timing");

/** Accounts are created by an admin (CLI or a user with the config right), never self-registered. */
export class AccountStore {
  private accounts: Account[] = [];

  /** file undefined keeps everything in memory (tests). */
  constructor(private file?: string) {
    if (file && existsSync(file)) {
      this.accounts = JSON.parse(readFileSync(file, "utf8"));
      // Files written before interfaces existed were unrestricted: keep that instead of locking everyone out.
      for (const acc of this.accounts) acc.interfaces ??= [ALL_INTERFACES];
    }
  }

  list(): Account[] {
    return this.accounts;
  }
  byId(id: string): Account | undefined {
    return this.accounts.find((a) => a.id === id);
  }
  byName(username: string): Account | undefined {
    return this.accounts.find((a) => a.username.toLowerCase() === username.toLowerCase());
  }

  async create(username: string, password: string, rights: Right[], interfaces: string[] = []): Promise<Account> {
    if (!/^[a-zA-Z0-9._-]{2,32}$/.test(username)) throw new Error("Ungültiger Benutzername");
    if (password.length < 8) throw new Error("Passwort zu kurz (mindestens 8 Zeichen)");
    if (this.byName(username)) throw new Error("Benutzername existiert bereits");
    if (!rights.every((r) => RIGHTS.includes(r))) throw new Error("Unbekanntes Recht");
    if (!interfacesOk(interfaces)) throw new Error("Ungültige Geräteliste");
    const account: Account = {
      id: randomBytes(8).toString("hex"),
      username,
      passwordHash: await hash(password),
      rights: [...new Set(rights)],
      interfaces: [...new Set(interfaces)],
      disabled: false,
    };
    this.accounts.push(account);
    this.persist();
    return account;
  }

  setRights(id: string, rights: Right[]): void {
    const a = this.byId(id);
    if (!a) throw new Error("Unbekanntes Konto");
    if (!rights.every((r) => RIGHTS.includes(r))) throw new Error("Unbekanntes Recht");
    a.rights = [...new Set(rights)];
    this.persist();
  }
  setInterfaces(id: string, interfaces: string[]): void {
    const a = this.byId(id);
    if (!a) throw new Error("Unbekanntes Konto");
    if (!interfacesOk(interfaces)) throw new Error("Ungültige Geräteliste");
    a.interfaces = [...new Set(interfaces)];
    this.persist();
  }
  setDisabled(id: string, disabled: boolean): void {
    const a = this.byId(id);
    if (!a) throw new Error("Unbekanntes Konto");
    a.disabled = disabled;
    this.persist();
  }
  async setPassword(id: string, password: string): Promise<void> {
    const a = this.byId(id);
    if (!a) throw new Error("Unbekanntes Konto");
    if (password.length < 8) throw new Error("Passwort zu kurz (mindestens 8 Zeichen)");
    a.passwordHash = await hash(password);
    this.persist();
  }

  /** Returns the account for correct credentials. Takes similar time for unknown users. */
  async verify(username: string, password: string): Promise<Account | undefined> {
    const a = this.byName(username);
    const ok = await check(password, a?.passwordHash ?? (await DUMMY));
    return a && ok && !a.disabled ? a : undefined;
  }

  private persist(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.accounts, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}

/** Safe view of an account for the admin list: never the hash. */
export function toListed(a: Account) {
  return { id: a.id, username: a.username, rights: a.rights, interfaces: a.interfaces, disabled: a.disabled };
}

export function toMe(a: Account): Me {
  return { username: a.username, rights: a.rights, interfaces: a.interfaces };
}
