/**
 * @module
 * How a plugin's code reaches a layer that never imports it (ADR-0364). Each layer that takes
 * something from plugins names its own kind of part (the command registry takes commands, the page
 * takes command handlers, board views, board menu rows and board parts) and keeps the parts handed
 * in through a `PluginParts` that follows the process's `PluginHost`: a part is listed in `shown`
 * while its plugin is on and leaves it as the plugin is turned off, at run time, with no restart.
 *
 * Parts are handed in once, at the one place a process is composed (`apps/desktop/plugins/`), never
 * found by name or path, so only the first-party plugins the app lists exist. A part whose plugin
 * id is no plugin's is refused and counted, and the same part handed in twice is kept once.
 *
 * ```mermaid
 * flowchart LR
 *   PLUGIN["A plugin package's parts"] -->|"join, at composition"| PARTS["PluginParts of one layer"]
 *   HOST["PluginHost"] -->|"enable, disable"| PARTS
 *   PARTS -->|"shown"| LAYER["The layer: registry, page, board"]
 * ```
 */
import type { PluginHost } from "./pluginHost.ts";
import { type PluginId, pluginOf } from "./pluginTable.ts";

/**
 * What every part a plugin hands in says: the plugin it belongs to.
 */
export interface PluginPart {
  readonly plugin: PluginId;
}

/**
 * The parts of one kind that plugins handed in, each shown while its plugin is on.
 */
export class PluginParts<Part extends PluginPart> {
  readonly #host: PluginHost;
  readonly #joined: Part[] = [];
  readonly #running = new Set<Part>();
  readonly #listeners = new Set<() => void>();
  #shown: readonly Part[] = Object.freeze([]);
  #refused = 0;
  #version = 0;

  constructor(host: PluginHost) {
    this.#host = host;
  }

  /**
   * Hands in `parts`. Each is shown at once when its plugin is on, and from then on follows the
   * host. A part already handed in is kept once; one whose plugin id is no plugin's is refused
   * and counted in `refused`. Answers how to withdraw the parts this call joined.
   */
  join(parts: readonly Part[]): () => void {
    const withdrawals: (() => void)[] = [];
    for (const part of parts) {
      if (this.#joined.includes(part)) continue;
      if (pluginOf(part.plugin) === undefined) {
        this.#refused += 1;
        continue;
      }
      this.#joined.push(part);
      const leave = this.#host.contribute(part.plugin, {
        enable: () => this.#change(part, true),
        disable: () => this.#change(part, false),
      });
      withdrawals.push(() => {
        leave();
        const at = this.#joined.indexOf(part);
        if (at !== -1) this.#joined.splice(at, 1);
      });
    }
    return () => withdrawals.forEach((withdraw) => withdraw());
  }

  /**
   * The parts whose plugin is on, in the order they were handed in. The same array until a part
   * comes or goes, so a view that compares it draws nothing new.
   */
  get shown(): readonly Part[] {
    return this.#shown;
  }

  /**
   * Every part handed in, whatever its plugin's state.
   */
  get all(): readonly Part[] {
    return [...this.#joined];
  }

  /**
   * The parts refused because their plugin id was no plugin's.
   */
  get refused(): number {
    return this.#refused;
  }

  /**
   * A number that grows each time a part comes or goes.
   */
  get version(): number {
    return this.#version;
  }

  /**
   * Calls `listener` each time a part comes or goes; answers how to stop.
   */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Shows or hides one part, then lists the shown ones again in the order they were handed in and
   * tells the listeners. A listener that throws does not stop the others; the first failure is
   * thrown once all have heard, and the host reports it as the plugin's.
   */
  #change(part: Part, on: boolean): void {
    if (on === this.#running.has(part)) return;
    if (on) this.#running.add(part);
    else this.#running.delete(part);
    this.#shown = Object.freeze(this.#joined.filter((one) => this.#running.has(one)));
    this.#version += 1;
    const failures: unknown[] = [];
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) throw failures[0];
  }
}
