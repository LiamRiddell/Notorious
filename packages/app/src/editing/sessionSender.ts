/**
 * @module
 * Sends an open edit's typing to the board as it happens (docs/architecture/block-modules.md,
 * Typing as it happens). Every keystroke is kept in its field's `FieldSync`; a send at most once
 * an animation frame (every SEND_MS where no frames are drawn) turns what waits into registered
 * commands, as one change named with the edit's session as its group, so the board's undo takes
 * back the whole edit at once. One change is on its way at a time, so the board applies them in
 * the order they were typed. A patch from the board after the edit's own last change tells
 * whether someone else changed the text, which is then laid into the editor through the person's
 * own typing. When the board cannot be reached, nothing typed is lost: the edit is marked "Not
 * saved yet", and what waits is sent again every RETRY_MS and as soon as the board answers (#119).
 * An input method's composition is sent whole: while one is under way nothing is sent, and the
 * frame after it ends sends what it made as one change (#212, ADR-0177).
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Field as FieldSync
 *   participant Sender as SessionSender
 *   participant Board
 *   Field->>Sender: typed (a change set)
 *   Sender->>Board: run, group = session id (at most every 50 ms, one at a time)
 *   Board-->>Sender: done, change 41
 *   Board-->>Sender: patch 41 with the block
 *   Sender->>Field: the board's text: someone else's change, if any
 * ```
 */
import type { ChangeSet } from "@codemirror/state";
import type { LineFormat, TextMark } from "@notorious/model/blocks";
import type { CommandCall } from "../edits.ts";
import type { EditField, EditValues } from "../blocks/shared/contract.ts";
import { FieldSync, type LinesReader, type MarksReader } from "./fieldSync.ts";

/**
 * A block's fields as the board holds them: its title, its text and, for text that holds marks,
 * its marks (ADR-0121).
 */
export interface BoardValues {
  readonly title: string;
  readonly text: string;
  readonly marks?: readonly TextMark[];
  /**
   * A text block's list lines (ADR-0121).
   */
  readonly lines?: readonly LineFormat[];
}

/**
 * How long typing waits before it is sent where no animation frames are drawn, in
 * milliseconds; with frames, it goes once a frame.
 */
export const SEND_MS = 50;

/**
 * How often typing the board could not be reached for is sent again, in milliseconds.
 */
export const RETRY_MS = 1_000;

/**
 * The code of an outcome that never reached the board (the core stopped, restarting or not
 * answering), unlike a refusal the board made: what was typed waits and is sent again.
 */
export const UNREACHABLE = "unreachable";

/**
 * What the board answered a change.
 */
export type RunOutcome =
  | { readonly ok: true; readonly seq: number | null }
  | { readonly ok: false; readonly code: string; readonly message: string };

/**
 * What a sender needs from the board.
 */
export interface SendHost {
  /**
   * Runs commands on the board as one change of the edit's group.
   */
  run(calls: readonly CommandCall[], group: string): Promise<RunOutcome>;
  later(callback: () => void, ms: number): () => void;
  /**
   * Calls `callback` on the next animation frame and answers how to cancel it; where there are
   * no frames, left out, and typing waits SEND_MS instead.
   */
  frame?(callback: () => void): () => void;
  /**
   * The board could not be reached (`true`), or could again and everything waiting reached it
   * (`false`): the edit says "Not saved yet", and later that it saved.
   */
  unsaved?(waiting: boolean): void;
  /**
   * Whether an input method is composing in one of the edit's fields: the text it shows is not
   * the person's yet, so it waits. Left out where there is no input method.
   */
  composing?(): boolean;
  /**
   * The change the last patch the page applied brought the board to.
   */
  seq(): number;
  /**
   * The block's title, text and marks on the board now, as the page has them, or undefined when
   * the block is gone.
   */
  values(): BoardValues | undefined;
  /**
   * Someone else changed a field: lay their text change, mapped onto what the person sees, and
   * the marks the field shows after it, when they changed, into the field's editor.
   */
  remote(
    field: EditField,
    changes: ChangeSet | null,
    marks: readonly TextMark[] | null,
    lines?: readonly LineFormat[] | null,
  ): void;
  /**
   * The board refused a change; everything typed is kept and waits for the next keystroke or
   * the end of the edit.
   */
  refused(outcome: { readonly code: string; readonly message: string }): void;
}

/**
 * The sending side of one open edit.
 */
