/**
 * @module
 * Replay through the core (docs/architecture/core.md, History and replay; #339). The history
 * worker is started the first time a replay is asked for and stopped five minutes after its last
 * replay closes, so a board's history it read is taken up again rather than read afresh when
 * History opens again soon after (ADR-0143); closing a vault stops it at once. Each replay gets a copy of one board's history, read by the vault I/O worker whether
 * the board is loaded or not, so live editing never waits on a replay and a replay never
 * changes a board.
 *
 * A seek answers nothing: its frame goes to the `replay/<session>` topic, so every client
 * following the replay draws the same frame, and a seek a newer one replaced sends none. A
 * replay closes when it is asked to, after ten minutes without use, when its vault closes, or
 * when the history worker stops, and its topic is told which. A replay still opening when its
 * vault closes is refused as closed, and one the worker opened meanwhile is closed (#838).
 *
 * What others changed on a board since a point (ADR-0712) is asked of the same worker on a copy
 * read the same way, but opens no replay: it takes a replay's place only while it is answered.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core as Replay service
 *   participant Vault as Vault I/O worker
 *   participant History as History worker
 *   Page->>Core: replay.open (board)
 *   Core->>Vault: vault.board.history
 *   Vault-->>Core: the board's history bytes
 *   Core->>History: replay.open (a copy)
 *   History-->>Core: replay.opened
 *   Core-->>Page: the session
 *   Page->>Core: replay.seek
 *   Core->>History: replay.seek
 *   History-->>Core: replay.frame
 *   Core-->>Page: replay.frame on replay/session
 * ```
 */
import { InvalidOperationError, isExpected } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { logFailure } from "./failureLog.ts";
import { picturesLeftOutView } from "./picturesLeftOut.ts";
import type { SigningDevice } from "./vaultDeviceRows.ts";
import { VAULT_WORKER_GONE } from "./vaultRefusals.ts";
import {
  type ChangedQuestion,
  HISTORY_WORKER_URL,
  ReplayClient,
} from "@notorious/collaboration-server";
import {
  type AuthorFilter,
  type ChangedPage,
  type CommandCall,
  type CoreErrorCode,
  type Infer,
  MAX_REPLAY_SESSIONS,
  type Playhead,
  ProtocolError,
  type Reactor,
  type REPLAY_COMPARISON,
  type REPLAY_FRAME,
  type REPLAY_SESSION,
  type REPLAY_TIMELINE,
  type ReplayArchive,
  type ReplayCloseReason,
  type RestoreCountsView,
  type ThreadDiscardedView,
  type WorkerChannel,
  type WriterKind,
} from "@notorious/protocol";
import { startThread, type ThreadSpecification } from "./threads.ts";
import { type ResidencyClock, SYSTEM_CLOCK } from "./boardResidency.ts";

/**
 * How long the history worker stays running after its last replay closes: five minutes, so the
 * histories it read are still there when History is opened again (ADR-0143).
 */
export const HISTORY_LINGER_MS = 5 * 60_000;

/**
 * How long a replay stays open without being used: ten minutes.
 */
export const REPLAY_IDLE_MS = 10 * 60_000;

/**
 * A copy of a board's history for a replay: the board as Loro bytes, and for a thinned board
 * (ADR-0064) the archive of its history before the cut, empty otherwise.
 */
export interface BoardHistoryCopy {
  readonly state: Uint8Array;
  readonly archive: ReplayArchive;
}

/**
 * The history worker: it reads no folder and writes none, since the core hands it each
 * board's history as bytes.
 */
export const HISTORY_THREAD: ThreadSpecification = {
  role: "history",
  module: HISTORY_WORKER_URL,
  access: () => ({ read: [], write: [] }),
};

/**
 * A replay as the Core API names it: its id, its board and how many changes its history holds.
 */
export type ReplaySessionView = Infer<typeof REPLAY_SESSION>;

