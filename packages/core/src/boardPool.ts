/**
 * @module
 * The board workers (docs/architecture/core.md, "Inside the core", step 6): a pool of board
 * workers sized to the machine, each hosting the collaboration server for the boards placed on
 * it. A board always goes to the same worker, chosen by its id, so its changes stay in order on
 * one thread while different boards run in parallel. Each worker keeps the board worker's fence
 * (no file, network or native access).
 *
 * A worker that fails is restarted, and the core is told which boards it held: they open again
 * from the vault worker, which has every change the failed worker sent before it stopped. The
 * pool keeps one spare worker started and idle, so a failed worker is replaced by one already
 * running rather than one that must load its code, which takes half a second or more; a board
 * is back within a second of its worker failing (#1445, ADR-0032 addendum).
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core"] -->|"open, connect (by board id)"| POOL["Board pool"]
 *   POOL --> W1["Board worker 1<br/>boards hashed to 1"]
 *   POOL --> W2["Board worker 2<br/>boards hashed to 2"]
 *   W1 -.->|"fails"| POOL
 *   POOL -.->|"restarted; these boards were lost"| CORE
 * ```
 */
import { type LinkCounts, ProtocolError, type Transport, TransportLink } from "@notorious/protocol";
import { check, nullable, number } from "@notorious/validation";
import { ArgumentError, FormatError, InvalidOperationError } from "@notorious/validation/errors";
import { poolSize } from "@notorious/solve-engine";
import { BOARD_WORKER_RESTARTED } from "./appCoreTypes.ts";
import { logFailure } from "./failureLog.ts";
import { type PluginLeftEntry, readLeftReports } from "./pluginsLeft.ts";
import { type RunningThread, startThread, THREAD_SPECIFICATIONS } from "./threads.ts";
import { SUPERVISION, type Supervisor } from "./supervisor.ts";

/**
 * A board that is stopped after failing too often, or whose worker is stopped: refused by
 * name until the person reopens it.
 */
export class BoardUnavailable extends InvalidOperationError {
  readonly problem = "unavailable" as const;

  constructor(board: string) {
    super({
      code: "board.unavailable",
      message: `This board stopped responding. Reopen it to try again (${board.slice(0, 26)}).`,
      context: { board: board.slice(0, 26) },
    });
    this.name = "BoardUnavailable";
  }
}

/**
 * A request a board worker held when it failed and started again (#1436, #3898): the worker that
 * had it is gone, so the edit may or may not have been kept, and the board is read before it is
 * sent again. The core's page bridge answers it as `not_ready` with these words, the same as a
 * request on a board that was already open.
 */
export class BoardWorkerRestarted extends InvalidOperationError {
  constructor(board: string) {
    super({
      code: "board.worker-restarted",
      message: BOARD_WORKER_RESTARTED,
      context: { board: board.slice(0, 26) },
    });
    this.name = "BoardWorkerRestarted";
  }
}

/**
 * The most board workers the pool starts, however many cores the machine has.
 */
export const MAX_BOARD_WORKERS = 4;

/**
 * How long opening or closing a board on its worker may take.
 */
const BOARD_CALL_MS = 30_000;

/**
 * How long a worker being restarted has to send its boards' last changes.
 */
const CLOSE_BEFORE_RESTART_MS = 5_000;

/**
 * How many board workers to start on a machine with `cores` logical cores: the Solve pool's
 * rule (leave two for the page and the core), at least one and at most MAX_BOARD_WORKERS.
 */
export function boardPoolSize(cores: number): number {
  return poolSize(cores, MAX_BOARD_WORKERS);
}

/**
 * The worker a board is placed on: a stable hash of its id (FNV-1a), so the same board always
 * goes to the same worker of a pool of `size`.
 */
