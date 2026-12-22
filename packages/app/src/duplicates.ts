/**
 * @module
 * Duplicating the selection from the page (#192, ADR-0061): Ctrl+D, the menu's Duplicate, Alt
 * with an arrow and an Alt drag all run `board.block.duplicate` for the selection and select the
 * copies the core names in its answer. Shared by the board controller and the Storybook harness,
 * so a story duplicates exactly as the app does.
 *
 * - **Repeat the last offset** (a design tool's smart duplicate): when the selection is exactly the
 * last
 *   duplicate's copies and the person has since moved them, and done nothing else, Ctrl+D puts the
 *   next copy at the same offset from the selection as the selection now is from its source, so a
 *   row or a column builds itself.
 * - **One at a time.** A duplicate waits for the one before it, so three quick presses of Alt and
 *   Right copy the copy each time; a held key repeats at most every DUPLICATE_REPEAT_MS.
 * - **Nothing selected, or an edit open:** nothing happens (Ctrl+D never reaches the webview).
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Ctrl+D, Alt+arrow, the menu, Alt drag"] --> QUEUE["One at a time"]
 *   QUEUE --> OFFSET{"The last copies,<br/>moved since?"}
 *   OFFSET -->|"yes"| REPEAT["offset: as far again"]
 *   OFFSET -->|"no"| ASK["direction, or the core's search"]
 *   REPEAT & ASK --> RUN["board.block.duplicate"] --> SELECT["Select the copies, show them"]
 * ```
 */
import type { BoardMessage } from "./boardMessage.ts";
import type { Point, SceneBlock } from "@notorious/canvas";
import type { DuplicateDirection } from "@notorious/model/fragment";
import type { CommandCall } from "./edits.ts";

/**
 * The fewest milliseconds between two duplicates a held key repeats.
 */
export const DUPLICATE_REPEAT_MS = 150;

/**
 * The most duplicates waiting behind the one under way; more presses than that are dropped.
 */
const MAX_WAITING = 4;

/**
 * The command a duplicate runs.
 */
export const DUPLICATE_COMMAND = "board.block.duplicate";

/**
 * What the page says when every block copied is held by someone else or locked in place: the
 * copies are not.
 */
export const COPIES_UNLOCKED = "The copies are unlocked";

/**
 * What duplicating needs from the board on screen.
 */
export interface DuplicatePorts {
  selection(): readonly string[];
  block(id: string): SceneBlock | undefined;
  /**
   * Whether an edit is open or opening: the keys are the editor's.
   */
  editing(): boolean;
  /**
   * The name of who else holds a block, or undefined.
   */
  lockedBy(id: string): string | undefined;
  /**
   * Runs command calls as one change and answers the top-level blocks the change added, or null
   * when it was refused (the refusal is shown by the port).
   */
  run(calls: readonly CommandCall[]): Promise<readonly string[] | null>;
  /**
   * Selects the copies and moves the view the least that shows them.
   */
  selectAndShow(ids: readonly string[]): void;
  say(message: BoardMessage): void;
  now(): number;
}

/**
 * What a duplicate asks for: a direction (Alt and an arrow), an offset (an Alt drag), or neither
 * (Ctrl+D and the menu).
 */
export interface DuplicateAsk {
  readonly direction?: DuplicateDirection;
  readonly offset?: Point;
  /**
   * The blocks to copy; the selection when not given.
   */
  readonly blocks?: readonly string[];
}

/**
 * The last duplicate: the blocks it copied, the copies it made, and how far the copies sat from
 * them when they arrived (null until they have).
 */
interface LastDuplicate {
  readonly sources: readonly string[];
  readonly copies: readonly string[];
  offset: Point | null;
}

/**
 * Whether two lists hold the same ids, in any order.
 */
function sameIds(first: readonly string[], second: readonly string[]): boolean {
  if (first.length !== second.length) return false;
  const set = new Set(first);
  return second.every((id) => set.has(id));
}

/**
 * How far block `to` sits from block `from`, or null when either is not on the board.
 */
function offsetBetween(
  from: SceneBlock | undefined,
  to: SceneBlock | undefined,
): Point | null {
  return from === undefined || to === undefined ? null : { x: to.x - from.x, y: to.y - from.y };
}

