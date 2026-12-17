/** Contract between the core and device plugins (ADR-002). The core only knows this file. */

export type ConnectionStatus = "online" | "offline";
export type Domain = "light" | "audio";

export interface FunctionDef {
  /** Stable function id within the device, e.g. "level" or "ch1.fader". */
  id: string;
  label: string;
  /** level: 0..1, toggle: 0 or 1. */
  kind: "level" | "toggle";
  /** Display group, e.g. channel name. */
  group?: string;
  /** True if the device reports its real state back. DMX is send-only: false. */
  feedback: boolean;
}

export type PluginEvent =
  | { type: "value"; fn: string; value: number } // device feedback
  | { type: "status"; status: ConnectionStatus };

/** A configured device instance (profile), stored by the server. */
export interface DeviceProfile {
  id: string;
  name: string;
  plugin: string;
  enabled: boolean;
  config: unknown;
}

export class DeviceOfflineError extends Error {
  constructor() {
    super("Gerät nicht erreichbar");
  }
}

export interface PluginInstance {
  functions: FunctionDef[];
  start(): void | Promise<void>;
  stop(): void | Promise<void>;
  /** Sends a command. Throws DeviceOfflineError if the device cannot be reached. */
  execute(fn: string, value: number): Promise<void>;
}

export interface Plugin<C = unknown> {
  id: string;
  label: string;
  domain: Domain;
  /** Validates and normalises the stored config; throws on invalid input. */
  parseConfig(raw: unknown): C;
  create(profile: DeviceProfile, config: C, emit: (e: PluginEvent) => void): PluginInstance;
}