/**
 * A frame as the `replay/<session>` topic sends it.
 */
export type ReplayFrameView = Infer<typeof REPLAY_FRAME>;

/**
 * A page of a replay's timeline.
 */
export type ReplayTimelineView = Infer<typeof REPLAY_TIMELINE>;

/**
 * How a board differs between two points of a replay.
 */
export type ReplayComparisonView = Infer<typeof REPLAY_COMPARISON>;

/**
 * What the replay service tells the core: a frame for a replay's topic, or that a replay
 * closed.
 */
export type ReplayNotice =
  | { readonly type: "replay.frame"; readonly frame: ReplayFrameView }
  | {
    readonly type: "replay.closed";
    readonly session: string;
    readonly reason: ReplayCloseReason;
  };

/**
 * The blocks whose picture a plan leaves out because the vault doesn't have its file (#4352): how
 * many, and the ids of the first of them.
 */
export interface PicturesLeftOut {
  readonly count: number;
  readonly blocks: readonly string[];
}

/**
 * How to take a thread's work back off one board: the commands to run, in order, the commands
 * to run after them as a further change (the tags of the blocks it adds back, then their
 * locks), what they put back and keep, and the names of the tags and layers the blocks it adds
 * back come back without (#834), and how many reactions of other people they come back without
 * (#894).
 */
export interface ReplayDiscardPlan {
  readonly calls: readonly CommandCall[];
  readonly afterwards: readonly CommandCall[];
  readonly changes: number;
  readonly restored: number;
  readonly kept: number;
  readonly tagsLeftOut: readonly string[];
  readonly layersLeftOut: readonly string[];
  readonly reactionsLeftOut: number;
  readonly picturesLeftOut: PicturesLeftOut;
}

/**
 * How to put one board back as it was at a point of its history (#454, ADR-0244): the commands to
 * run, in order, the commands to run after them as a further change, the change it goes back
 * to, and what the commands add, change and remove.
 */
export interface ReplayRestorePlan {
  readonly calls: readonly CommandCall[];
  readonly afterwards: readonly CommandCall[];
  readonly point: number;
  readonly clamped: boolean;
  readonly time: number;
  readonly note: string;
  readonly blocks: RestoreCountsView;
  readonly connectors: RestoreCountsView;
  readonly kept: number;
  readonly tagsLeftOut: readonly string[];
  readonly layersLeftOut: readonly string[];
  readonly reactionsLeftOut: number;
  readonly picturesLeftOut: PicturesLeftOut;
}

/**
 * How to take one author's changes since a time back off one board (#456, ADR-0245): the commands
 * to run, in order, the commands to run after them as a further change, the last change made by
 * the time, how many changes were made after it and how many of those were the author's, how
 * many blocks and connectors the commands put back, how many stay as they are, and the note.
 */
export interface ReplayAuthorUndoPlan {
  readonly calls: readonly CommandCall[];
  readonly afterwards: readonly CommandCall[];
  readonly point: number;
  readonly clamped: boolean;
  readonly span: number;
  readonly changes: number;
  readonly blocks: number;
  readonly connectors: number;
  readonly restored: number;
  readonly kept: number;
  readonly note: string;
  readonly tagsLeftOut: readonly string[];
  readonly layersLeftOut: readonly string[];
  readonly reactionsLeftOut: number;
  readonly picturesLeftOut: PicturesLeftOut;
  /**
   * The groups of the author's changes the plan takes back whole: their content documents are
   * stepped back after the board's commands run (ADR-0404 section 5, #2730).
   */
  readonly groups: readonly string[];
}

/**
 * What a discard plan that `board` took did there, as the Core API answers it: the counts, and
 * the names of the tags and layers the blocks it added back come back without, each left out
 * when there is none (#834), as are the pictures left out (#4352). The names are copied, so the
 * answer holds none of the plan.
 */
