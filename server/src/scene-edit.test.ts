import { afterEach, describe, expect, it } from "vitest";
import { Client, login, PASSWORD, runCleanup, setup } from "./test-utils.js";

afterEach(runCleanup);

const draft = { name: "Meine Szene", actions: [{ device: "dimmer-buehne", fn: "level", value: 0.5 }] };
const users = {
  anna: ["live", "scene.run", "scene.edit"] as const,
  ben: ["scene.run", "scene.edit"] as const,
  lehrer: ["scene.run"] as const,
  admin: ["live", "scene.run", "scene.edit", "config"] as const,
};
const open = async (port: number, name: keyof typeof users) => {
  const c = new Client(port, await login(port, name));
  await c.ready();
  return c;
};
const setupAll = () => setup(Object.fromEntries(Object.entries(users).map(([k, v]) => [k, [...v]])) as any);
const lastScenes = (c: Client) => [...c.msgs].reverse().find((m) => m.type === "scenes")?.scenes as any[];

describe("saving needs the password again", () => {
  it("saves a personal scene with the right password", async () => {
    const { port, hub } = await setupAll();
    const anna = await open(port, "anna");
    anna.send({ type: "scene.save", scene: draft, password: PASSWORD });
    await anna.waitFor((m) => m.type === "sceneSaved");
    const mine = hub.allScenes().find((s) => s.name === "Meine Szene")!;
    expect(mine.owner).toBeTruthy();
    expect(lastScenes(anna).some((s) => s.id === mine.id)).toBe(true);
  });

  it("refuses a wrong password and stores nothing", async () => {
    const { port, hub } = await setupAll();
    const anna = await open(port, "anna");
    anna.send({ type: "scene.save", scene: draft, password: "falsches passwort" });
    await anna.waitFor((m) => m.type === "error" && m.message === "Passwort falsch");
    expect(hub.allScenes().some((s) => s.name === "Meine Szene")).toBe(false);
  });

  it("refuses a missing password as malformed", async () => {
    const { port, hub } = await setupAll();
    const anna = await open(port, "anna");
    anna.send({ type: "scene.save", scene: draft });
    await anna.waitFor((m) => m.type === "error" && m.message === "Ungültige Nachricht");
    expect(hub.allScenes().length).toBe(1);
  });

  it("locks password guessing after five tries", async () => {
    const { port } = await setupAll();
    const anna = await open(port, "anna");
    for (let i = 0; i < 5; i++) anna.send({ type: "scene.save", scene: draft, password: "falsches passwort" });
    anna.send({ type: "scene.save", scene: draft, password: PASSWORD });
    await anna.waitFor((m) => m.type === "error" && m.message.startsWith("Zu viele Versuche"));
    await anna.expectNone((m) => m.type === "sceneSaved");
  });

  it("deleting also needs the password", async () => {
    const { port, hub } = await setupAll();
    const anna = await open(port, "anna");
    anna.send({ type: "scene.save", scene: draft, password: PASSWORD });
    await anna.waitFor((m) => m.type === "sceneSaved");
    const id = hub.allScenes().find((s) => s.owner)!.id;
    anna.send({ type: "scene.delete", scene: id, password: "falsches passwort" });
    await anna.waitFor((m) => m.type === "error" && m.message === "Passwort falsch");
    expect(hub.allScenes().some((s) => s.id === id)).toBe(true);
    anna.send({ type: "scene.delete", scene: id, password: PASSWORD });
    await anna.waitFor((m) => m.type === "sceneSaved" && anna.msgs.filter((x) => x.type === "sceneSaved").length === 2);
    expect(hub.allScenes().some((s) => s.id === id)).toBe(false);
  });
});

