/**
 * @module
 * Where the chrome keeps what belongs to the person on this device and to no board (ADR-0289):
 * the rail's layout and flyout choices (#207, #145), the shortcuts run by key (#185), how comments
 * are seen (#209) and the comments begun and not sent (#208). The page cannot keep these in its
 * own storage: the desktop app serves it from a port picked at each start, a page's storage
 * belongs to its origin, and so storage the page keeps is empty at every real start. The core
 * keeps them in the app data folder (`app.device.keep`), the page reads them all before it draws
 * (`app.device.read`) and then reads and writes them here, in memory, at once. Nothing kept leaves
 * the device and no agent reads it; whoever reads a value back checks it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Main as main.tsx
 *   participant Device as KeptDevice
 *   participant Core
 *   Main->>Device: load(bridge)
 *   Device->>Core: app.device.read
 *   Core-->>Device: checked values
 *   Device->>Device: an old localStorage value fills a gap, once
 *   Main->>Main: draw
 *   Note over Device,Core: a change: setItem now, app.device.keep soon, latest value per name
 * ```
 */
import {
  DEVICE_KEYS,
  DEVICE_STATE_KEPT,
  DEVICE_STATE_READ,
  MAX_DEVICE_TEXT,
} from "@notorious/protocol";
import { FormatError, ignoreExpected, isExpected } from "@notorious/validation/errors";
import { type Bridge, BridgeError } from "./bridge.ts";
import { legacyKey, legacyPageStorage, type LegacyStorage } from "./legacyPageStorage.ts";

/**
 * What the chrome keeps things in: this device's kept state, or a stand-in in tests.
 */
export interface DeviceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  /**
   * Reads the drafts kept for a board from the core, so `getItem` answers them; absent where
   * everything is already in hand (a test).
   */
  loadBoard?(board: string): Promise<void>;
}

/**
 * The part of the bridge the device state uses.
 */
export type DeviceBridge = Pick<Bridge, "command">;

/**
 * The prefix of a board's drafts name.
 */
export const DRAFTS_PREFIX = "comments.drafts.";

/**
 * A name split into what the core takes: the name, and the board for a per-board name.
 */
export function splitName(name: string): { readonly key: string; readonly board?: string } {
  return name.startsWith(DRAFTS_PREFIX)
    ? { key: "comments.drafts", board: name.slice(DRAFTS_PREFIX.length) }
    : { key: name };
}

/**
 * The device state as the page holds it: read once from the core, written through to it.
 */
export class KeptDevice implements DeviceStorage {
  readonly #bridge: DeviceBridge;
  readonly #values = new Map<string, string>();
  readonly #waiting = new Map<string, string>();
  readonly #legacy: LegacyStorage | null;
  #sending: Promise<void> | null = null;

  constructor(bridge: DeviceBridge, legacy: LegacyStorage | null = legacyPageStorage()) {
    this.#bridge = bridge;
    this.#legacy = legacy;
  }

  /**
   * Reads every kept value from the core. A core that cannot answer leaves the device with
   * nothing kept, so the chrome starts at its defaults; changes are still sent. A name the core
   * has no value for takes an old page-storage value of this origin, once.
   */
  async load(): Promise<void> {
    try {
      const answer = await this.#bridge.command("app.device.read", {}, DEVICE_STATE_READ);
      for (const [name, value] of Object.entries(answer.values)) this.#values.set(name, value);
    } catch (error) {
      // The core is out of reach: defaults, and the next change is sent when it is back.
      ignoreExpected(error, BridgeError, FormatError);
    }
    for (const name of DEVICE_KEYS) this.#adoptOld(name);
  }

  /**
   * Reads one board's kept drafts from the core (and an old page-storage copy, once), so
   * `getItem(DRAFTS_PREFIX + board)` answers them.
   */
  async loadBoard(board: string): Promise<void> {
    const name = DRAFTS_PREFIX + board;
    try {
      const answer = await this.#bridge.command("app.device.read", { board }, DEVICE_STATE_READ);
      const kept = answer.values["comments.drafts"];
      if (kept !== undefined && !this.#waiting.has(name)) this.#values.set(name, kept);
    } catch (error) {
      // As load: nothing kept.
      ignoreExpected(error, BridgeError, FormatError);
    }
    this.#adoptOld(name);
  }

  getItem(key: string): string | null {
    return this.#values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (value.length > MAX_DEVICE_TEXT) return;
    this.#values.set(key, value);
    this.#waiting.set(key, value);
    this.#sending ??= Promise.resolve().then(() => this.#drain());
  }

  /**
   * Settles when every change made so far has been sent (or refused), for the page to wait on
   * before it goes.
   */
  async settled(): Promise<void> {
    while (this.#sending !== null) await this.#sending;
  }

  /**
   * An old page-storage value for `name`, which the core has none for: kept now, and taken out of
   * the old storage whether or not it was kept.
   */
  #adoptOld(name: string): void {
    const old = this.#legacy;
    if (old === null) return;
    try {
      const found = old.getItem(legacyKey(name));
      if (found === null) return;
      old.removeItem(legacyKey(name));
      if (!this.#values.has(name)) this.setItem(name, found);
    } catch (error) {
      // Storage that refuses (blocked or full) throws a DOMException: nothing to bring across.
      ignoreExpected(error, DOMException);
    }
  }

  /**
   * Sends what is waiting, one name at a time, the latest value of each, until nothing is.
   */
  async #drain(): Promise<void> {
    try {
      for (;;) {
        const next = this.#waiting.entries().next();
        if (next.done === true) return;
        const [name, value] = next.value;
        this.#waiting.delete(name);
        const { key, board } = splitName(name);
        try {
          await this.#bridge.command(
            "app.device.keep",
            board === undefined ? { key, value } : { key, board, value },
            DEVICE_STATE_KEPT,
          );
        } catch (error) {
          if (!isExpected(error, [BridgeError, FormatError])) throw error;
          // A core out of reach (restarting, or the page leaving) leaves the value held for this
          // session only. A refusal, or an answer that does not read, is a name or a value the
          // core does not take: it goes to the page's watchdog, never ignored (#2664).
          if (!(error instanceof BridgeError) || error.reached) reportError(error);
        }
      }
    } finally {
      this.#sending = null;
    }
  }
}

let installed: DeviceStorage | null = null;

/**
 * Makes `device` the page's device state, which the chrome reads and writes from now on.
 */
export function installDevice(device: DeviceStorage | null): void {
  installed = device;
}

/**
 * The page's device state, or null where there is none (a test, Storybook, a page whose core did
 * not answer): the chrome then starts at its defaults and keeps nothing.
 */
export function deviceStorage(): DeviceStorage | null {
  return installed;
}
