import type { Plugin } from "./plugin.js";

/** Only bundled modules are registered: no marketplace, no hot reload, no third-party code. */
export class PluginRegistry {
  private plugins = new Map<string, Plugin<any>>();

  register<C>(plugin: Plugin<C>): void {
    if (this.plugins.has(plugin.id)) throw new Error(`Plugin ${plugin.id} already registered`);
    this.plugins.set(plugin.id, plugin);
  }

  get(id: string): Plugin<any> | undefined {
    return this.plugins.get(id);
  }

  list(): Plugin<any>[] {
    return [...this.plugins.values()];
  }
}