/**
 * Duplicates the selection, one duplicate at a time.
 */
export class Duplicator {
  readonly #ports: DuplicatePorts;
  #last: LastDuplicate | null = null;
  #queue: Promise<void> = Promise.resolve();
  #waiting = 0;
  #lastRepeat = Number.NEGATIVE_INFINITY;

  constructor(ports: DuplicatePorts) {
    this.#ports = ports;
  }

  /**
   * Duplicates as asked, after any duplicate under way. A held key's repeat within
   * DUPLICATE_REPEAT_MS of the last, or one past MAX_WAITING, is dropped. Answers when it is done.
   */
  duplicate(ask: DuplicateAsk = {}, repeat = false): Promise<void> {
    const now = this.#ports.now();
    if (repeat && now - this.#lastRepeat < DUPLICATE_REPEAT_MS) return this.#queue;
    if (this.#waiting >= MAX_WAITING) return this.#queue;
    if (repeat) this.#lastRepeat = now;
    this.#waiting++;
    this.#queue = this.#queue.then(() => this.#run(ask)).finally(() => this.#waiting--);
    return this.#queue;
  }

  /**
   * Runs one duplicate against the selection as it is now.
   */
  async #run(ask: DuplicateAsk): Promise<void> {
    const ports = this.#ports;
    const blocks = ask.blocks ?? ports.selection();
    if (blocks.length === 0 || ports.editing()) return;
    const offset = ask.offset ?? (ask.direction === undefined ? this.#repeatOffset(blocks) : null);
    const input = {
      blocks: [...blocks],
      ...(ask.direction === undefined ? {} : { direction: ask.direction }),
      ...(offset === null ? {} : { offset: { x: Math.round(offset.x), y: Math.round(offset.y) } }),
    };
    const created = await ports.run([{ command: DUPLICATE_COMMAND, input }]);
    if (created === null || created.length === 0) return;
    this.#last = { sources: [...blocks], copies: [...created], offset };
    // The copies may have arrived before the answer did.
    this.observed();
    ports.selectAndShow(created);
    // Copies of blocks held by someone else, or locked in place (#136), are neither.
    const kept = (id: string) => ports.lockedBy(id) !== undefined || ports.block(id)?.locked;
    if (blocks.every((id) => kept(id) === true)) ports.say(COPIES_UNLOCKED);
  }

  /**
   * The offset to repeat: when `blocks` are the last duplicate's copies and they moved since
   * they arrived, how far they now sit from what they copied; otherwise null.
   */
  #repeatOffset(blocks: readonly string[]): Point | null {
    const last = this.#last;
    if (last === null || last.offset === null || !sameIds(blocks, last.copies)) return null;
    const [source] = last.sources;
    const [copy] = last.copies;
    const now = offsetBetween(
      this.#ports.block(source ?? ""),
      this.#ports.block(copy ?? ""),
    );
    if (now === null || (now.x === last.offset.x && now.y === last.offset.y)) return null;
    return now;
  }

  /**
   * The board changed: the last duplicate's copies, arriving, say how far the core put them.
   */
  observed(): void {
    const last = this.#last;
    if (last === null || last.offset !== null) return;
    const [source] = last.sources;
    const [copy] = last.copies;
    last.offset = offsetBetween(this.#ports.block(source ?? ""), this.#ports.block(copy ?? ""));
  }

  /**
   * The person changed the board: moving the last copies (or putting them in a frame) keeps the
   * offset to repeat; anything else forgets it, as a design tool's smart duplicate does.
   */
  edited(calls: readonly CommandCall[]): void {
    const last = this.#last;
    if (last === null) return;
    const copies = new Set(last.copies);
    const moves = calls.every((call) =>
      (call.command === "board.block.move" || call.command === "board.block.reparent") &&
      copies.has(String(call.input["id"]))
    );
    if (!moves && !calls.every((call) => call.command === DUPLICATE_COMMAND)) this.#last = null;
  }

  /**
   * Forgets the last duplicate: an undo, a redo, or another board.
   */
  forget(): void {
    this.#last = null;
  }
}