export function discardedBoard(
  board: string,
  plan: ReplayDiscardPlan,
): Omit<ThreadDiscardedView["boards"][number], "refused"> {
  const { changes, restored, kept, tagsLeftOut, layersLeftOut, reactionsLeftOut } = plan;
  return {
    board,
    changes,
    restored,
    kept,
    ...(tagsLeftOut.length === 0 ? {} : { tagsLeftOut: [...tagsLeftOut] }),
    ...(layersLeftOut.length === 0 ? {} : { layersLeftOut: [...layersLeftOut] }),
    ...(reactionsLeftOut === 0 ? {} : { reactionsLeftOut }),
    ...picturesLeftOutView(plan.picturesLeftOut),
  };
}

/**
 * A replay the service will not serve: an InvalidOperationError (`core.replay-refused`) whose
 * `reason` is the code a Core API reply gives.
 */
export class ReplayRefusal extends InvalidOperationError {
  readonly reason: CoreErrorCode;

  constructor(reason: CoreErrorCode, message: string, cause?: unknown) {
    super({
      code: "core.replay-refused",
      message,
      context: { reason },
      ...(cause === undefined ? {} : { cause }),
    });
    this.name = "ReplayRefusal";
    this.reason = reason;
  }
}

/**
 * What the replay service needs: where its notices go, and for tests, how the worker starts,
 * how long a replay may sit unused, how long the worker outlives its last replay (0 stops it at
 * once) and the clock that times both (the real one by default, so a test moves a fake one on
 * by hand and machine load never closes a replay early).
 */
export interface ReplayServiceOptions {
  readonly notify: (notice: ReplayNotice) => void;
  readonly startWorker?: () => Promise<WorkerChannel>;
  readonly idleMs?: number;
  readonly lingerMs?: number;
  readonly newSession?: () => string;
  readonly clock?: Pick<ResidencyClock, "schedule">;
  /**
   * The devices the ledger of the vault `vault` admits, by the tag their peers carry, so a
   * timeline says which device signed each change ("from this device", ADR-0404 §4). None when
   * not given (the tests), and a vault that cannot say has none.
   */
  readonly devicesOf?: (vault: string) => Promise<ReadonlyMap<string, SigningDevice>>;
  /**
   * Which of these pictures the vault `vault` has no file for (#4352), asked only when a plan puts
   * a picture back. None when not given (the tests). A vault that cannot say fails the plan: an
   * unreadable vault is no reason to leave a picture out.
   */
  readonly missingPictures?: (
    vault: string,
    pictures: readonly string[],
  ) => Promise<readonly string[]>;
}

/**
 * One open replay.
 */
interface OpenReplay {
  readonly view: ReplaySessionView;
  readonly vault: string;
  /**
   * Stops the replay's idle wait.
   */
  stopIdle: () => void;
}

/**
 * A replay being opened: the vault it reads, and whether that vault closed while it waited
 * (#838), so it is refused rather than left open on a closed vault's history.
 */
interface PendingOpen {
  readonly vault: string;
  /**
   * Set by closeVault while the open waits for its history or the worker.
   */
  vaultClosed: boolean;
  /**
   * Settles with the open's refusal once its vault or the service closes, so the open stops
   * waiting for a history its closing vault may never answer.
   */
  readonly stopped: Promise<ReplayRefusal>;
  /**
   * Settles `stopped`; only the first call counts.
   */
  readonly stop: (refusal: ReplayRefusal) => void;
}

/**
 * A replay being opened from the vault `vault`, its vault still open.
 */
function pendingOpen(vault: string): PendingOpen {
  let stop: (refusal: ReplayRefusal) => void = () => {};
  const stopped = new Promise<ReplayRefusal>((resolve) => (stop = resolve));
  return { vault, vaultClosed: false, stopped, stop };
}

/**
 * The refusal for a replay asked for, or still opening, as the service closes.
 */