export function workerFor(board: string, size: number): number {
  if (!Number.isSafeInteger(size) || size < 1) {
    throw new ArgumentError({
      code: "worker.setup",
      message: "a pool has at least one worker",
      context: { size: Number.isFinite(size) ? size : -1 },
    });
  }
  let hash = 0x811c9dc5;
  for (let index = 0; index < board.length; index++) {
    hash ^= board.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % size;
}

/**
 * The most bytes of growth a worker is believed to report for one board: 2^32, the most a
 * WebAssembly memory of the build can hold.
 */
const MAX_GROWN_BYTES = 2 ** 32;

/**
 * What a board worker says its memory grew by while it opened a board: a whole number of bytes,
 * or null when it said nothing, said null or said what cannot be (negative, fractional, past the
 * most a memory holds). A hostile or older worker's answer therefore never counts for anything.
 */
export function readGrown(value: unknown): number | null {
  const read = check(nullable(number({ min: 0, max: MAX_GROWN_BYTES, whole: true })), value);
  return read.ok ? read.value : null;
}

/**
 * Starts one board worker inside its fence.
 */
export type BoardWorkerStarter = () => Promise<RunningThread>;

/**
 * How a pool runs beyond its size and starter.
 */
export interface BoardPoolOptions {
  /**
   * Whether the pool keeps a spare worker started and idle, to replace one that fails at once:
   * true unless told otherwise. A test that counts the workers started turns it off.
   */
  readonly spare?: boolean;
}

/**
 * Starts the board worker as the thread layout specifies it, from `module` when given: the app's
 * own board worker, composed with the plugin packages' commands (ADR-0364), in the same fence.
 */
export function startBoardWorker(module?: URL): Promise<RunningThread> {
  const specification = THREAD_SPECIFICATIONS.find((thread) => thread.role === "board");
  if (specification === undefined) {
    throw new ArgumentError({ code: "worker.setup", message: "no board thread is specified" });
  }
  const started = module === undefined ? specification : { ...specification, module };
  // The board worker reads and writes nothing, so the paths it is given are never used.
  return startThread(started, { vault: ".", searchIndex: "." });
}

/**
 * One worker of the pool and the boards open on it.
 */
interface Slot {
  thread: RunningThread;
  /**
   * The link every connection to this worker goes over (ADR-0032), and the thread it was made
   * for; a restarted worker gets a link of its own on its first connection.
   */
  link: { readonly thread: RunningThread; readonly link: TransportLink } | null;
  /**
   * The boards open on the worker, each with how far the worker's memory grew as it opened the
   * board (#1667), or null when it did not say.
   */
  readonly open: Map<string, number | null>;
  /**
   * Settles once a restart after a failure is done; null while the worker runs.
   */
  restarting: Promise<void> | null;
  /**
   * Tells the supervisor this worker failed; absent while none watches it.
   */
  report?: () => void;
  /**
   * Stopped for good after failing too often.
   */
  stopped: boolean;
}

/**
 * The pool of board workers.
 */
export class BoardPool {
  readonly #slots: Slot[];
  readonly #start: BoardWorkerStarter;
  readonly #lostListeners = new Set<(boards: readonly string[]) => void>();
  /**
   * Who hears a worker's boards the moment it is let go, before its replacement starts (#3900).
   */
  readonly #failingListeners = new Set<(boards: readonly string[]) => void>();
  /**
   * Who hears the plugins a board left as they were (#1572).
   */
  readonly #leftListeners = new Set<(left: readonly PluginLeftEntry[]) => void>();
  /**
   * When each board was lost to a failing worker, within the last failure window.
   */
  readonly #failures = new Map<string, number[]>();
  /**
   * Boards stopped after failing too often, until the person reopens them.
   */
  readonly #quarantined = new Set<string>();
  #now: () => number = () => performance.now();
  #closed = false;
  /**
   * The spare worker, started ahead and idle, so a worker that fails is replaced by one already
   * running (#1445); it settles to null when its start failed. Null while no spare is kept.
   */
  #spare: Promise<RunningThread | null> | null = null;
  readonly #keepSpare: boolean;
  /**
   * The plugins that are on, sent with every board opened and to every worker when they change,
   * so each board runs its plugins' own migrations (#1562); none until the core says.
   */
  #plugins: readonly string[] = [];
  /**
   * The plugins updated since this device's last session, whose steps wait for the next one.
   */
  #deferred: readonly string[] = [];
  /**
   * This device's replica id, sent with every board opened so the board's changes carry its tag
   * (ADR-0404 section 4); null until the core says, and then the boards' changes carry none.
   */
  #writer: string | null = null;

  private constructor(threads: RunningThread[], start: BoardWorkerStarter, keepSpare: boolean) {
    this.#start = start;
    this.#keepSpare = keepSpare;
    this.#slots = threads.map((thread) => ({
      thread,
      link: null,
      open: new Map<string, number | null>(),
      restarting: null,
      stopped: false,
    }));
    this.#slots.forEach((slot, index) => this.#watch(slot, index));
  }

  /**
   * Starts `size` board workers (by default, sized to this machine), then a spare in the
   * background unless `options` say not to.
   */
  static async start(
    size: number = boardPoolSize(navigator.hardwareConcurrency),
    start: BoardWorkerStarter = startBoardWorker,
    options: BoardPoolOptions = {},
  ): Promise<BoardPool> {
    const results = await Promise.allSettled(Array.from({ length: size }, () => start()));
    const threads = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : []
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed !== undefined && failed.status === "rejected") {
      threads.forEach((thread) => thread.channel.close());
      throw failed.reason;
    }
    const pool = new BoardPool(threads, start, options.spare !== false);
    pool.#prepareSpare();
    return pool;
  }

  /**
   * How many board workers the pool runs.
   */
  get size(): number {
    return this.#slots.length;
  }

  /**
   * The worker a board is placed on.
   */
  workerOf(board: string): number {
    return workerFor(board, this.#slots.length);
  }

  /**
   * Tells `listener` the boards a failed worker held, once it has been restarted, so they can
   * be opened again from the vault.
   */
  onLost(listener: (boards: readonly string[]) => void): () => void {
    this.#lostListeners.add(listener);
    return () => this.#lostListeners.delete(listener);
  }

  /**
   * Tells `listener` the boards a worker that failed held, the moment it is let go and before its
   * replacement starts, so the batches it had already sent can be dropped before any load of those
   * boards reads the vault (#3900). Answers how to stop.
   */
  onFailing(listener: (boards: readonly string[]) => void): () => void {
    this.#failingListeners.add(listener);
    return () => this.#failingListeners.delete(listener);
  }

  /**
   * Tells `listener` the plugins a board left as they were, each time a worker answers some
   * (#1572): on opening a board, and after the plugins change. Answers how to stop.
   */
  onPluginsLeft(listener: (left: readonly PluginLeftEntry[]) => void): () => void {
    this.#leftListeners.add(listener);
    return () => this.#leftListeners.delete(listener);
  }

  /**
   * Tells the listeners what a worker's answer names as left, read through its schema; one that
   * throws is logged and the rest still hear.
   */
  #tellLeft(reply: Readonly<Record<string, unknown>>): void {
    const left = readLeftReports(reply["left"]);
    if (left.length === 0) return;
    for (const listener of [...this.#leftListeners]) {
      try {
        listener(left);
      } catch (error) {
        logFailure(error, "core");
      }
    }
  }

  /**
   * Whether a board is open on its worker.
   */
  isOpen(board: string): boolean {
    return this.#slotOf(board).open.has(board);
  }

  /**
   * Opens a board from its state on its worker. `changes` receives each batch of its changes;
   * `summaries`, when given, receives the board's summary a moment after its changes settle, and
   * its relationship index to save; `relationships` is the index saved at its last close, if any
   * (#1270); `floors` are the plugin floors of the board's vault (ADR-0408 §1), which gate the
   * blocks of a plugin this build runs below one. How far the worker's WebAssembly memory grew
   * while it opened the board is kept for `grownOf` (#1667).
   */
  async open(
    board: string,
    state: Uint8Array,
    changes: MessagePort,
    summaries?: MessagePort,
    relationships: Uint8Array | null = null,
    floors: ReadonlyMap<string, number> = new Map(),
  ): Promise<void> {
    const slot = this.#slotOf(board);
    await slot.restarting;
    if (slot.stopped || this.#quarantined.has(board)) throw new BoardUnavailable(board);
    if (slot.open.has(board)) return;
    const opened = await this.#callBoard(
      board,
      slot,
      {
        type: "collaboration.open",
        board,
        state,
        relationships,
        plugins: this.#plugins,
        deferred: this.#deferred,
        ...(this.#writer === null ? {} : { writer: this.#writer }),
        ...(floors.size === 0 ? {} : { floors: new Map(floors) }),
      },
      summaries === undefined ? [changes] : [changes, summaries],
    );
    slot.open.set(board, readGrown(opened["grown"]));
    this.#tellLeft(opened);
  }

  /**
   * How many bytes the worker's WebAssembly memory grew as it opened `board`, as the worker
   * told (#1667); null when the board is not open or the worker did not say.
   */
  grownOf(board: string): number | null {
    return this.#slotOf(board).open.get(board) ?? null;
  }

  /**
   * Tells every worker the plugins that are on now: each board open on it runs the steps of every
   * plugin whose data is behind (#1562), and every board opened after reads the same set. A worker
   * that does not answer is the supervisor's to restart; it is logged, and the others still hear.
   */
  /**
   * Names this device's replica id as the writer of every board opened from now on.
   */
  useWriter(replica: string): void {
    this.#writer = replica;
  }

  async usePlugins(enabled: readonly string[], deferred: readonly string[] = []): Promise<void> {
    this.#plugins = Object.freeze([...enabled]);
    this.#deferred = Object.freeze([...deferred]);
    const plugins = this.#plugins;
    await Promise.all(this.#slots.map(async (slot) => {
      await slot.restarting;
      if (slot.stopped || this.#closed) return;
      const message = { type: "collaboration.plugins", plugins, deferred: this.#deferred };
      await slot.thread.channel.call(message, [], BOARD_CALL_MS).then(
        (reply) => this.#tellLeft(reply),
        (error: unknown) => logFailure(error, "core"),
      );
    }));
  }

  /**
   * Gives an open board a new vault worker's port, after the last one failed, with the board's
   * `state` as that worker loaded it; the board worker sends it every change past that state's
   * version (ADR-0317).
   */
  async reattach(board: string, changes: MessagePort, state: Uint8Array): Promise<void> {
    const slot = this.#slotOf(board);
    if (!slot.open.has(board)) return;
    await this.#callBoard(board, slot, { type: "collaboration.reattach", board, state }, [changes]);
  }

  /**
   * One request to the worker of `slot` about `board`. A worker that ends while it holds the
   * request, as a crash does, closes its channel and would refuse the request with a bare "the
   * channel was closed"; with the pool still open that is the worker starting again, and the
   * request is refused as `BoardWorkerRestarted` in words that say so (#3898).
   */
  async #callBoard(
    board: string,
    slot: Slot,
    message: Readonly<Record<string, unknown>> & { readonly type: string },
    transfer: readonly Transferable[],
  ): Promise<Readonly<Record<string, unknown>>> {
    try {
      return await slot.thread.channel.call(message, transfer, BOARD_CALL_MS);
    } catch (error) {
      if (!this.#closed && error instanceof ProtocolError && error.reason === "closed") {
        throw new BoardWorkerRestarted(board);
      }
      throw error;
    }
  }

  /**
   * Closes a board: its last changes go to the vault worker, followed by the end marker.
   */
  async closeBoard(board: string): Promise<void> {
    const slot = this.#slotOf(board);
    if (!slot.open.delete(board)) return;
    await slot.thread.channel.call({ type: "collaboration.close", board }, [], BOARD_CALL_MS);
  }

  /**
   * Every open board, on every worker.
   */
  get openBoards(): string[] {
    return this.#slots.flatMap((slot) => [...slot.open.keys()]);
  }

  /**
   * A new connection to the collaboration server hosting `board`: one writer's transport. Every
   * connection to one worker goes over one link (ADR-0032), so a batch the board actor sends to
   * every member of a board is cloned once and read once in the core, for all of them.
   */
  connect(board: string): Transport {
    return this.#linkOf(this.#slotOf(board)).connect();
  }

  /**
   * How many batches and frames the link to the worker hosting `board` has carried, for tests
   * and diagnostics; null before anything connected to it.
   */
  linkCounts(board: string): LinkCounts | null {
    const slot = this.#slotOf(board);
    return slot.link?.thread === slot.thread ? slot.link.link.counts : null;
  }

  /**
   * The link to a worker as it runs now, made on its first connection.
   */
  #linkOf(slot: Slot): TransportLink {
    const thread = slot.thread;
    if (slot.link?.thread === thread) return slot.link.link;
    const channel = new MessageChannel();
    thread.channel.post({ type: "collaboration.link" }, [channel.port2]);
    const link = new TransportLink(channel.port1);
    slot.link = { thread, link };
    return link;
  }

  /**
   * Stops the worker hosting `board` and starts it again, as a failure does; answers the boards
   * it held. The supervisor (#267) and the tests use it.
   */
  async restartWorkerOf(board: string): Promise<readonly string[]> {
    return await this.#restart(this.#slotOf(board));
  }

  /**
   * Whether a board is stopped, after failing too often or because its worker is.
   */
  isUnavailable(board: string): boolean {
    return this.#slotOf(board).stopped || this.#quarantined.has(board);
  }

  /**
   * Lets a stopped board be opened again (the window's Reopen), with its failures forgotten.
   * A board whose worker is stopped gets a fresh worker.
   */
  async reopen(board: string): Promise<void> {
    this.#quarantined.delete(board);
    this.#failures.delete(board);
    const slot = this.#slotOf(board);
    if (!slot.stopped) return;
    slot.thread = await this.#fresh();
    slot.stopped = false;
    this.#watch(slot, this.#slots.indexOf(slot));
  }

  /**
   * Hands every worker to a supervisor, which pings it, restarts it when it fails and stops it
   * when it keeps failing. A worker that did not answer the ping but was heard from while it
   * waited is working through one long task, such as a run of 10,000 calls, and is left to
   * finish it (#1436).
   */
  supervise(supervisor: Supervisor, now: () => number = () => performance.now()): void {
    this.#now = now;
    this.#slots.forEach((slot, index) => {
      slot.report = supervisor.watch({
        name: `board worker ${index + 1}`,
        vitals: () => slot.thread.channel.vitals(),
        ping: async (timeoutMs) => {
          const thread = slot.thread;
          const pong = await thread.channel.alive(timeoutMs).catch((error) => {
            // A ping to a worker replaced meanwhile says nothing about the one running now.
            if (slot.thread === thread && slot.restarting === null) throw error;
            return null;
          });
          if (pong !== null && pong.role !== "board") {
            throw new FormatError({
              code: "worker.answered",
              message: `a ${pong.role} worker answered`,
              part: "board-worker",
              context: { role: pong.role },
            });
          }
        },
        restart: async () => {
          await this.#restart(slot);
        },
        stop: () => this.#stop(slot),
      });
    });
  }

  /**
   * Stops the worker hosting `board` at once, sending nothing more, as a crash would, and
   * starts it again; answers the boards it held. The tests use it.
   */
  async crashWorkerOf(board: string): Promise<readonly string[]> {
    const slot = this.#slotOf(board);
    slot.thread.channel.close();
    return await this.#restart(slot);
  }

  /**
   * Ends the worker hosting `board` as its own failure would: it sends nothing more, and its
   * supervisor is told, which starts it again after its backoff, or stops it once it has failed
   * too often; a pool no supervisor watches starts it again at once. Answers without waiting for
   * the restart, as a failure does. A worker already stopped, or replaced and not yet running,
   * is left as it is. The benchmark that times a board's recovery (#1445) and its tests use it.
   */
  failWorkerOf(board: string): void {
    const slot = this.#slotOf(board);
    if (this.#closed || slot.stopped || slot.restarting !== null) return;
    if (slot.thread.channel.closed) return;
    slot.thread.channel.close();
    this.#failed(slot);
  }

  /**
   * Stops every worker and the spare, waiting for a spare still starting so nothing is left
   * running. Their last batches are already on their way to the vault worker.
   */
  async close(): Promise<void> {
    this.#closed = true;
    for (const slot of this.#slots) {
      slot.thread.channel.close();
      this.#letLinkGo(slot);
    }
    const spare = this.#spare;
    this.#spare = null;
    (await spare)?.channel.close();
  }

  /**
   * Whether a spare worker is started and idle, ready to replace one that fails.
   */
  async spareReady(): Promise<boolean> {
    const spare = await this.#spare;
    return spare !== null && !spare.channel.closed;
  }

  /**
   * Starts a spare worker in the background, unless one is kept already, the pool keeps none or
   * it is closed. A spare that fails to start, or fails while it waits, is let go and logged,
   * never started again on its own: the next worker taken starts afresh and brings a new spare,
   * so a start that keeps failing never loops.
   */
  #prepareSpare(): void {
    if (!this.#keepSpare || this.#closed || this.#spare !== null) return;
    const spare: Promise<RunningThread | null> = this.#start().then(
      (thread) => {
        thread.channel.onFailure(() => {
          if (this.#spare === spare) this.#spare = null;
        });
        return thread;
      },
      (error) => {
        logFailure(error);
        if (this.#spare === spare) this.#spare = null;
        return null;
      },
    );
    this.#spare = spare;
  }

  /**
   * A worker to put in a slot: the spare when one is running, or one started now; a new spare is
   * then started in the background.
   */
  async #fresh(): Promise<RunningThread> {
    const spare = this.#spare;
    this.#spare = null;
    const ready = spare === null ? null : await spare;
    const thread = ready !== null && !ready.channel.closed ? ready : await this.#start();
    // A pool closed while the worker started keeps nothing running.
    if (this.#closed) {
      thread.channel.close();
      throw new InvalidOperationError({
        code: "core.closing",
        message: "the board workers were stopped while one started",
      });
    }
    this.#prepareSpare();
    return thread;
  }

  /**
   * Lets a worker's link go once the worker is stopped: its connections are not ended here, so
   * each holder ends its own in its own words (#1436).
   */
  #letLinkGo(slot: Slot): void {
    slot.link?.link.detach();
    slot.link = null;
  }

  #slotOf(board: string): Slot {
    const slot = this.#slots[workerFor(board, this.#slots.length)];
    if (slot === undefined) {
      throw new ArgumentError({ code: "worker.setup", message: "the board pool has no workers" });
    }
    return slot;
  }

  /**
   * Restarts a worker when it fails.
   */
  #watch(slot: Slot, index: number): void {
    slot.thread.channel.onFailure(() => {
      if (this.#closed || this.#slots[index] !== slot) return;
      this.#failed(slot);
    });
  }

  /**
   * A worker that failed: a supervisor decides when, and whether, to restart it; without one,
   * it is restarted at once.
   */
  #failed(slot: Slot): void {
    if (slot.report !== undefined) slot.report();
    else void this.#restart(slot).catch((error) => logFailure(error));
  }

  /**
   * Starts a fresh worker in a slot and tells the listeners the boards the old one held.
   */
  async #restart(slot: Slot): Promise<readonly string[]> {
    if (slot.restarting !== null) await slot.restarting;
    const lost = [...slot.open.keys()];
    slot.open.clear();
    // A worker that has already ended sends nothing more of its own; what it posted may still be
    // on its way to the vault worker, which is told to drop it (#3900). A running worker is
    // closed below and its batches are all kept.
    if (slot.thread.channel.closed) this.#tellFailing(lost);
    // A worker still running closes its boards first, so changes waiting in a batch reach the
    // vault worker; a failed one has nothing more to send.
    if (!slot.thread.channel.closed) {
      await Promise.allSettled(
        lost.map((board) =>
          slot.thread.channel.call(
            { type: "collaboration.close", board },
            [],
            CLOSE_BEFORE_RESTART_MS,
          )
        ),
      );
    }
    slot.thread.channel.close();
    this.#letLinkGo(slot);
    let done = () => {};
    slot.restarting = new Promise<void>((resolve) => (done = resolve));
    try {
      slot.thread = await this.#fresh();
      this.#watch(slot, this.#slots.indexOf(slot));
    } finally {
      slot.restarting = null;
      done();
    }
    this.#countFailures(lost);
    for (const listener of this.#lostListeners) listener(lost);
    return lost;
  }

  /**
   * Counts a failure for each board a worker lost; a board lost three times in a minute is
   * stopped on its own, so every other board keeps running.
   */
  #countFailures(boards: readonly string[]): void {
    const now = this.#now();
    for (const board of boards) {
      const recent = [...(this.#failures.get(board) ?? []), now].filter((time) =>
        now - time < SUPERVISION.failureWindowMs
      );
      this.#failures.set(board, recent);
      if (recent.length >= SUPERVISION.maxFailures) this.#quarantined.add(board);
    }
  }

  /**
   * Stops a worker for good after it failed too often; its boards are lost until reopened.
   */
  #stop(slot: Slot): void {
    slot.stopped = true;
    const lost = [...slot.open.keys()];
    slot.open.clear();
    this.#tellFailing(lost);
    slot.thread.channel.close();
    this.#letLinkGo(slot);
    for (const listener of this.#lostListeners) listener(lost);
  }

  /**
   * Tells the failing listeners which boards a worker held; one that throws is logged.
   */
  #tellFailing(boards: readonly string[]): void {
    for (const listener of [...this.#failingListeners]) {
      try {
        listener(boards);
      } catch (error) {
        logFailure(error, "core");
      }
    }
  }
}
