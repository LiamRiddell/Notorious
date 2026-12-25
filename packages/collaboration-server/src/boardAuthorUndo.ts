/**
 * @module
 * Works out how to take one author's changes on a board since a time back off it (#456,
 * ADR-0245), from the board's history as a replay index holds it. The answer is a list of board
 * commands that, run as one change by the person who asked, puts back what the author changed
 * since the time while keeping everyone else's work, and the counts for the preview: how many of
 * the board's changes since then were the author's, and how many blocks and connectors the plan
 * puts back.
 *
 * It is the thread discard's part-by-part planning (ADR-0055) with a different choice of whose
 * changes to take back: the changes after the last one made by the time, by one writer instead of
 * one thread. Each part the author changed goes back to what it was just before they first changed
 * it in the span, unless another writer changed the same part since, in which case it stays as it
 * is and is counted as kept.
 *
 * A writer is named by their kind and their exact name. A look-alike name (a Cyrillic letter for
 * a Latin one, a hidden character) is another writer, so it matches nothing it should not and the
 * answer is an honest "no changes".
 *
 * ```mermaid
 * flowchart LR
 *   INDEX["Replay index"] -->|"changes after the time"| SPAN["The span"]
 *   SPAN -->|"by the author"| CLAIMS["Claims, each with its value before"]
 *   SPAN -->|"by anyone else"| KEPT["Spoils the claims on the same parts"]
 *   CLAIMS --> PLAN["Discard plan writer"]
 * ```
 */
import type { Reactor, WriterKind } from "@notorious/protocol";
import type { ChangeTouched, ReplayIndex } from "./replayIndex.ts";
import type { ChangesByPlan } from "./discardPlan.ts";
import { planChangesBy } from "./threadDiscard.ts";

/**
 * The writer whose changes are taken back: a person or an agent, by the name they wrote under.
 */
export interface UndoAuthor {
  readonly kind: WriterKind;
  readonly name: string;
}

/**
 * How to take one author's changes since a time back off one board.
 */
export interface AuthorUndoPlan extends Omit<ChangesByPlan, "connectorsRestored"> {
  /**
   * The last change made by the time, -1 for before the first change: the changes after it are
   * the span.
   */
  readonly point: number;
  /**
   * True when the time was before the board's first change or after its last.
   */
  readonly clamped: boolean;
  /**
   * How many of the board's changes were made in the span, by anyone.
   */
  readonly span: number;
  /**
   * How many blocks the plan puts back, and how many connectors.
   */
  readonly blocks: number;
  readonly connectors: number;
  /**
   * The note the undoing change carries, naming the author and the time.
   */
  readonly note: string;
}

/**
 * The note an undo of `author`'s changes since `since` carries.
 */
export function undoAuthorNote(author: UndoAuthor, since: number): string {
  return `Undid ${author.name}'s changes since ${new Date(since).toISOString()}`;
}

/**
 * True when `change` was made by `author`, by the exact kind and name.
 */
function madeBy(change: ChangeTouched, author: UndoAuthor): boolean {
  return change.author !== null && change.author.kind === author.kind &&
    change.author.name === author.name;
}

/**
 * Works out how to take `author`'s changes after `since` (milliseconds since 1970) back off the
 * board `index` holds. An author with no changes in the span, a time after the last change, or
 * work every other writer has since changed, gets a plan with no commands. With a `thread`, only
 * the author's changes made in that thread are taken back (ADR-0542). A picture whose file is in
 * `gone` stays away.
 */
export function planAuthorUndo(
  index: ReplayIndex,
  author: UndoAuthor,
  since: number,
  self: Reactor | null = null,
  thread: string | null = null,
  gone: ReadonlySet<string> = new Set(),
): AuthorUndoPlan {
  // A thread names its changes exactly, so the whole history is the span and the time only names
  // the note: a change a second before `since` is not missed (ADR-0542).
  const { index: point, clamped } = thread === null
    ? index.resolve({ time: since })
    : { index: -1, clamped: false };
  const ours = (change: ChangeTouched): boolean =>
    madeBy(change, author) && (thread === null || change.thread === thread);
  const plan = planChangesBy(index, point, ours, self, gone);
  const { connectorsRestored, ...rest } = plan;
  return {
    ...rest,
    point,
    clamped,
    span: Math.max(0, index.length - 1 - point),
    blocks: plan.restored - connectorsRestored,
    connectors: connectorsRestored,
    note: thread === null
      ? undoAuthorNote(author, since)
      : `Undid ${author.name}'s changes in one turn`,
  };
}