function closingRefusal(): ReplayRefusal {
  return new ReplayRefusal("closed", "the core is closing");
}

/**
 * The refusal for a replay whose vault closed while it was opening (#838).
 */
function vaultClosedRefusal(): ReplayRefusal {
  return new ReplayRefusal("closed", "the vault closed while the replay was opening");
}

/**
 * The running history worker: its channel, and the client that speaks to it.
 */
interface HistoryWorker {
  readonly channel: WorkerChannel;
  readonly client: ReplayClient;
}

/**
 * Starts the history worker, fenced as HISTORY_THREAD says.
 */
async function startHistoryWorker(): Promise<WorkerChannel> {
  return (await startThread(HISTORY_THREAD, { vault: ".", searchIndex: "." })).channel;
}

/**
 * The core's replays and the history worker that serves them.
 */
export class ReplayService {
  readonly #notify: (notice: ReplayNotice) => void;
  readonly #startWorker: () => Promise<WorkerChannel>;
  readonly #idleMs: number;
  readonly #lingerMs: number;
  /**
   * Stops the wait before the worker stops, once its last replay closed.
   */
  #stopLinger: () => void = () => {};
  readonly #clock: Pick<ResidencyClock, "schedule">;
  readonly #newSession: () => string;
  readonly #devicesOf: (vault: string) => Promise<ReadonlyMap<string, SigningDevice>>;
  readonly #missingPictures: NonNullable<ReplayServiceOptions["missingPictures"]>;
  readonly #replays = new Map<string, OpenReplay>();
  /**
   * The replays being opened now, counted against MAX_REPLAY_SESSIONS so a burst of opens
   * cannot pass it, and marked when their vault closes under them.
   */
  readonly #opening = new Set<PendingOpen>();
  #worker: HistoryWorker | null = null;
  #starting: Promise<HistoryWorker> | null = null;
  #closed = false;

  constructor(options: ReplayServiceOptions) {
    this.#notify = options.notify;
    this.#startWorker = options.startWorker ?? startHistoryWorker;
    this.#idleMs = options.idleMs ?? REPLAY_IDLE_MS;
    this.#lingerMs = options.lingerMs ?? HISTORY_LINGER_MS;
    this.#clock = options.clock ?? SYSTEM_CLOCK;
    this.#newSession = options.newSession ?? (() => crypto.randomUUID());
    this.#devicesOf = options.devicesOf ?? (() => Promise.resolve(new Map()));
    this.#missingPictures = options.missingPictures ?? (() => Promise.resolve([]));
  }

  /**
   * How many replays are open.
   */
  get size(): number {
    return this.#replays.size;
  }

  /**
   * Whether the history worker is running.
   */
  get running(): boolean {
    return this.#worker !== null || this.#starting !== null;
  }

