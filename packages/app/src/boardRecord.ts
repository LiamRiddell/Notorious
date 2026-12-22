/**
 * @module
 * The board's record as the side panel reads it (#453, ADR-0191), through the Core API only:
 * `ActivityFeed` keeps the vault's activity for one board (`activity.list`, refreshed when the
 * `activity` topic reports a change, and read further back a page at a time as the reader
 * scrolls up, up to ACTIVITY_HELD entries, #1446) and decides a thread's work
 * (`vault.thread.accept`, `vault.thread.discard`); `HistoryReader` opens a replay of the board (`replay.open`), reads its
 * timeline (`replay.timeline`) and asks for the board at a point (`replay.seek`, the frame
 * arriving on the `replay/<session>` topic). Neither imports React; the panel subscribes to their
 * state. Both are stopped when the panel closes or the board unloads, and an answer that arrives
 * after that is dropped, so a closed panel never draws or throws.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Panel
 *   participant Feed as ActivityFeed
 *   participant Reader as HistoryReader
 *   participant Core
 *   Panel->>Feed: start
 *   Feed->>Core: activity.list (board)
 *   Core-->>Feed: entries, threads, states
 *   Core-->>Feed: activity.added (topic)
 *   Feed->>Core: activity.list again
 *   Panel->>Reader: start
 *   Reader->>Core: replay.open, replay.timeline
 *   Panel->>Reader: seek(index)
 *   Reader->>Core: replay.seek (full)
 *   Core-->>Reader: replay.frame (topic)
 *   Panel->>Reader: stop
 *   Reader->>Core: replay.close
 * ```
 */
import {
  ACTIVITY_ADDED,
  type ActivityEntry,
  REPLAY_FRAME,
  THREAD_DISCARDED,
  THREAD_STATE,
} from "@notorious/protocol";
import { BridgeError, readEventData, unlessCoreFailed } from "./bridge.ts";
import type { Bridge, PageEvent } from "./bridge.ts";
import type { LogEntry, ThreadStanding } from "./activityView.ts";
import { type TimelineChange, windowStart } from "./historyTimeline.ts";
import { translate } from "./language.ts";
import type { SnapshotSource } from "./transitionSnapshot.ts";

/**
 * The most activity entries one read asks for.
 */
export const ACTIVITY_READ = 500;

/**
 * The most activity entries the panel holds: the latest page and the pages read before it as
 * the reader scrolled up (#1446).
 */
export const ACTIVITY_HELD = 10_000;

/**
 * How long a burst of activity events waits before the log is read again, in ms.
 */
export const REFRESH_AFTER_MS = 400;

/**
 * Where a read stands.
 */
export type Standing = "loading" | "ready" | "failed";

/**
 * Whether the log holds its earliest entries: `more` when there may be earlier ones to read,
 * `reading` while they are read, `none` when there are no earlier ones, `capped` when the panel
 * holds ACTIVITY_HELD and reads no further, and `failed` when the last read of earlier ones
 * failed, until the person asks again.
 */
export type Earlier = "more" | "reading" | "none" | "capped" | "failed";

/**
 * What the Activity panel draws.
 */
export interface ActivityState {
  readonly standing: Standing;
  readonly entries: readonly LogEntry[];
  readonly threads: readonly ThreadStanding[];
  /**
   * Why the last read failed, in the core's words, or null.
   */
  readonly problem: string | null;
  /**
   * Whether earlier entries may be read.
   */
  readonly earlier: Earlier;
}

/**
 * The words for an error: the core's reason when it gave one, else a general line. Never the
 * error object itself, so nothing internal reaches a reader.
 */
export function reasonOf(error: unknown): string {
  if (error instanceof BridgeError && error.reached && error.message !== "") {
    return error.message;
  }
  return translate("record.coreSilent");
}

/**
 * Anything that holds a state and tells listeners when it changes.
 */
export class Observable<State> {
  #state: State;
  readonly #listeners = new Set<() => void>();

  constructor(state: State) {
    this.#state = state;
  }

  /**
   * The state now.
   */
  get state(): State {
    return this.#state;
  }

  /**
   * Calls `listener` after each change; answers the function that stops it. The shape React's
   * `useSyncExternalStore` takes.
   */
  listen = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * The record as a panel follows it inside a transition (transitionSnapshot.ts).
   */
  readonly source: SnapshotSource<State> = {
    subscribe: this.listen,
    read: () => this.#state,
  };