export class SessionSender {
  readonly #id: string;
  readonly #group: string;
  readonly #host: SendHost;
  readonly #fields: ReadonlyMap<EditField, FieldSync>;
  #inFlight = false;
  #cancel: (() => void) | null = null;
  /**
   * The change the edit's own last applied change brought the board to: a patch from before it
   * is stale and tells nothing about someone else.
   */
  #ownSeq = 0;
  /**
   * A refusal stops sending until the person types again or the edit ends, so a change the
   * board keeps refusing is not sent over and over.
   */
  #stalled = false;
  /**
   * Whether the last change never reached the board: what waits is sent again every RETRY_MS
   * and on the next patch, never given up on.
   */
  #unreachable = false;
  #closed = false;
  readonly #waiters: ((saved: boolean) => void)[] = [];

  /**
   * Starts sending block `id`'s `fields` for the edit `group`, from the board's values and the
   * draft kept from an edit that could not be saved, if any. With `rich`, the block's text holds
   * marks (ADR-0121), which are sent with it.
   */
  constructor(
    id: string,
    group: string,
    fields: readonly EditField[],
    board: BoardValues,
    draft: EditValues,
    host: SendHost,
    rich = false,
    lists = false,
  ) {
    this.#id = id;
    this.#group = group;
    this.#host = host;
    this.#fields = new Map(
      fields.map((field) => {
        const marks = field === "text" && rich ? board.marks ?? [] : null;
        const lines = field === "text" && lists ? board.lines ?? [] : null;
        return [field, new FieldSync(field, board[field], draft[field], marks, lines)];
      }),
    );
    if (this.dirty) this.#schedule();
  }

  /**
   * The marks a field shows: the board's with what was typed, or null for a field holding none.
   */
  currentMarks(field: EditField): readonly TextMark[] | null {
    return this.#fields.get(field)?.currentMarks() ?? null;
  }

  /**
   * The text a field shows: the board's, with everything typed.
   */
  current(field: EditField): string {
    return this.#fields.get(field)?.current() ?? "";
  }

  /**
   * Every field as the person sees it.
   */
  values(): EditValues {
    const values: Partial<Record<EditField, string>> = {};
    for (const [field, sync] of this.#fields) values[field] = sync.current();
    return values;
  }

  /**
   * Whether anything typed has not reached the board.
   */
  get dirty(): boolean {
    return [...this.#fields.values()].some((sync) => sync.dirty || sync.busy);
  }

  /**
   * The person typed `changes` into `field`; `marks` reads the field's marks after them.
   */
  local(field: EditField, changes: ChangeSet, marks?: MarksReader, lines?: LinesReader): void {
    const sync = this.#fields.get(field);
    if (sync === undefined || this.#closed) return;
    sync.local(changes, marks, lines);
    this.#stalled = false;
    this.#schedule();
  }

  /**
   * The person set or took away a mark in `field` (ADR-0121); `marks` reads its marks after.
   */
  marked(field: EditField, marks: MarksReader): void {
    const sync = this.#fields.get(field);
    if (sync === undefined || this.#closed) return;
    sync.marked(marks);
    this.#stalled = false;
    this.#schedule();
  }

  /**
   * The person listed, indented or unlisted lines in a field (ADR-0121), sent as soon as it can.
   */
  listed(field: EditField, lines: LinesReader): void {
    const sync = this.#fields.get(field);
    if (sync === undefined || this.#closed) return;
    sync.listed(lines);
    this.#stalled = false;
    this.#schedule();
  }

  /**
   * A field's list lines as the person sees them, or null for a field that holds none.
   */
  currentLines(field: EditField): readonly LineFormat[] | null {
    return this.#fields.get(field)?.currentLines() ?? null;
  }

  #schedule(): void {
    if (this.#cancel !== null || this.#inFlight || this.#closed) return;
    const send = () => {
      this.#cancel = null;
      // A composition's text is the input method's until it ends. The end reschedules the send
      // (`compositionEnded`), and the check every SEND_MS covers an end the browser never said.
      if (this.#composing()) this.#cancel = this.#host.later(send, SEND_MS);
      else this.flush();
    };
    // Unreachable, typing waits for the next try rather than failing once a frame.
    if (this.#unreachable) this.#cancel = this.#host.later(send, RETRY_MS);
    else this.#cancel = this.#host.frame?.(send) ?? this.#host.later(send, SEND_MS);
  }

  /**
   * Whether an input method is composing in one of the edit's fields.
   */
  #composing(): boolean {
    return this.#host.composing?.() === true;
  }

  /**
   * An input method's composition ended: what it made goes on the next frame, as one change.
   */
  compositionEnded(): void {
    if (this.#closed) return;
    this.#cancel?.();
    this.#cancel = null;
    if (this.dirty) this.#schedule();
  }

  /**
   * Sends what waits now, as one change, unless a change is already on its way. Leaving the
   * edit sends this way, so a composition under way when it ends is sent as it reads.
   */
  flush(): void {
    this.#cancel?.();
    this.#cancel = null;
    if (this.#inFlight || this.#closed) return;
    const calls = [...this.#fields.values()].flatMap((sync) => sync.send(this.#id));
    if (calls.length === 0) {
      this.#settle();
      return;
    }
    this.#inFlight = true;
    this.#host.run(calls, this.#group).then(
      (outcome) => this.#answered(outcome),
      (error: unknown) =>
        this.#answered({
          ok: false,
          code: UNREACHABLE,
          message: error instanceof Error ? error.message : String(error),
        }),
    );
  }

  /**
   * The board answered the change on its way.
   */
  #answered(outcome: RunOutcome): void {
    this.#inFlight = false;
    for (const sync of this.#fields.values()) sync.sent(outcome.ok);
    if (!outcome.ok && outcome.code === UNREACHABLE) {
      this.#lost();
      return;
    }
    if (this.#unreachable) {
      this.#unreachable = false;
      if (outcome.ok && !this.dirty) this.#host.unsaved?.(false);
    }
    if (!outcome.ok) {
      this.#stalled = true;
      if (!this.#closed) this.#host.refused(outcome);
      this.#settle();
      return;
    }
    if (outcome.seq !== null) this.#ownSeq = Math.max(this.#ownSeq, outcome.seq);
    this.#reconcile();
    if (this.dirty && !this.#closed && !this.#composing()) this.flush();
    else if (this.dirty && !this.#closed) this.#schedule();
    else this.#settle();
  }

  /**
   * The board could not be reached: everything typed stays waiting, the edit says "Not saved
   * yet" the first time, and the send is tried again after RETRY_MS, however long it takes. The
   * waiters keep waiting, so an edit that ended sends its text once the board is back.
   */
  #lost(): void {
    if (!this.#unreachable) this.#host.unsaved?.(true);
    this.#unreachable = true;
    this.#cancel?.();
    this.#cancel = null;
    if (!this.#closed) this.#schedule();
  }

  /**
   * Whether typing is waiting for the board to be reachable again.
   */
  get unreachable(): boolean {
    return this.#unreachable;
  }

  /**
   * A patch brought the board to change `seq` and touched the block. A board that answers is
   * reachable again, so what waited goes at once.
   */
  patched(seq: number): void {
    if (this.#unreachable && !this.#inFlight) {
      if (this.#composing()) this.#schedule();
      else this.flush();
      return;
    }
    if (this.#inFlight || seq < this.#ownSeq) return;
    this.#reconcile();
  }

  /**
   * The whole board was read afresh at change `seq` (#812). When its worker was restarted, its
   * change numbers started again below the edit's own last change, so that change no longer
   * tells a stale patch from a new one: the edit takes the board as it now stands, and someone
   * else's change from after the restart reaches the editor instead of being overwritten.
   */
  loaded(seq: number): void {
    this.#ownSeq = Math.min(this.#ownSeq, seq);
    this.patched(seq);
  }

  /**
   * Compares the board's values with what the page expects, once the patch holding the edit's
   * own last change has arrived, and lays someone else's change into the editor.
   */
  #reconcile(): void {
    if (this.#inFlight || this.#closed || this.#host.seq() < this.#ownSeq) return;
    const values = this.#host.values();
    if (values === undefined) return;
    for (const [field, sync] of this.#fields) {
      const theirs = sync.remote(values[field]);
      const marks = field === "text" ? sync.remoteMarks(values.marks ?? [], theirs !== null) : null;
      const lines = field === "text" ? sync.remoteLines(values.lines ?? [], theirs !== null) : null;
      if (theirs !== null || marks !== null || lines !== null) {
        this.#host.remote(field, theirs, marks, lines);
      }
    }
  }

  /**
   * Sends everything that waits and answers whether it all reached the board: false when the
   * board refused it, or the sender was closed with typing unsent.
   */
  settle(): Promise<boolean> {
    if (this.#closed) return Promise.resolve(!this.dirty);
    this.#stalled = false;
    const done = new Promise<boolean>((resolve) => this.#waiters.push(resolve));
    if (!this.#inFlight) this.flush();
    return done;
  }

  /**
   * Answers the waiters once nothing is on its way: saved when nothing waits.
   */
  #settle(): void {
    if (this.#inFlight) return;
    if (this.dirty && !this.#stalled && !this.#closed) return;
    const saved = !this.dirty;
    for (const resolve of this.#waiters.splice(0)) resolve(saved);
  }

  /**
   * Stops sending: the block is gone, or the edit is over and settled.
   */
  close(): void {
    this.#closed = true;
    this.#cancel?.();
    this.#cancel = null;
    this.#settle();
  }
}