  /**
   * Opens a replay of `board`, from the vault `vault`, on the history `read` answers. Refused
   * past MAX_REPLAY_SESSIONS open at once, and once the service is closed. One whose vault, or
   * the service, closes while it waits is refused as closed, and a replay the worker opened
   * meanwhile is closed as `vault_closed` (#838).
   */
  async open(
    board: string,
    vault: string,
    read: () => Promise<BoardHistoryCopy>,
  ): Promise<ReplaySessionView> {
    return await this.#whileOpening(vault, async (pending) => {
      const history = await this.#readHistory(pending, read);
      const worker = await this.#workerNow();
      const session = this.#newSession();
      const opened = await this.#guard(
        worker,
        () => worker.client.open(session, board, history.state, history.archive),
      );
      const view = { session: opened.session, board: opened.board, changes: opened.changes };
      const replay: OpenReplay = { view, vault, stopIdle: () => {} };
      this.#replays.set(session, replay);
      this.#touch(session, replay);
      // A replay opened while its vault or the service closed is let go at once.
      const refusal = this.#closedWhileOpening(pending);
      if (refusal !== null) {
        await this.close(session, "vault_closed");
        throw refusal;
      }
      return view;
    });
  }

  /**
   * What others changed on a board of the vault `vault` since a point (ADR-0712), read from the
   * history `read` answers: one page, or `unknown` or `older` for a point that history cannot
   * answer. It opens no replay, but takes one's place while it is answered, so it is refused past
   * MAX_REPLAY_SESSIONS and when its vault closes, as an open is.
   */
  async changedSince(
    vault: string,
    read: () => Promise<BoardHistoryCopy>,
    question: Omit<ChangedQuestion, "taken">,
  ): Promise<ChangedPage | "unknown" | "older"> {
    return await this.#whileOpening(vault, async (pending) => {
      const taken = Date.now();
      // The worker starts while the vault is read, since a list is asked for as a board opens.
      // Both are waited for, so a refused read never leaves a worker starting with nobody to
      // stop it.
      const [history, started] = await Promise.allSettled([
        this.#readHistory(pending, read),
        this.#workerNow(),
      ]);
      if (history.status === "rejected") throw history.reason;
      if (started.status === "rejected") throw started.reason;
      const worker = started.value;
      const answer = await this.#guard(
        worker,
        () => worker.client.changed(history.value.state, { ...question, taken }),
      );
      const refusal = this.#closedWhileOpening(pending);
      if (refusal !== null) throw refusal;
      return answer;
    });
  }

  /**
   * The replay `session`, for its topic's snapshot; null for one not open.
   */
  snapshot(session: string): ReplaySessionView | null {
    return this.#replays.get(session)?.view ?? null;
  }

  /**
   * Moves a replay's playhead. Its frame goes to the replay's topic; a seek a newer one
   * replaced sends none.
   */
  async seek(session: string, at: Playhead, full: boolean): Promise<void> {
    const worker = this.#use(session);
    const frame = await this.#guard(worker, () => worker.client.seek(session, at, full));
    if (frame === null || !this.#replays.has(session)) return;
    const { type: _type, id: _id, ...view } = frame;
    this.#notify({ type: "replay.frame", frame: view });
  }

  /**
   * A page of a replay's timeline, optionally only one writer's changes, one thread's, or both.
   */
  async timeline(
    session: string,
    from: number,
    limit: number,
    author: AuthorFilter | null,
    thread: string | null = null,
  ): Promise<ReplayTimelineView> {
    const worker = this.#use(session);
    const vault = this.#replays.get(session)?.vault;
    const page = await this.#guard(
      worker,
      () => worker.client.timeline(session, from, limit, author, thread),
    );
    // Each change says the device whose ledger record its peer is tagged with; a ledger that
    // cannot be read vouches for none, and the timeline is still shown. Only the ledger says which
    // device is this one, never the worker's reply.
    const none: ReadonlyMap<string, SigningDevice> = new Map();
    const devices = vault === undefined
      ? none
      : await this.#devicesOf(vault).catch((error) =>
        loggedFallback(error, none, "core", ...VAULT_WORKER_GONE)
      );
    const entries = page.entries.map(({ writer, thisDevice: _claimed, ...entry }) => {
      const signer = devices.get(writer ?? "");
      return signer === undefined
        ? { ...entry, device: null }
        : { ...entry, device: signer.name, thisDevice: signer.thisDevice };
    });
    return { session: page.session, total: page.total, entries };
  }

  /**
   * How a replay's board differs between two playheads.
   */
  async compare(session: string, from: Playhead, to: Playhead): Promise<ReplayComparisonView> {
    const worker = this.#use(session);
    const compared = await this.#guard(worker, () => worker.client.compare(session, from, to));
    const { type: _type, id: _id, ...view } = compared;
    return view;
  }

  /**
   * How to take thread `thread`'s work back off `board` (ADR-0055): a replay opened on the
   * board's history as `read` answers it, asked for the plan, and closed. It counts against
   * MAX_REPLAY_SESSIONS while it runs, like any replay. On a thinned board the plan reaches
   * back to the cut: the archive keeps who made each change but not what each one touched.
   */
  async discardPlan(
    board: string,
    vault: string,
    read: () => Promise<Uint8Array>,
    thread: string,
    self: Reactor | null = null,
  ): Promise<ReplayDiscardPlan> {
    // The replay is opened on the board's history as `read` gives it, planned on, and closed.
    const opened = await this.open(
      board,
      vault,
      async () => ({ state: await read(), archive: [] }),
    );
    try {
      const plan = await this.#withoutMissing(
        opened.session,
        vault,
        (client, gone) => client.discard(opened.session, thread, self, gone),
      );
      return {
        calls: plan.calls,
        afterwards: plan.afterwards,
        changes: plan.changes,
        restored: plan.restored,
        kept: plan.kept,
        tagsLeftOut: plan.tagsLeftOut,
        layersLeftOut: plan.layersLeftOut,
        reactionsLeftOut: plan.reactionsLeftOut,
        picturesLeftOut: plan.picturesLeftOut,
      };
    } finally {
      await this.close(opened.session);
    }
  }

  /**
   * How to put `board` back as it was at `at` (ADR-0244): a replay opened on the board's history
   * as `read` answers it, asked for the plan, and closed, as `discardPlan` does.
   */
  async restorePlan(
    board: string,
    vault: string,
    read: () => Promise<Uint8Array>,
    at: Playhead,
    self: Reactor | null = null,
  ): Promise<ReplayRestorePlan> {
    const opened = await this.open(
      board,
      vault,
      async () => ({ state: await read(), archive: [] }),
    );
    try {
      const { type: _type, id: _id, session: _session, pictures: _pictures, ...plan } = await this
        .#withoutMissing(
          opened.session,
          vault,
          (client, gone) => client.restore(opened.session, at, self, gone),
        );
      return plan;
    } finally {
      await this.close(opened.session);
    }
  }

  /**
   * How to take `author`'s changes on `board` since `since` back off it (ADR-0245): a replay
   * opened on the board's history as `read` answers it, asked for the plan, and closed.
   */
  async undoAuthorPlan(
    board: string,
    vault: string,
    read: () => Promise<Uint8Array>,
    author: { readonly kind: WriterKind; readonly name: string },
    since: number,
    self: Reactor | null = null,
    thread: string | null = null,
  ): Promise<ReplayAuthorUndoPlan> {
    const opened = await this.open(
      board,
      vault,
      async () => ({ state: await read(), archive: [] }),
    );
    try {
      const { type: _type, id: _id, session: _session, pictures: _pictures, ...plan } = await this
        .#withoutMissing(
          opened.session,
          vault,
          (client, gone) => client.undoAuthor(opened.session, author, since, self, thread, gone),
        );
      return plan;
    } finally {
      await this.close(opened.session);
    }
  }

  /**
   * The plan `plan` makes on the replay `session`, leaving out the pictures the vault `vault` has
   * no file for (#4352). The history worker can't see the vault's files, so it plans as if each
   * were there and says which pictures it puts back; only when some are gone is it asked again.
   */
  async #withoutMissing<Plan extends { readonly pictures: readonly string[] }>(
    session: string,
    vault: string,
    plan: (client: ReplayClient, gone: readonly string[]) => Promise<Plan>,
  ): Promise<Plan> {
    const ask = (gone: readonly string[]): Promise<Plan> => {
      const worker = this.#use(session);
      return this.#guard(worker, () => plan(worker.client, gone));
    };
    const whole = await ask([]);
    if (whole.pictures.length === 0) return whole;
    const gone = await this.#missingPictures(vault, whole.pictures);
    return gone.length === 0 ? whole : await ask(gone);
  }

  /**
   * Closes a replay and frees its history. Closing one that is not open does nothing.
   */
  async close(session: string, reason: ReplayCloseReason = "asked"): Promise<void> {
    const replay = this.#replays.get(session);
    if (replay === undefined) return;
    replay.stopIdle();
    this.#replays.delete(session);
    this.#notify({ type: "replay.closed", session, reason });
    // The worker may already have stopped; the replay is gone either way.
    await this.#worker?.client.close(session)
      .catch((error) => loggedFallback(error, undefined, "core", ProtocolError));
    this.#settle();
  }

  /**
   * Closes every replay of the vault `vault`, as it closes.
   */
  async closeVault(vault: string): Promise<void> {
    // Opens still waiting on this vault are marked first, before anything waits, so none of them
    // can finish as opened (#838).
    for (const pending of this.#opening) {
      if (pending.vault !== vault) continue;
      pending.vaultClosed = true;
      pending.stop(vaultClosedRefusal());
    }
    const sessions = [...this.#replays].filter(([, replay]) => replay.vault === vault);
    for (const [session] of sessions) await this.close(session, "vault_closed");
    // The histories a closed vault's replays read go with it, unless another replay still runs.
    if (this.#replays.size === 0 && this.#opening.size === 0) this.#stopWorker();
  }

  /**
   * Closes every replay and stops the history worker; nothing opens after.
   */
  async closeAll(): Promise<void> {
    this.#closed = true;
    for (const pending of this.#opening) pending.stop(closingRefusal());
    for (const session of [...this.#replays.keys()]) await this.close(session, "vault_closed");
    this.#stopWorker();
  }

  /**
   * The worker serving an open replay, the replay's idle timer started again; refused for one
   * not open.
   */
  #use(session: string): HistoryWorker {
    const replay = this.#replays.get(session);
    const worker = this.#worker;
    if (replay === undefined || worker === null) {
      throw new ReplayRefusal("refused", "that replay is not open");
    }
    this.#touch(session, replay);
    return worker;
  }

  /**
   * Starts a replay's idle timer again.
   */
  #touch(session: string, replay: OpenReplay): void {
    replay.stopIdle();
    replay.stopIdle = this.#clock.schedule(() => void this.close(session, "idle"), this.#idleMs);
  }

  /**
   * Runs `work` in a replay's place, for the vault `vault`: refused once the service is closed
   * or past MAX_REPLAY_SESSIONS, and refused as closed when the vault or the service closes
   * under it.
   */
  async #whileOpening<Value>(
    vault: string,
    work: (pending: PendingOpen) => Promise<Value>,
  ): Promise<Value> {
    if (this.#closed) throw closingRefusal();
    if (this.#replays.size + this.#opening.size >= MAX_REPLAY_SESSIONS) {
      throw new ReplayRefusal(
        "refused",
        `at most ${MAX_REPLAY_SESSIONS} replays are open at once; close one first`,
      );
    }
    const pending = pendingOpen(vault);
    this.#opening.add(pending);
    this.#stopLinger();
    try {
      return await work(pending);
    } catch (error) {
      // A request cut short by the service closing, which stops the worker, says so.
      throw this.#closedWhileOpening(pending) ?? error;
    } finally {
      this.#opening.delete(pending);
      // The history a closed vault's late replay left with the worker goes with that vault.
      this.#settle(pending.vaultClosed);
    }
  }

  /**
   * The board's history for the open `pending`, as `read` answers it. Refused as closed, before
   * the worker is started or handed anything, as soon as the vault or the service closes while
   * it is read, without waiting for the read to end; a read that failed because its vault closed
   * under it is refused the same way.
   */
  async #readHistory(
    pending: PendingOpen,
    read: () => Promise<BoardHistoryCopy>,
  ): Promise<BoardHistoryCopy> {
    const reading = read();
    // While the open waits, the race below hears the read's failure. A read the open stopped
    // waiting for may still fail later with nobody left to tell, and that failure is logged
    // unless it is the vault's worker stopping under it.
    let waiting = true;
    reading.catch((error) => {
      if (!waiting && !isExpected(error, VAULT_WORKER_GONE)) logFailure(error);
    });
    let history: BoardHistoryCopy | ReplayRefusal;
    try {
      history = await Promise.race([reading, pending.stopped]);
    } catch (error) {
      throw this.#closedWhileOpening(pending) ?? error;
    } finally {
      waiting = false;
    }
    if (history instanceof ReplayRefusal) throw history;
    // A history answered in the same turn as the close is refused all the same.
    const refusal = this.#closedWhileOpening(pending);
    if (refusal !== null) throw refusal;
    return history;
  }

  /**
   * The refusal for the open `pending` when the service or its vault closed since it started,
   * or null while both are open.
   */
  #closedWhileOpening(pending: PendingOpen): ReplayRefusal | null {
    if (this.#closed) return closingRefusal();
    if (pending.vaultClosed) return vaultClosedRefusal();
    return null;
  }

  /**
   * The running history worker, started the first time one is needed. Openings at once share
   * one start.
   */
  async #workerNow(): Promise<HistoryWorker> {
    if (this.#worker !== null) return this.#worker;
    if (this.#starting === null) {
      // A start that fails is forgotten, so the next replay tries again; whoever waits for it
      // below hears why.
      const starting = this.#startWorker().then((channel) => {
        // A worker that finished starting after the service closed is stopped at once.
        if (this.#closed) {
          channel.close();
          throw closingRefusal();
        }
        const worker = { channel, client: new ReplayClient(channel) };
        if (this.#starting === starting) this.#worker = worker;
        return worker;
      }).finally(() => (this.#starting = null));
      this.#starting = starting;
    }
    return await this.#starting;
  }

  /**
   * Runs one request to `worker`. A worker that stopped by itself takes every replay with it:
   * each is closed, its topic told why, and the request is refused as unavailable. One the
   * service stopped, as its last replay closed, refuses the request as a closed replay.
   */
  async #guard<Value>(worker: HistoryWorker, request: () => Promise<Value>): Promise<Value> {
    try {
      return await request();
    } catch (error) {
      if (error instanceof ProtocolError && error.reason === "closed") {
        if (this.#worker !== worker) {
          throw new ReplayRefusal("refused", "that replay closed", error);
        }
        await this.#lost();
        throw new ReplayRefusal(
          "unavailable",
          "the history worker stopped; open the replay again",
          error,
        );
      }
      if (error instanceof ProtocolError) {
        const code = error.reason === "timeout" ? "timeout" : "refused";
        throw new ReplayRefusal(code, error.message, error);
      }
      throw error;
    }
  }

  /**
   * Forgets a history worker that stopped, and every replay it held.
   */
  async #lost(): Promise<void> {
    this.#stopWorker();
    for (const session of [...this.#replays.keys()]) await this.close(session, "worker_stopped");
  }

  /**
   * Once no replay is open or opening, stops the history worker after HISTORY_LINGER_MS, unless
   * a replay opens meanwhile. `stopNow` stops it at once instead, as closing a vault does.
   */
  #settle(stopNow = false): void {
    if (this.#replays.size > 0 || this.#opening.size > 0) return;
    // A closed service, a closed vault's last open, or a service told not to wait stops at once.
    if (this.#closed || stopNow || this.#lingerMs <= 0) {
      this.#stopWorker();
      return;
    }
    this.#stopLinger();
    this.#stopLinger = this.#clock.schedule(() => {
      if (this.#replays.size === 0 && this.#opening.size === 0) this.#stopWorker();
    }, this.#lingerMs);
  }

  /**
   * Stops the history worker, when one runs.
   */
  #stopWorker(): void {
    this.#stopLinger();
    this.#stopLinger = () => {};
    this.#worker?.channel.close();
    this.#worker = null;
  }
}
