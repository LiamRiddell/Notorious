import { ArgumentError } from "@notorious/validation/errors";
import { join } from "@std/path";
import {
  boolean,
  check,
  fieldsOf,
  type Infer,
  number,
  optional,
  refine,
  text,
} from "@notorious/validation";
import { ID_PATTERN } from "./ids.ts";

/**
 * A vault record's fields. The state file is on disk where anything could have changed it, so
 * each is checked whenever a record is stored or read back; fields it does not name are left
 * unread.
 */
const VAULT_RECORD = fieldsOf({
  id: refine(text({ max: 26 }), (id) => ID_PATTERN.test(id), "must be a vault id"),
  path: refine(
    text({ max: 4_096, min: 1 }),
    (path) => !path.includes("\0"),
    "must not hold a null character",
  ),
  name: text({ max: 200 }),
  lastOpened: refine(
    text({ max: 100 }),
    (date) => !Number.isNaN(Date.parse(date)),
    "must be a date",
  ),
  // What this device last saw the vault's manifest say (ADR-0404 §1): its format, and whether it
  // was encrypted. A record kept before these has neither, and nothing is compared for it.
  format: optional(number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true })),
  encrypted: optional(boolean()),
});

/**
 * One vault this device knows about. Device state only: losing it never loses a vault.
 */
export type VaultRecord = Infer<typeof VAULT_RECORD>;

/**
 * The app's own state on this device (docs/architecture/vault-format.md): the vault
 * registry and settings. It lives in the OS app data folder, apart from every vault, so
 * deleting it loses only preferences.
 */
export interface AppState {
  listVaults(): Promise<VaultRecord[]>;
  getVault(id: string): Promise<VaultRecord | undefined>;
  putVault(record: VaultRecord): Promise<void>;
  forgetVault(id: string): Promise<void>;
  getSetting(key: string): Promise<unknown>;
  setSetting(key: string, value: string | number | boolean | null): Promise<void>;
  /**
   * Removes every setting whose key goes on from `prefix` with a dot: `lastLooked.va` takes
   * `lastLooked.va.b1`, and neither `lastLooked.va` itself nor `lastLooked.vab.b1`.
   */
  dropSettings(prefix: string): Promise<void>;
  close(): void;
}

/**
 * Why app state refused a value.
 */
export class AppStateError extends ArgumentError {
  constructor(message: string) {
    super({ code: "state.refused", message });
    this.name = "AppStateError";
  }
}

const SETTING_KEY = /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)*$/;

/**
 * Checks a vault record before it is stored, throwing an AppStateError that names the field at
 * fault.
 */
export function checkVaultRecord(record: VaultRecord): void {
  const read = check(VAULT_RECORD, record, "vault record");
  if (!read.ok) throw new AppStateError(`${read.problem.path}: ${read.problem.message}`);
}

/**
 * The fields of a record that are stored, and nothing else it carries.
 */
function storedRecord(record: VaultRecord): VaultRecord {
  const { id, path, name, lastOpened, format, encrypted } = record;
  return {
    id,
    path,
    name,
    lastOpened,
    ...(format === undefined ? {} : { format }),
    ...(encrypted === undefined ? {} : { encrypted }),
  };
}

/**
 * Reads a stored value back as a vault record, or undefined if it is not one.
 */
export function readVaultRecord(value: unknown): VaultRecord | undefined {
  const read = check(VAULT_RECORD, value);
  return read.ok ? read.value : undefined;
}

/**
 * Checks a setting key: dotted camel-case words, such as `appearance.theme`.
 */
export function checkSettingKey(key: string): void {
  if (!SETTING_KEY.test(key) || key.length > 100) {
    throw new AppStateError(`${JSON.stringify(key.slice(0, 100))} is not a setting key`);
  }
}

/**
 * App state kept in memory, for tests and for a session that must not touch the disk.
 */
export class MemoryAppState implements AppState {
  readonly #vaults = new Map<string, VaultRecord>();
  readonly #settings = new Map<string, string | number | boolean | null>();

