/**
 * @module
 * A vault worker started ahead of the vault it opens (ADR-0434 §19). Loading the worker's code is most
 * of a vault's first start, and it needs only the folders the worker is fenced to, so the core
 * begins it the moment it knows the vault's folder and journal, and reads the key store and the
 * vault file while the worker loads. The worker is claimed once by `VaultThread.start`, or let go
 * with `discard` when the start is refused before it reaches the worker.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Spawn as VaultSpawn
 *   participant Worker as Vault worker
 *   participant Keys as Key store
 *   Core->>Spawn: begin(folder, journal)
 *   Spawn->>Worker: new Worker, fenced to folder and journal
 *   Core->>Keys: this device's key, the vault's key
 *   Worker-->>Spawn: first answer (code loaded)
 *   Core->>Spawn: thread()
 *   Spawn-->>Core: the running worker
 *   Core->>Worker: vault.start
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import { type RunningThread, startThread, THREAD_SPECIFICATIONS } from "./threads.ts";

/**
 * How a spawn settled: the running worker, or why it did not start.
 */
type Settled =
  | { readonly thread: RunningThread; readonly error?: undefined }
  | { readonly thread?: undefined; readonly error: unknown };

/**
 * A vault worker loading for one folder and journal, before the vault in it is started.
 */
export class VaultSpawn {
  /**
   * The vault folder the worker is fenced to.
   */
  readonly folder: string;
  /**
   * The crash journal folder the worker is also fenced to, or null for none.
   */
  readonly journal: string | null;
  /**
   * The spawn as it settled; it never rejects, so a spawn no one claims leaves no stray failure.
   */
  readonly #settled: Promise<Settled>;
  /**
   * True once the worker was claimed or let go: a worker serves one start.
   */
  #used = false;

  private constructor(folder: string, journal: string | null, settled: Promise<Settled>) {
    this.folder = folder;
    this.journal = journal;
    this.#settled = settled;
  }

  /**
   * Begins loading a vault worker fenced to `folder`, and to `journal` when one is given. The
   * search index path only completes the paths: the vault worker never reads it. `start` starts
   * the thread; the tests give one that fails.
   */
  static begin(
    folder: string,
    journal: string | null,
    start: typeof startThread = startThread,
  ): VaultSpawn {
    const specification = THREAD_SPECIFICATIONS.find((thread) => thread.role === "vault-io");
    const settled: Promise<Settled> = specification === undefined
      ? Promise.resolve({
        error: new ArgumentError({
          code: "worker.setup",
          message: "no vault thread is specified",
        }),
      })
      : start(specification, {
        vault: folder,
        searchIndex: folder,
        ...(journal === null ? {} : { journal }),
      }).then(
        (thread): Settled => ({ thread }),
        (error: unknown): Settled => ({ error }),
      );
    return new VaultSpawn(folder, journal, settled);
  }

  /**
   * The running worker, once it has answered its first ping; a worker that failed to start
   * throws why. It is handed out once.
   */
  async thread(): Promise<RunningThread> {
    if (this.#used) {
      throw new ArgumentError({
        code: "worker.setup",
        message: "a vault worker serves one start",
      });
    }
    this.#used = true;
    const settled = await this.#settled;
    if (settled.thread === undefined) throw settled.error;
    return settled.thread;
  }

  /**
   * Lets the worker go unclaimed: it is stopped once it has started, and a worker that failed to
   * start is logged, since no start will report it.
   */
  discard(): Promise<void> {
    if (this.#used) return Promise.resolve();
    this.#used = true;
    return this.#settled.then((settled) => {
      if (settled.thread !== undefined) settled.thread.channel.close();
      else logFailure(settled.error, "core");
    });
  }

  /**
   * Runs `prepare` while the worker loads, and lets the worker go when `prepare` throws, so a
   * start refused before it reaches the worker leaves no worker running.
   */
  async during<Result>(prepare: () => Promise<Result>): Promise<Result> {
    try {
      return await prepare();
    } catch (error) {
      await this.discard();
      throw error;
    }
  }
}
