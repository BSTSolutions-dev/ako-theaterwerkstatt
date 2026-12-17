import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { DeviceProfile } from "./plugin.js";
import type { PluginRegistry } from "./registry.js";

export interface SceneAction {
  device: string;
  fn: string;
  value: number;
}
export interface Scene {
  id: string;
  name: string;
  actions: SceneAction[];
  /** Account id of the owner of a personal scene. Absent: shared scene, visible to everyone who may run scenes. */
  owner?: string;
}

/** Simulated demo setup used only when no profiles file exists yet. */
export const DEFAULT_PROFILES: DeviceProfile[] = [
  { id: "mixer-1", name: "Mischpult (Simulation)", plugin: "sim-mixer", enabled: true,
    config: { channels: [{ id: "ch1", name: "Rednerpult" }, { id: "ch2", name: "Funkmikro" }] } },
  { id: "dimmer-buehne", name: "Bühne", plugin: "sim-dimmer", enabled: true, config: {} },
  { id: "dimmer-publikum", name: "Publikum", plugin: "sim-dimmer", enabled: true, config: {} },
];

export const DEFAULT_SCENES: Scene[] = [
  { id: "sprechveranstaltung", name: "Sprechveranstaltung", actions: [
    { device: "mixer-1", fn: "ch1.fader", value: 0.7 },
    { device: "mixer-1", fn: "ch1.mute", value: 0 },
    { device: "dimmer-buehne", fn: "level", value: 0.8 },
    { device: "dimmer-publikum", fn: "level", value: 0.3 },
  ] },
];

function load<T>(file: string, fallback: T): T {
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    save(file, fallback);
    return fallback;
  }
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

function save(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, file); // atomic replace
}

export class Store {
  constructor(private dir: string) {}

  profiles(): DeviceProfile[] {
    return load(`${this.dir}/profiles.json`, DEFAULT_PROFILES);
  }
  saveProfiles(p: DeviceProfile[]): void {
    save(`${this.dir}/profiles.json`, p);
  }
  scenes(): Scene[] {
    return load(`${this.dir}/scenes.json`, DEFAULT_SCENES);
  }
  saveScenes(s: Scene[]): void {
    save(`${this.dir}/scenes.json`, s);
  }
}

/** Throws with a readable message if a profile does not fit its plugin. */
export function validateProfile(p: DeviceProfile, registry: PluginRegistry): void {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(p.id)) throw new Error(`Ungültige Geräte-ID: ${p.id}`);
  const plugin = registry.get(p.plugin);
  if (!plugin) throw new Error(`Unbekanntes Plugin: ${p.plugin}`);
  plugin.parseConfig(p.config);
}
