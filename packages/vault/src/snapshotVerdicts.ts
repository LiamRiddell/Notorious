/**
 * @module
 * The verdicts on a board's snapshots from other devices (ADR-0444 addendum, #2254). A snapshot is
 * named by the hash of its bytes, so it never changes, and what it asks of the vault (the versions
 * of other documents its changes were made against, `dependencyGate.ts`) never changes either. A
 * verdict is that answer, kept so a cold open pays the read of a snapshot's whole history once, not
 * once per open: a snapshot is `clear` once every document its links name held the version named,
 * and a clear snapshot is imported without a look. A snapshot still waiting for a document has no
 * kept verdict (the next open reads it again); the needs of the few that wait are held in memory
 * only, so a stuck snapshot is not read again on every refresh.
 *
 * Verdicts are this device's own bookkeeping: a record in the app data folder beside the crash
 * journals (`snapshotVerdictFile.ts`), never in the vault, so it never syncs. A record that does
 * not read is taken for none, and each snapshot is looked at again, which costs time and never
 * safety; every name is read through the snapshot name's pattern, and the record is bounded.
 */
import type { VaultStorage } from "@notorious/storage";
import { FormatError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * The form of a snapshot's file name: the SHA-256 of its bytes, then `.snap`.
 */
export const VERDICT_NAME_PATTERN = /^[0-9a-f]{64}\.snap$/;

/**
 * The most clear verdicts kept. A vault has a handful of snapshots per board; the bound keeps a
 * hostile stream of snapshots from growing the record without end, and the oldest verdict goes
 * first (its snapshot is looked at again if it is still there, which costs time only).
 */
export const MAX_VERDICTS = 20_000;

/**
 * The most snapshots whose needs are held in memory while they wait.
 */
export const MAX_WAITING_SNAPSHOTS = 16;

/**
 * Where the clear verdicts are kept between runs: the app data folder in the app, memory only when
 * there is none. `read` answers what was written last, or an empty list when nothing was.
 */
export interface VerdictStore {
  read(): Promise<unknown>;
  write(names: readonly string[]): Promise<void>;
}

/**
 * What a snapshot waits for: for each document its links name, the versions (each a list of
 * frontiers) it needs, with those another needed version already includes left out.
 */
export type SnapshotNeeds = ReadonlyMap<string, readonly (readonly string[])[]>;

/**
 * The refusal for a record of verdicts that does not read.
 */
export function verdictRecordUnreadable(): FormatError {
  return new FormatError({
    code: "vault.record-refused",
    message: "the record of snapshot verdicts does not read, so each snapshot is checked again",
  });
}

/**
 * Reads a record's names: every one must be a snapshot's file name, and there may be no more than
 * the bound. Anything else is a damaged record.
 */
export function readVerdictNames(record: unknown): string[] {
  if (!Array.isArray(record) || record.length > MAX_VERDICTS) throw verdictRecordUnreadable();
  const names: string[] = [];
  for (const name of record) {
    if (typeof name !== "string" || !VERDICT_NAME_PATTERN.test(name)) {
      throw verdictRecordUnreadable();
    }
    names.push(name);
  }
  return names;
}

/**
 * The verdicts of one vault on this device.
 */
export class SnapshotVerdicts {
  readonly #store: VerdictStore | null;
  #clear: Set<string> | null = null;
  readonly #waiting = new Map<string, SnapshotNeeds>();
  /**
   * Changes to the record wait for each other, so two writes never interleave.
   */
  #writing: Promise<unknown> = Promise.resolve();

  constructor(store: VerdictStore | null = null) {
    this.#store = store;
  }

  /**
   * True when `name` was found clear: every document its links name held the version named.
   */
  async isClear(name: string): Promise<boolean> {
    return (await this.#loaded()).has(name);
  }

  /**
   * Records `name` as clear. A name that is not a snapshot's is passed over. A record that cannot
   * be written leaves the verdict in memory, to be looked at again after a restart.
   */
  clear(name: string): Promise<void> {
    if (!VERDICT_NAME_PATTERN.test(name)) return Promise.resolve();
    this.#waiting.delete(name);
    const run = this.#writing.then(async () => {
      const clear = await this.#loaded();
      if (clear.has(name)) return;
      clear.add(name);
      // The oldest verdicts go first; a Set keeps the order they were added in.
      while (clear.size > MAX_VERDICTS) {
        const oldest = clear.values().next().value;
        if (oldest === undefined) break;
        clear.delete(oldest);
      }
      await this.#store?.write([...clear]);
    });
    this.#writing = run.catch((error: unknown) => loggedFallback(error, undefined, "vault-worker"));
    return this.#writing.then(() => undefined);
  }

  /**
   * What `name` waited for when it was last looked at, or undefined.
   */
  waitingNeeds(name: string): SnapshotNeeds | undefined {
    return this.#waiting.get(name);
  }

  /**
   * Remembers what `name` waits for, so a refresh does not read it again. At most
   * `MAX_WAITING_SNAPSHOTS` are kept; the oldest goes first.
   */
  keepWaiting(name: string, needs: SnapshotNeeds): void {
    this.#waiting.delete(name);
    this.#waiting.set(name, needs);
    while (this.#waiting.size > MAX_WAITING_SNAPSHOTS) {
      const oldest = this.#waiting.keys().next().value;
      if (oldest === undefined) break;
      this.#waiting.delete(oldest);
    }
  }

  async #loaded(): Promise<Set<string>> {
    if (this.#clear !== null) return this.#clear;
    // A record that does not read is none: the snapshots are looked at again.
    const none: string[] = [];
    const names =
      await this.#store?.read().then(readVerdictNames).catch((error: unknown) =>
        loggedFallback(error, none, "vault-worker")
      ) ?? none;
    this.#clear ??= new Set(names);
    return this.#clear;
  }
}

const VERDICTS = new WeakMap<VaultStorage, SnapshotVerdicts>();

/**
 * Gives `storage` the verdicts `verdicts` keeps: the vault worker attaches the record in the app
 * data folder to the storage it opens a vault over.
 */
export function attachVerdicts(storage: VaultStorage, verdicts: SnapshotVerdicts): void {
  VERDICTS.set(storage, verdicts);
}

/**
 * The verdicts of the vault `storage` holds: the attached record, or memory only until one is
 * attached (a storage opened by a test or a benchmark).
 */
export function verdictsOf(storage: VaultStorage): SnapshotVerdicts {
  const known = VERDICTS.get(storage);
  if (known !== undefined) return known;
  const fresh = new SnapshotVerdicts();
  VERDICTS.set(storage, fresh);
  return fresh;
}