describe("rights", () => {
  it("a scene-only account cannot save or delete", async () => {
    const { port, hub } = await setupAll();
    const c = await open(port, "lehrer");
    c.send({ type: "scene.save", scene: draft, password: PASSWORD });
    c.send({ type: "scene.delete", scene: "sprechveranstaltung", password: PASSWORD });
    await c.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
    await c.expectNone((m) => m.type === "sceneSaved");
    expect(hub.allScenes().map((s) => s.id)).toEqual(["sprechveranstaltung"]);
  });

  it("scene.edit alone cannot change or delete a shared scene, config can", async () => {
    const { port, hub } = await setupAll();
    const anna = await open(port, "anna");
    anna.send({ type: "scene.save", scene: { id: "sprechveranstaltung", ...draft }, password: PASSWORD });
    anna.send({ type: "scene.delete", scene: "sprechveranstaltung", password: PASSWORD });
    await anna.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
    await anna.expectNone((m) => m.type === "sceneSaved");
    expect(hub.allScenes()[0]!.name).toBe("Sprechveranstaltung");
    const admin = await open(port, "admin");
    admin.send({ type: "scene.save", scene: { id: "sprechveranstaltung", name: "Sprechen", actions: draft.actions }, password: PASSWORD });
    await admin.waitFor((m) => m.type === "sceneSaved");
    expect(hub.allScenes()[0]!.name).toBe("Sprechen");
  });

  it("personal scenes are invisible and untouchable for other accounts", async () => {
    const { port, hub } = await setupAll();
    const anna = await open(port, "anna"), ben = await open(port, "ben");
    anna.send({ type: "scene.save", scene: draft, password: PASSWORD });
    await anna.waitFor((m) => m.type === "sceneSaved");
    const id = hub.allScenes().find((s) => s.owner)!.id;
    await ben.expectNone((m) => m.type === "scenes" && m.scenes.some((s: any) => s.id === id));
    ben.send({ type: "scene", scene: id });
    ben.send({ type: "scene.save", scene: { id, name: "geklaut", actions: draft.actions }, password: PASSWORD });
    ben.send({ type: "scene.delete", scene: id, password: PASSWORD });
    await ben.waitFor((m) => m.type === "error" && m.message === "Unbekannte Szene");
    await ben.expectNone((m) => m.type === "sceneSaved" || m.type === "sceneResult");
    expect(hub.allScenes().find((s) => s.id === id)!.name).toBe("Meine Szene");
    // running it does not leak the result to others either
    anna.send({ type: "scene", scene: id });
    await anna.waitFor((m) => m.type === "sceneResult");
    await ben.expectNone((m) => m.type === "sceneResult");
  });

  it("only config may create a shared scene", async () => {
    const { port, hub } = await setupAll();
    const anna = await open(port, "anna");
    anna.send({ type: "scene.save", scene: { ...draft, shared: true }, password: PASSWORD });
    await anna.waitFor((m) => m.type === "error" && m.message === "Keine Berechtigung");
    const admin = await open(port, "admin");
    admin.send({ type: "scene.save", scene: { ...draft, shared: true }, password: PASSWORD });
    await admin.waitFor((m) => m.type === "sceneSaved");
    expect(hub.allScenes().filter((s) => !s.owner).length).toBe(2);
  });
});

describe("copies and validation", () => {
  it("a copy is independent of its source", async () => {
    const { port, hub } = await setupAll();
    const anna = await open(port, "anna");
    const source = hub.allScenes()[0]!;
    anna.send({ type: "scene.save", scene: { name: "Kopie", actions: source.actions }, password: PASSWORD }); // no id: new scene
    await anna.waitFor((m) => m.type === "sceneSaved");
    const copy = hub.allScenes().find((s) => s.name === "Kopie")!;
    anna.send({ type: "scene.save", scene: { id: copy.id, name: "Kopie", actions: draft.actions }, password: PASSWORD });
    await anna.waitFor((m) => m.type === "sceneSaved" && anna.msgs.filter((x) => x.type === "sceneSaved").length === 2);
    expect(hub.allScenes().find((s) => s.id === source.id)!.actions.length).toBe(4);
    expect(copy.id).not.toBe(source.id);
  });

  it.each([
    ["unbekanntes Gerät", { name: "x", actions: [{ device: "nope", fn: "level", value: 0.5 }] }],
    ["unbekannte Funktion", { name: "x", actions: [{ device: "dimmer-buehne", fn: "nope", value: 0.5 }] }],
    ["Wert außerhalb", { name: "x", actions: [{ device: "dimmer-buehne", fn: "level", value: 2 }] }],
    ["Stumm mit 0.5", { name: "x", actions: [{ device: "mixer-1", fn: "ch1.mute", value: 0.5 }] }],
    ["leere Szene", { name: "x", actions: [] }],
    ["leerer Name", { name: "  ", actions: [{ device: "dimmer-buehne", fn: "level", value: 0.5 }] }],
    ["doppelte Funktion", { name: "x", actions: [{ device: "dimmer-buehne", fn: "level", value: 0.1 }, { device: "dimmer-buehne", fn: "level", value: 0.2 }] }],
  ])("rejects %s", async (_n, scene) => {
    const { port, hub } = await setupAll();
    const anna = await open(port, "anna");
    anna.send({ type: "scene.save", scene, password: PASSWORD });
    await anna.waitFor((m) => m.type === "error" && m.message !== "Passwort falsch");
    expect(hub.allScenes().length).toBe(1);
  });
});