  // Each method answers a promise, as the store on disk does, and a refusal rejects it rather
  // than throwing where the call is made.
  listVaults(): Promise<VaultRecord[]> {
    return Promise.try(() =>
      [...this.#vaults.values()].sort((left, right) =>
        right.lastOpened.localeCompare(left.lastOpened)
      )
    );
  }
  getVault(id: string): Promise<VaultRecord | undefined> {
    return Promise.try(() => this.#vaults.get(id));
  }
  putVault(record: VaultRecord): Promise<void> {
    return Promise.try(() => {
      checkVaultRecord(record);
      this.#vaults.set(record.id, storedRecord(record));
    });
  }
  forgetVault(id: string): Promise<void> {
    return Promise.try(() => {
      this.#vaults.delete(id);
    });
  }
  getSetting(key: string): Promise<unknown> {
    return Promise.try(() => {
      checkSettingKey(key);
      return this.#settings.get(key);
    });
  }
  setSetting(key: string, value: string | number | boolean | null): Promise<void> {
    return Promise.try(() => {
      checkSettingKey(key);
      this.#settings.set(key, value);
    });
  }
  dropSettings(prefix: string): Promise<void> {
    return Promise.try(() => {
      checkSettingKey(prefix);
      for (const key of [...this.#settings.keys()]) {
        if (key.startsWith(`${prefix}.`)) this.#settings.delete(key);
      }
    });
  }
  close(): void {}
}

/**
 * App state in Deno KV, in a `state.kv` file in the app data folder.
 */
export class KvAppState implements AppState {
  readonly #kv: Deno.Kv;
  #closed = false;

  private constructor(kv: Deno.Kv) {
    this.#kv = kv;
  }

  /**
   * Opens (or creates) `state.kv` inside `appDataFolder`.
   */
  static async open(appDataFolder: string): Promise<KvAppState> {
    await Deno.mkdir(appDataFolder, { recursive: true });
    return new KvAppState(await Deno.openKv(join(appDataFolder, "state.kv")));
  }

  async listVaults(): Promise<VaultRecord[]> {
    const records: VaultRecord[] = [];
    for await (const entry of this.#kv.list<unknown>({ prefix: ["vaults"] })) {
      const record = readVaultRecord(entry.value);
      if (record !== undefined) records.push(record);
    }
    return records.sort((left, right) => right.lastOpened.localeCompare(left.lastOpened));
  }
  async getVault(id: string): Promise<VaultRecord | undefined> {
    return readVaultRecord((await this.#kv.get<unknown>(["vaults", id])).value);
  }
  async putVault(record: VaultRecord): Promise<void> {
    checkVaultRecord(record);
    await this.#kv.set(["vaults", record.id], storedRecord(record));
  }
  async forgetVault(id: string): Promise<void> {
    await this.#kv.delete(["vaults", id]);
  }
  async getSetting(key: string): Promise<unknown> {
    checkSettingKey(key);
    return (await this.#kv.get(["settings", key])).value ?? undefined;
  }
  async setSetting(key: string, value: string | number | boolean | null): Promise<void> {
    checkSettingKey(key);
    await this.#kv.set(["settings", key], value);
  }
  async dropSettings(prefix: string): Promise<void> {
    checkSettingKey(prefix);
    // A slash is the character after a dot, so this range is every key that starts `prefix.`.
    const under = { start: ["settings", `${prefix}.`], end: ["settings", `${prefix}/`] };
    for await (const entry of this.#kv.list(under)) await this.#kv.delete(entry.key);
  }
  /**
   * Lets the state file go. Closing twice does nothing, so the core and whoever opened the
   * state can both close it.
   */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#kv.close();
  }
}

/**
 * The platforms the app data folder rule knows.
 */
export type Platform = "darwin" | "windows" | "linux";

/**
 * The OS app data folder for Notorious: `~/Library/Application Support/Notorious` on
 * macOS, `%APPDATA%\Notorious` on Windows, `$XDG_DATA_HOME/notorious` (or
 * `~/.local/share/notorious`) on Linux.
 */
export function appDataFolder(
  platform: Platform,
  env: (name: string) => string | undefined,
): string {
  const absolute = (value: string | undefined): string | undefined =>
    value !== undefined && value !== "" && (value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value))
      ? value
      : undefined;
  if (platform === "windows") {
    const appData = absolute(env("APPDATA"));
    if (appData === undefined) throw new AppStateError("APPDATA is not set to an absolute folder");
    return `${appData.replace(/[\\/]+$/, "")}\\Notorious`;
  }
  const home = absolute(env("HOME"));
  if (platform === "darwin") {
    if (home === undefined) throw new AppStateError("HOME is not set to an absolute folder");
    return `${home.replace(/\/+$/, "")}/Library/Application Support/Notorious`;
  }
  const xdg = absolute(env("XDG_DATA_HOME"));
  if (xdg !== undefined) return `${xdg.replace(/\/+$/, "")}/notorious`;
  if (home === undefined) throw new AppStateError("HOME is not set to an absolute folder");
  return `${home.replace(/\/+$/, "")}/.local/share/notorious`;
}
