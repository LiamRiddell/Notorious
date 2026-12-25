/**
 * @module
 * What the built-in agent's turns changed, kept so a person can take a whole turn back (agent chat
 * step 10, ADR-0542, docs/features/agent-chat.md section 5.13). `TurnChanges` counts what one run
 * changed as its calls succeed; `AgentTurns` keeps, for each window, the turns that changed a board:
 * the turn's id (its agent session's thread), the board, the name the agent wrote under, and the
 * state of the person's history after the turn's Undo, which is what makes its Redo exact.
 *
 * The page never names a board or an author: it names a turn, and the core looks both up from what
 * it ran. A turn the core did not run in that window is refused by name, so a hostile id, another
 * window's turn or an author that is not an agent's never reaches the board writer.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["A write call that succeeded"] --> COUNT["TurnChanges: steps, distinct blocks"]
 *   COUNT -->|"the run ends with changes"| KEEP["AgentTurns: turn, board, author"]
 *   KEEP --> UNDO["Undo: thread-scoped undo of the author on the board"]
 *   UNDO --> GUARD["The person's history after: depth and label"]
 *   GUARD --> REDO["Redo only while that is still the last step"]
 * ```
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { ownField } from "@notorious/validation";
import type { StepDetail } from "./stepDetail.ts";

/**
 * The most distinct blocks a turn counts; past it the count stops growing, so a run of enormous
 * calls cannot grow a set without end.
 */
export const MAX_COUNTED_BLOCKS = 100_000;

/**
 * The most turns kept for one window; the oldest are let go past it.
 */
export const MAX_KEPT_TURNS = 200;

/**
 * The most block ids a turn keeps to point at; past it the count goes on but no more ids are kept.
 * It is what the answer to the page carries, so it stays small.
 */
export const MAX_TURN_IDS = 1_000;

/**
 * How many blocks a call's arguments add inside `block` (one) or `blocks` (a list), read as the
 * arguments' own fields and never through the prototype; a block already named by id in the call is
 * counted once with the ids, not again here.
 */
export function addedBy(args: unknown): number {
  if (typeof args !== "object" || args === null || Array.isArray(args)) return 0;
  const block = ownField(args, "block");
  const blocks = ownField(args, "blocks");
  const one = typeof block === "object" && block !== null && !Array.isArray(block) ? 1 : 0;
  const many = Array.isArray(blocks) ? Math.min(blocks.length, MAX_COUNTED_BLOCKS) : 0;
  return Math.max(one, many);
}

/**
 * What a run changed on its board.
 */
export interface TurnChange {
  /**
   * How many calls that change something succeeded.
   */
  readonly steps: number;
  /**
   * How many distinct blocks they named, and one for each block a call added.
   */
  readonly blocks: number;
  /**
   * The ids of the blocks they named or made, each once, at most `MAX_TURN_IDS`, in the order they
   * were first seen: what the person's Show points at.
   */
  readonly ids: readonly string[];
}

/**
 * The count of what one run changed.
 */
export class TurnChanges {
  readonly #named = new Set<string>();
  readonly #pointedAt = new Set<string>();
  #added = 0;
  #steps = 0;

  /**
   * Counts one write call that succeeded, from what its arguments are about and the ids of the
   * blocks it made (the board names those as it makes them, so only its answer has them).
   */
  record(detail: StepDetail, args: unknown = undefined, created: readonly string[] = []): void {
    this.#steps += 1;
    for (const id of detail.ids) {
      if (this.#named.size < MAX_COUNTED_BLOCKS) this.#named.add(id);
      this.#point(id);
    }
    // A block the call made is counted by its id, once, with the blocks named; the count of added
    // blocks below is for a call whose answer did not list them.
    for (const id of created) {
      if (this.#named.size < MAX_COUNTED_BLOCKS) this.#named.add(id);
      this.#point(id);
    }
    // A call that adds blocks has no id to name yet when it is flat (the core makes it as the tool
    // runs), or names them inside `block` or `blocks`, which the step's ids do not read.
    const added = created.length > 0 ? 0 : Math.max(detail.kind !== "" ? 1 : 0, addedBy(args));
    this.#added = Math.min(MAX_COUNTED_BLOCKS, this.#added + added);
  }

  /**
   * Keeps `id` to point at, once, while there is room.
   */
  #point(id: string): void {
    if (this.#pointedAt.size < MAX_TURN_IDS) this.#pointedAt.add(id);
  }

  /**
   * What was counted, or null when nothing was changed.
   */
  get change(): TurnChange | null {
    if (this.#steps === 0) return null;
    return {
      steps: this.#steps,
      blocks: this.#named.size + this.#added,
      ids: [...this.#pointedAt],
    };
  }
}

/**
 * The person's history just after a turn's Undo: how many steps Undo and Redo hold and the label of
 * the next Undo, when there is one.
 */
export interface HistoryMark {
  readonly undo: number;
  readonly redo: number;
  readonly label: string | null;
  /**
   * How many steps of the person's history the Undo took (one, or two when tags, a link card's
   * size or a changed block's lock went back), which Redo takes back the same number of.
   */
  readonly steps: number;
}

/**
 * A turn that changed a board, as the core ran it.
 */
export interface KeptTurn {
  readonly turn: string;
  readonly board: string;
  /**
   * The name the agent wrote under, the model's with the built-in mark.
   */
  readonly author: string;
  /**
   * Where the person's history stood right after this turn was undone, or null while it is not.
   */
  readonly undone: HistoryMark | null;
}

/**
 * The turns of every window.
 */
export class AgentTurns {
  readonly #byWindow = new Map<string, Map<string, KeptTurn>>();
  /**
   * The turns being undone or redone now, so two presses never step one turn twice.
   */
  readonly #stepping = new Set<string>();

  /**
   * Takes the turn `turn` of `window` to step it; false while another step of it runs.
   */
  claim(window: string, turn: string): boolean {
    const key = `${window} ${turn}`;
    if (this.#stepping.has(key)) return false;
    this.#stepping.add(key);
    return true;
  }

  /**
   * Lets the turn go after its step, whatever it came to.
   */
  unclaim(window: string, turn: string): void {
    this.#stepping.delete(`${window} ${turn}`);
  }

  /**
   * Keeps a turn that changed a board for `window`.
   */
  keep(window: string, turn: Omit<KeptTurn, "undone">): void {
    const turns = this.#byWindow.get(window) ?? new Map<string, KeptTurn>();
    this.#byWindow.set(window, turns);
    turns.set(turn.turn, { ...turn, undone: null });
    // The oldest go first: a map keeps the order its keys went in.
    while (turns.size > MAX_KEPT_TURNS) {
      const oldest = turns.keys().next();
      if (oldest.done === true) break;
      turns.delete(oldest.value);
    }
  }

  /**
   * The turn `turn` of `window`, or a refusal by name when the core did not run it there.
   */
  find(window: string, turn: string): KeptTurn {
    const found = this.#byWindow.get(window)?.get(turn);
    if (found === undefined) {
      throw new InvalidOperationError({
        code: "agent.turn-unknown",
        message: "The agent did not run that turn in this window",
      });
    }
    return found;
  }

  /**
   * Notes where the person's history stood after `turn` was undone (`mark`), or that it is not
   * undone now (null).
   */
  mark(window: string, turn: string, mark: HistoryMark | null): void {
    const found = this.#byWindow.get(window)?.get(turn);
    if (found !== undefined) this.#byWindow.get(window)?.set(turn, { ...found, undone: mark });
  }

  /**
   * Lets go of every turn of `window`, as its vault closing does.
   */
  forget(window: string): void {
    this.#byWindow.delete(window);
  }
}
