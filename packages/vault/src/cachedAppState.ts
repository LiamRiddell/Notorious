/**
 * @module
 * App state that answers a setting from memory (#1469). The state file is one SQLite database
 * behind one connection, so a read waits for any write ahead of it, and a write waits for the
 * disk to confirm it. Most commits take a millisecond; now and then one takes about 100 ms, and
 * the reads behind it wait that long. The board switch asks for the board's saved camera before
 * it follows the board, so one switch in about thirty waited 100 ms or more for a camera that
 * had been saved a moment before (found with the switch probe, `deno task smoke:windows
 * --switch-only`).
 *
 * `CachedAppState` keeps the settings read or written in this session, so a setting that was
 * saved a moment ago is read back at once, without waiting for the disk. A write is made in the
 * memory first and then handed to the store, whose answer is still what the caller waits for,
 * so a write that fails still rejects, and the memory forgets it. The core holds the only handle
 * on the state file, so memory and file never disagree. Vault records are not cached: they are
 * read when a vault is opened or listed, not on the path of a board switch.
 *
 * ```mermaid
 * flowchart LR
 *   Read[getSetting] --> Memory{in memory?}
 *   Memory -->|yes| Answer[answered at once]
 *   Memory -->|no| Store[store reads] --> Remember[remembered] --> Answer
 *   Write[setSetting] --> Now[memory holds the value now] --> Disk[store writes] --> Done[resolved]
 *   Disk -->|fails| Forget[memory forgets it] --> Rejected[rejected]
 * ```
 */
import { type AppState, checkSettingKey, type VaultRecord } from "./appState.ts";

/**
 * The most settings kept in memory. The oldest goes first when a new one comes in past it.
 */
export const SETTINGS_KEPT = 4_096;

/**
 * The longest setting text kept in memory; a longer value is always read from the store.
 */
export const SETTING_TEXT_KEPT = 4_096;

/**
 * A setting in memory and the write that put it there, so a write that fails forgets only its
 * own value.
 */
interface KeptSetting {
  readonly value: unknown;
  readonly write: number;
}

/**
 * App state over another, answering settings from memory once they are known.
 */
export class CachedAppState implements AppState {
  readonly #store: AppState;
  readonly #limit: number;
  readonly #kept = new Map<string, KeptSetting>();
  #writes = 0;
  // Counts the times settings were dropped, so a read that began before one is not remembered.
  #drops = 0;

  /**
   * @param store The app state that keeps everything on disk.
   * @param limit The most settings held in memory; a test may lower it.
   */
  constructor(store: AppState, limit: number = SETTINGS_KEPT) {
    this.#store = store;
    this.#limit = Math.max(1, Math.floor(limit));
  }

  listVaults(): Promise<VaultRecord[]> {
    return this.#store.listVaults();
  }

  getVault(id: string): Promise<VaultRecord | undefined> {
    return this.#store.getVault(id);
  }

  putVault(record: VaultRecord): Promise<void> {
    return this.#store.putVault(record);
  }

  forgetVault(id: string): Promise<void> {
    return this.#store.forgetVault(id);
  }

  async getSetting(key: string): Promise<unknown> {
    checkSettingKey(key);
    const known = this.#kept.get(key);
    if (known !== undefined) return known.value;
    const drops = this.#drops;
    const value = await this.#store.getSetting(key);
    // A write that came in while the store read already holds a newer value; keep that one. A drop
    // may have removed what was read, so the next read asks the store again.
    if (!this.#kept.has(key) && drops === this.#drops) this.#keep(key, value, 0);
    return value;
  }

  async setSetting(key: string, value: string | number | boolean | null): Promise<void> {
    checkSettingKey(key);
    this.#writes += 1;
    const write = this.#writes;
    this.#keep(key, value, write);
    try {
      await this.#store.setSetting(key, value);
    } catch (error) {
      // The store refused or failed it: memory must not answer a value the file does not hold,
      // unless a later write has since replaced it.
      if (this.#kept.get(key)?.write === write) this.#kept.delete(key);
      throw error;
    }
  }

  async dropSettings(prefix: string): Promise<void> {
    checkSettingKey(prefix);
    this.#forgetUnder(prefix);
    try {
      await this.#store.dropSettings(prefix);
    } finally {
      // What was read or written meanwhile may be gone from the store or not: the store says.
      this.#forgetUnder(prefix);
    }
  }

  close(): void {
    this.#kept.clear();
    this.#store.close();
  }

  /**
   * Forgets every setting in memory under `prefix.`, and has reads on their way not remembered.
   */
  #forgetUnder(prefix: string): void {
    this.#drops += 1;
    for (const key of [...this.#kept.keys()]) {
      if (key.startsWith(`${prefix}.`)) this.#kept.delete(key);
    }
  }

  /**
   * Puts a setting in memory as the newest, and lets the oldest go past the limit. A value too
   * long to keep is not kept, and any older value of its key goes too.
   */
  #keep(key: string, value: unknown, write: number): void {
    this.#kept.delete(key);
    if (typeof value === "string" && value.length > SETTING_TEXT_KEPT) return;
    this.#kept.set(key, { value, write });
    while (this.#kept.size > this.#limit) {
      const oldest = this.#kept.keys().next();
      if (oldest.done === true) break;
      this.#kept.delete(oldest.value);
    }
  }
}