  /**
   * Replaces the state and tells the listeners.
   */
  protected set(state: State): void {
    this.#state = state;
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * The vault's activity for one board, kept current.
 */
export class ActivityFeed extends Observable<ActivityState> {
  readonly #bridge: Bridge;
  readonly #vault: string;
  readonly #board: string;
  #generation = 0;
  #stopStream: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = true;
  /**
   * A read of earlier entries is on its way.
   */
  #reading = false;
  /**
   * A read found the first entry: there are none before the oldest held.
   */
  #reachedFirst = false;
  /**
   * The last read of earlier entries failed.
   */
  #earlierFailed = false;

  constructor(bridge: Bridge, vault: string, board: string) {
    super({ standing: "loading", entries: [], threads: [], problem: null, earlier: "none" });
    this.#bridge = bridge;
    this.#vault = vault;
    this.#board = board;
  }

  /**
   * Reads the log and follows the vault's activity. Starting a started feed does nothing.
   */
  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    void this.refresh();
    const generation = this.#generation;
    this.#bridge.subscribe(
      `activity/${this.#vault}`,
      (event) => this.#heard(event),
    )
      .then((stop) => {
        // Stopped before the subscription was confirmed: let it go at once.
        if (this.#stopped || generation !== this.#generation) stop();
        else this.#stopStream = stop;
      })
      // The log stays as read when the core refuses the topic; a refresh by hand still works.
      .catch((error) => unlessCoreFailed(error, undefined));
  }

  /**
   * Stops following; answers that arrive afterwards are dropped.
   */
  stop(): void {
    this.#stopped = true;
    this.#generation++;
    this.#reading = false;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#stopStream?.();
    this.#stopStream = null;
  }

  /**
   * An event of the activity topic: a change on this board reads the log again soon, so a burst
   * of changes is one read.
   */
  #heard(event: PageEvent): void {
    if (this.#stopped || event.name !== "activity.added") return;
    const added = readEventData(ACTIVITY_ADDED, event);
    if (
      added !== null &&
      !added.entries.some((entry) => entry.board === this.#board)
    ) return;
    if (this.#timer !== null) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.refresh();
    }, REFRESH_AFTER_MS);
  }

  /**
   * Reads the latest page of the log again, keeping the earlier entries already read behind it.
   */
  async refresh(): Promise<void> {
    // A stop while the read is in flight makes its answer stale, so it is dropped.
    const generation = this.#generation;
    try {
      const listed = await this.#list(null);
      if (generation !== this.#generation) return;
      const latest = latestWithHeld(listed.entries.map(logEntryOf), this.state.entries);
      if (!latest.kept) this.#reachedFirst = listed.entries.length < ACTIVITY_READ;
      this.set({
        standing: "ready",
        entries: latest.entries,
        threads: standingsWithHeld(listed.states, this.state.threads),
        problem: null,
        earlier: this.#earlierOf(latest.entries),
      });
    } catch (error) {
      if (generation !== this.#generation) return;
      this.set({ ...this.state, standing: "failed", problem: reasonOf(error) });
    }
  }

  /**
   * Reads the page of entries before the oldest held, while there may be some and the panel
   * holds fewer than ACTIVITY_HELD; does nothing while a read is on its way, so a reader resting
   * at the top asks once. After a failure it reads only when asked with `again`.
   */
  async readEarlier(again = false): Promise<void> {
    const oldest = this.state.entries[this.state.entries.length - 1];
    if (this.#stopped || this.#reading || this.state.standing !== "ready") return;
    if (oldest === undefined || (this.#earlierFailed && !again)) return;
    if (this.#reachedFirst || this.state.entries.length >= ACTIVITY_HELD) return;
    const generation = this.#generation;
    this.#reading = true;
    this.#earlierFailed = false;
    this.set({ ...this.state, earlier: "reading" });
    try {
      const listed = await this.#list(oldest.id);
      if (generation !== this.#generation) return;
      this.#reading = false;
      this.#reachedFirst = listed.entries.length < ACTIVITY_READ;
      // A refresh may have landed while this read was out: only what is older than all held joins.
      const held = this.state.entries;
      const tail = held[held.length - 1]?.id ?? Number.POSITIVE_INFINITY;
      const added = listed.entries.map(logEntryOf).filter((entry) => entry.id < tail);
      const entries = [...held, ...added].slice(0, ACTIVITY_HELD);
      this.set({
        ...this.state,
        entries,
        threads: standingsWithHeld(this.state.threads, listed.states),
        earlier: this.#earlierOf(entries),
      });
    } catch (error) {
      if (generation !== this.#generation) return;
      this.#reading = false;
      this.#earlierFailed = true;
      this.set({ ...this.state, earlier: "failed", problem: reasonOf(error) });
    }
  }

  /**
   * Where the log's earliest entries stand, for the entries held.
   */
  #earlierOf(entries: readonly LogEntry[]): Earlier {
    if (this.#reading) return "reading";
    if (this.#earlierFailed) return "failed";
    if (this.#reachedFirst || entries.length === 0) return "none";
    return entries.length >= ACTIVITY_HELD ? "capped" : "more";
  }

  /**
   * One page of this board's log, newest first: the latest, or the one before entry `before`.
   */
  #list(before: number | null) {
    return this.#bridge.call("activity.list", {
      vault: this.#vault,
      board: this.#board,
      thread: null,
      writer: null,
      name: null,
      before,
      limit: ACTIVITY_READ,
    });
  }

  /**
   * Accepts or discards a thread's work. Answers null when it was done, else the core's reason
   * (a thread already decided on another device is refused with its own words). A discard a
   * board refused answers a sentence saying so, since that board still holds the work. A discard that
   * left some of the agent's changes in place, because the person changed them after the agent
   * did, answers a sentence saying how many stayed, so "Discarded" never claims more than
   * happened. The log is read again either way, so the row shows where the work really stands.
   */
  async decide(
    thread: string,
    verb: "accept" | "discard",
  ): Promise<string | null> {
    try {
      if (verb === "accept") {
        await this.#bridge.command(
          "vault.thread.accept",
          { thread },
          THREAD_STATE,
        );
      } else {
        const answered = await this.#bridge.command(
          "vault.thread.discard",
          { thread },
          THREAD_DISCARDED,
        );
        // A board that refused the discard still holds the agent's changes and the thread stays
        // open, so the row must not stand silent as if nothing was asked.
        const refused = answered.boards.filter((board) => board.refused !== null).length;
        if (refused > 0) return translate("rec.discardRefused", { count: refused });
        if (answered.kept > 0) return translate("rec.discardKept", { count: answered.kept });
      }
      return null;
    } catch (error) {
      return reasonOf(error);
    } finally {
      await this.refresh();
    }
  }
}

/**
 * The latest page joined to the entries held before it, newest first: those older than the
 * page's oldest follow it, at most ACTIVITY_HELD in all. When the page is full and every held
 * entry is older than it, more entries may have come between the two than one page holds, so
 * the held ones are let go rather than kept across a hole. `kept` says whether any were kept.
 */
export function latestWithHeld(
  latest: readonly LogEntry[],
  held: readonly LogEntry[],
): { readonly entries: readonly LogEntry[]; readonly kept: boolean } {
  const oldest = latest[latest.length - 1];
  if (oldest === undefined) return { entries: [], kept: false };
  const newestHeld = held[0];
  const hole = latest.length >= ACTIVITY_READ && newestHeld !== undefined &&
    newestHeld.id < oldest.id;
  const older = hole ? [] : held.filter((entry) => entry.id < oldest.id);
  return {
    entries: [...latest, ...older].slice(0, ACTIVITY_HELD),
    kept: older.length > 0,
  };
}

/**
 * Where each thread's work stands: the first list's word for a thread wins, and the second adds
 * the threads the first does not name.
 */
export function standingsWithHeld(
  first: readonly ThreadStanding[],
  second: readonly ThreadStanding[],
): readonly ThreadStanding[] {
  const named = new Set(first.map((standing) => standing.thread));
  return [
    ...first.map((entry) => ({ thread: entry.thread, state: entry.state, stateAt: entry.stateAt })),
    ...second.filter((standing) => !named.has(standing.thread)),
  ];
}

/**
 * One activity entry as the log reads it.
 */
function logEntryOf(entry: ActivityEntry): LogEntry {
  return {
    id: entry.id,
    board: entry.board,
    at: entry.at,
    author: entry.author,
    thread: entry.thread,
    note: entry.note,
    blocks: entry.blocks,
    blockCount: entry.blockCount,
  };
}

/**
 * What the History panel draws.
 */
export interface HistoryState {
  readonly standing: Standing;
  /**
   * How many changes the history holds.
   */
  readonly total: number;
  readonly changes: readonly TimelineChange[];
  /**
   * How many changes come before the first of `changes`.
   */
  readonly earlier: number;
  readonly problem: string | null;
}

/**
 * A `replay.frame` event's data, or null when it does not fit.
 */
function readFrame(event: PageEvent) {
  return event.name === "replay.frame" ? readEventData(REPLAY_FRAME, event) : null;
}

/**
 * The board at a point, as a replay frame carries it: its blocks and connectors, the point it
 * shows (`index`, -1 before the first change), when that change was made, and whether the point
 * asked for was past the history and moved to its edge.
 */
export type PastFrame = NonNullable<ReturnType<typeof readFrame>>;

/**
 * A replay of one board: its timeline, and the board at a point on request.
 */
export class HistoryReader extends Observable<HistoryState> {
  readonly #bridge: Bridge;
  readonly #board: string;
  readonly #onFrame: (frame: PastFrame) => void;
  #session: string | null = null;
  #stopStream: (() => void) | null = null;
  #generation = 0;
  #wanted: number | null = null;
  #stopped = true;

  constructor(
    bridge: Bridge,
    board: string,
    onFrame: (frame: PastFrame) => void,
  ) {
    super({
      standing: "loading",
      total: 0,
      changes: [],
      earlier: 0,
      problem: null,
    });
    this.#bridge = bridge;
    this.#board = board;
    this.#onFrame = onFrame;
  }

  /**
   * Opens the replay and reads the newest changes. Starting a started reader does nothing.
   */
  async start(): Promise<void> {
    if (!this.#stopped) return;
    this.#stopped = false;
    await this.#open();
  }

  /**
   * Opens a session, follows its topic and reads the timeline.
   */
  async #open(): Promise<void> {
    // A newer open or a stop makes this one's answers stale, so each await checks the generation.
    const generation = ++this.#generation;
    try {
      const session = await this.#bridge.call("replay.open", {
        board: this.#board,
      });
      if (generation !== this.#generation) {
        return void this.#closeQuietly(session.session);
      }
      this.#session = session.session;
      this.#stopStream = await this.#bridge.subscribe(
        `replay/${session.session}`,
        (event) => this.#heard(event, generation),
      );
      if (generation !== this.#generation) return this.stop();
      const from = windowStart(session.changes);
      const page = session.changes === 0 ? null : await this.#bridge.call("replay.timeline", {
        session: session.session,
        from,
        limit: Math.min(session.changes - from, 500),
        author: null,
      });
      if (generation !== this.#generation) return;
      this.set({
        standing: "ready",
        total: session.changes,
        changes: page?.entries ?? [],
        earlier: from,
        problem: null,
      });
      if (this.#wanted !== null) void this.seek(this.#wanted);
    } catch (error) {
      if (generation !== this.#generation) return;
      this.set({ ...this.state, standing: "failed", problem: reasonOf(error) });
    }
  }

  /**
   * An event of the replay topic: a frame is handed to the canvas; a close (idle, or the history
   * worker stopped) opens the replay again.
   */
  #heard(event: PageEvent, generation: number): void {
    if (this.#stopped || generation !== this.#generation) return;
    if (event.name === "replay.closed") {
      this.#session = null;
      this.#stopStream?.();
      this.#stopStream = null;
      void this.#open();
      return;
    }
    const frame = readFrame(event);
    if (frame === null) return;
    // Only the frame of the point asked for last draws; an older one that arrives late is dropped.
    if (
      this.#wanted !== null && !frame.clamped && frame.index !== this.#wanted
    ) return;
    this.#onFrame(frame);
  }

  /**
   * Asks for the whole board after change `index` (-1 before the first). The frame arrives on
   * the topic; a point past the history comes back clamped, which the panel reads as refused.
   */
  async seek(index: number): Promise<void> {
    this.#wanted = index;
    const session = this.#session;
    if (session === null || this.#stopped) return;
    try {
      await this.#bridge.call("replay.seek", {
        session,
        at: { index },
        full: true,
      });
    } catch (error) {
      if (this.#stopped) return;
      this.set({ ...this.state, problem: reasonOf(error) });
    }
  }

  /**
   * Forgets the point asked for, so no frame draws.
   */
  clearSeek(): void {
    this.#wanted = null;
  }

  /**
   * Closes the replay and stops following it; answers that arrive afterwards are dropped.
   */
  stop(): void {
    this.#stopped = true;
    this.#generation++;
    this.#wanted = null;
    this.#stopStream?.();
    this.#stopStream = null;
    const session = this.#session;
    this.#session = null;
    if (session !== null) this.#closeQuietly(session);
  }

  /**
   * Closes a session; a refusal (it was already closed) is not an error.
   */
  #closeQuietly(session: string): void {
    void this.#bridge.call("replay.close", { session }).catch((error) =>
      unlessCoreFailed(error, undefined)
    );
  }
}
