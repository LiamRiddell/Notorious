/**
 * @module
 * Moving an undo's text edits past the edits made since (#475, #813). An undo entry's text edits
 * name positions in the text as it read when the entry was recorded. When anyone has typed in
 * that text since, those positions point at other characters: "delete 6 characters at 5"
 * recorded on "hello world" deletes " hell" once someone has put "NOTE: " in front. So before an
 * undo applies, the edits made since are read into a sequence that keeps deleted characters in
 * their places (textSequence.ts, ADR-0171), and each of the undo's edits is found there: text it
 * deletes is deleted wherever it now sits, with anything typed inside kept, and text it puts
 * back goes back between the characters it sat between, whatever was deleted and typed around
 * it since.
 *
 * The board keeps a log of the text edits each change applied, numbered by the change, so an
 * entry recorded at change 40 is moved past the edits of changes 41 onwards. The log is kept
 * to a size; an entry older than the oldest change it still holds cannot be moved and is
 * refused as a conflict, as is one whose move would cost more than a budget.
 *
 * ```mermaid
 * flowchart LR
 *   ENTRY["Undo entry,<br/>recorded at change 40"] --> MOVE["Find each text edit in the<br/>text with its deletions kept"]
 *   LOG["Text edits applied,<br/>by change"] --> MOVE
 *   MOVE -->|"positions that still<br/>name its own text"| APPLY["Apply the undo"]
 *   MOVE -->|"log too short or<br/>too much to move"| CONFLICT["Refused: conflict"]
 * ```
 */
import type { BoardOperation } from "@notorious/protocol";
import { SequenceBudgetError, TextSequence, type Undoes, Work } from "./textSequence.ts";

/**
 * A text edit: an insertion or a deletion in one block's text.
 */
export type TextOperation = Extract<BoardOperation, { readonly action: "insert" | "delete" }>;

/**
 * The most text edits the log keeps. Older changes fall out of it, and an undo recorded before
 * them can no longer be moved and is refused.
 */
export const MAX_TEXT_LOG_OPERATIONS = 100_000;

/**
 * The most steps one move takes through the text it reads, counted as pieces of text visited.
 * A move that would take more is refused as a conflict, so an agent typing and deleting without
 * pause into a note cannot make another writer's undo take seconds.
 */
export const MAX_REBASE_STEPS = 10_000_000;

/**
 * True for an insertion or a deletion of text.
 */
export function isTextOperation(operation: BoardOperation): operation is TextOperation {
  return operation.action === "insert" || operation.action === "delete";
}

/**
 * A mark or a list set over a run of one block's text (ADR-0121), which typing since moves as it
 * moves the text.
 */
export type RunOperation = Extract<BoardOperation, { readonly action: "mark" | "list" }>;

/**
 * True for a mark or a list set over a run of text.
 */
export function isRunOperation(operation: BoardOperation): operation is RunOperation {
  return operation.action === "mark" || operation.action === "list";
}

/**
 * One change read from the log: its number, its writer, its text edits, and the changes it
 * undid or redid, whose deleted text its insertions may have put back.
 */
export interface AppliedChange {
  readonly seq: number;
  readonly writer: string;
  readonly operations: readonly TextOperation[];
  readonly undoes: Undoes | null;
}

/**
 * What an undo entry is moved past: the changes up to and with its base, read so the text the
 * entry and later undos put back has its place, and the changes since. `undoes` names the changes
 * whose deleted text the entry's own insertions put back.
 */
export interface TextWindow {
  readonly before: readonly AppliedChange[];
  readonly since: readonly AppliedChange[];
  readonly undoes: Undoes | null;
}

/**
 * Edits applied since, as plain edits of no change in particular: each its own change, none an
 * undo, with nothing read before the base.
 */
function windowOf(applied: readonly TextOperation[]): TextWindow {
  return {
    before: [],
    since: applied.map((operation, index) => ({
      seq: index + 1,
      writer: "",
      operations: [operation],
      undoes: null,
    })),
    undoes: null,
  };
}

/**
 * The blocks whose text an entry's edits insert, delete, mark or set as a list.
 */
export function textBlocksIn(operations: readonly BoardOperation[]): Set<string> {
  const blocks = new Set<string>();
  for (const operation of operations) {
    if (isTextOperation(operation) || isRunOperation(operation)) blocks.add(operation.id);
  }
  return blocks;
}

/**
 * Reads changes' edits of `block` into its sequence.
 */
function readChanges(
  sequence: TextSequence,
  block: string,
  changes: readonly AppliedChange[],
): void {
  for (const change of changes) {
    for (const operation of change.operations) {
      if (operation.id !== block) continue;
      if (operation.action === "insert") {
        sequence.inserted(operation.at, operation.text.length, change.undoes);
      } else sequence.deleted(operation.at, operation.length, change.seq, change.writer);
    }
  }
}

/**
 * The sequences of the blocks the entry edits that someone edited since, each with the window's
 * changes read in.
 */
function sequencesOf(
  blocks: ReadonlySet<string>,
  window: TextWindow,
  work: Work,
): Map<string, TextSequence> {
  const sequences = new Map<string, TextSequence>();
  for (const change of window.since) {
    for (const operation of change.operations) {
      if (!blocks.has(operation.id) || sequences.has(operation.id)) continue;
      const sequence = new TextSequence(work);
      readChanges(sequence, operation.id, window.before);
      sequence.reachedBase();
      readChanges(sequence, operation.id, window.since);
      sequences.set(operation.id, sequence);
    }
  }
  return sequences;
}

/**
 * One of the entry's edits at today's positions: unchanged when nobody edited its block's text
 * since, none when it has nothing left to do (a mark whose text is gone, a deletion of text
 * already deleted).
 */
function moveOne(
  operation: BoardOperation,
  sequences: ReadonlyMap<string, TextSequence>,
  undoes: Undoes | null,
): BoardOperation[] {
  if (!isTextOperation(operation) && !isRunOperation(operation)) return [operation];
  const sequence = sequences.get(operation.id);
  if (sequence === undefined) return [operation];
  const { id } = operation;
  if (operation.action === "insert") {
    return sequence.restore(operation.at, operation.text, undoes).map((part) => ({
      action: "insert",
      id,
      ...part,
    }));
  }
  if (operation.action === "delete") {
    return sequence.remove(operation.at, operation.length).map((part) => ({
      action: "delete",
      id,
      ...part,
    }));
  }
  // A mark or a list moves with the text (ADR-0121); a mark left with no text marks nothing.
  const { from, to } = sequence.span(operation.from, operation.to);
  return operation.action === "mark" && from >= to ? [] : [{ ...operation, from, to }];
}

/**
 * An undo entry's edits moved past the text edits applied since it was recorded, or null when
 * the move would take more than `MAX_REBASE_STEPS` steps. Edits that are not text pass through
 * unchanged and keep their order; a deletion whose text is already gone is dropped. `applied`
 * is either the log's window around the entry or plain edits applied since, read as changes of
 * no writer in particular.
 */
export function rebaseOperations(
  operations: readonly BoardOperation[],
  applied: readonly TextOperation[] | TextWindow,
): BoardOperation[] | null {
  const window = "since" in applied ? applied : windowOf(applied);
  const blocks = textBlocksIn(operations);
  if (blocks.size === 0) return [...operations];
  try {
    const sequences = sequencesOf(blocks, window, new Work(MAX_REBASE_STEPS));
    if (sequences.size === 0) return [...operations];
    return operations.flatMap((operation) => moveOne(operation, sequences, window.undoes));
  } catch (error) {
    if (error instanceof SequenceBudgetError) return null;
    throw error;
  }
}
