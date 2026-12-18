// Account administration without a web UI: npm run account -w server -- <command>
import { resolve } from "node:path";
import { RIGHTS, AccountStore, type Right } from "./accounts.js";

const store = new AccountStore(resolve(process.env.DATA_DIR ?? "data", "accounts.json"));
const [cmd, ...args] = process.argv.slice(2);
const rights = (s?: string) => (s ?? "").split(",").filter(Boolean) as Right[];

const usage = `Befehle:
  list
  add <name> <rechte> [geräte]      Passwort über TW_PASSWORD; Geräte: IDs kommagetrennt, * = alle (Standard: keine)
  interfaces <name> <geräte>
  rights <name> <rechte>
  password <name>                     neues Passwort über TW_PASSWORD
  disable <name> | enable <name>
Rechte: ${RIGHTS.join(", ")}`;

try {
  const find = (n?: string) => store.byName(n ?? "") ?? (() => { throw new Error("Unbekanntes Konto"); })();
  if (cmd === "list") for (const a of store.list()) console.log(`${a.username}\t${a.rights.join(",") || "-"}\t${a.interfaces.join(",") || "-"}${a.disabled ? "\t(gesperrt)" : ""}`);
  else if (cmd === "add") { await store.create(args[0] ?? "", process.env.TW_PASSWORD ?? "", rights(args[1]), (args[2] ?? "").split(",").filter(Boolean)); console.log("Konto angelegt"); }
  else if (cmd === "rights") { store.setRights(find(args[0]).id, rights(args[1])); console.log("Rechte gesetzt"); }
  else if (cmd === "interfaces") { store.setInterfaces(find(args[0]).id, (args[1] ?? "").split(",").filter(Boolean)); console.log("Geräte gesetzt"); }
  else if (cmd === "password") { await store.setPassword(find(args[0]).id, process.env.TW_PASSWORD ?? ""); console.log("Passwort gesetzt"); }
  else if (cmd === "disable" || cmd === "enable") { store.setDisabled(find(args[0]).id, cmd === "disable"); console.log("Konto aktualisiert"); }
  else console.log(usage);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
