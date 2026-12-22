/**
 * @module
 * Each writer's undo history on one board. Undo is per writer: undoing takes back your own
 * last change and leaves everyone else's alone, which is what a person expects on a shared
 * board (docs/architecture/mcp.md, Undo).
 *
 * An entry is the edits that undo one change, worked out when the change was applied.
 * Undoing applies them as a new change and keeps that change's own undo edits for redo, so
 * redo is undo of the undo. History is never rewritten: every replica sees undo as an
 * ordinary change.
 *
 * An entry also keeps where it stands, so an undo never throws away what someone else did since
 * (#475): the change it was recorded at, past which its text edits are moved (textRebase.ts),
 * and what each field it sets back read just after the change, so a field someone has changed
 * since is left as they set it (undoExpectations.ts).
 *
 * An edit session sends typing as it happens, a change every few keystrokes, each naming the
 * session as its `group`. Consecutive changes of one group that only edit the text of the same
 * blocks merge into one entry, so one undo after the edit takes back the whole edit. Anything
 * else between them (another change, an undo or a redo) closes the group, and a change that
 * touches other blocks or does more than edit text is never merged, so a group id reused
 * across blocks merges nothing out of order. A gesture's group (`GESTURE_GROUP_PREFIX`) merges
 * its consecutive changes whatever they edit, so one gesture is one undo step (ADR-0417, U1).
 *
 * ```mermaid
 * flowchart LR
 *   WRITE["A change"] -->|"its undo edits"| UNDO["Undo list"]
 *   TYPING["A change of the open group,<br/>text of the same blocks"] -->|"merged into the last entry"| UNDO
 *   WRITE -->|"clears"| REDO["Redo list"]
 *   UNDO -->|"undo: apply, keep the undo of the undo"| REDO
 *   REDO -->|"redo: apply, keep its undo"| UNDO
 * ```
 */
import {
  type BoardOperation,
  GESTURE_GROUP_PREFIX,
  type HistoryStep,
  isCommentOperation,
} from "@notorious/protocol";
import { type Expectations, NO_EXPECTATIONS } from "./undoExpectations.ts";

/**
 * How many changes back a writer can undo on one board.
 */
export const MAX_UNDO = 100;

/**
 * The most edits one merged entry keeps. A session that types past it starts a new entry, so
 * an hour of typing never grows one entry without bound.
 */
export const MAX_GROUP_OPERATIONS = 5_000;

/**
 * Where an entry stands: the change its edits were worked out at, and what the fields they set
 * back read then.
 */
export interface EntryPlace {
  /**
   * The change after which the edits apply as they are: text edits made since move them.
   */
  readonly base: number;
  readonly expectations: Expectations;
  /**
   * The group of the command that wrote other documents with this change (ADR-0404 §5), whose
   * undo and redo also step those documents' halves; null or left out for none.
   */
  readonly link?: string | null;
}

/**
 * Where a change being recorded stands, and how to move an older entry's text edits past the
 * changes between it and this one, for merging the two. `rebase` answers null when they can no
 * longer be moved, and the change then starts an entry of its own.
 */
export interface RecordPlace extends EntryPlace {
  readonly rebase: (
    operations: readonly BoardOperation[],
    base: number,
    from: number,
  ) => BoardOperation[] | null;
}

/**
 * The place of an entry recorded with none: undone as it is, as tests of the lists alone use.
 */
const NOWHERE: RecordPlace = {
  base: 0,
  expectations: NO_EXPECTATIONS,
  rebase: (operations) => [...operations],
};

/**
 * One entry: the edits that undo a change, where they stand, and the group it may still merge
 * with.
 */
export interface Entry extends EntryPlace {
  readonly operations: readonly BoardOperation[];
  /**
   * The first change the entry undoes: `base` itself, or the first of an edit session's changes
   * merged into it. Text those changes deleted is what the entry puts back (ADR-0171).
   */
  readonly from: number;
  /**
   * The group and the text blocks it edits, while later changes may merge into this entry.
   */
  readonly group: { readonly id: string; readonly blocks: string } | null;
  /**
   * What the change was, as its toast and an agent's answer name it (#1738): the title of its
   * first command, or null for a change made of raw edits. A merged entry keeps its first label,
   * and the step that undoes it hands it on to the step that redoes it.
   */
  readonly label: string | null;
  readonly link: string | null;
}

/**
 * The blocks whose text a change's undo edits touch, as one key, or null when the change does
 * anything but edit text (a title, an insertion or a deletion, or a table's cell), which is never
 * merged.
 */
export function textBlocksOf(operations: readonly BoardOperation[]): string | null {
  const blocks = new Set<string>();
  for (const operation of operations) {
    // A resize goes with the typing of a block whose size follows its text (ADR-0079).
    // Marks and lists set while typing go with the typing (ADR-0121).
    // A table's cell is typed into as a title is (#1409, ADR-0331): its edit undoes as one.
    const cell = operation.action === "tableEdit" && operation.edit.change === "cell";
    if (
      operation.action !== "title" && operation.action !== "insert" &&
      operation.action !== "delete" && operation.action !== "resize" &&
      operation.action !== "mark" && operation.action !== "list" && !cell
    ) return null;
    blocks.add(operation.id);
  }
  return blocks.size === 0 ? null : [...blocks].sort().join("\n");
}

/**
 * The blocks a change removed, read from its undo edits (each an `add` putting one back, with
 * `connect` edits for its connectors), or null for a change that did anything else.
 */
export function removedBlocksOf(operations: readonly BoardOperation[]): ReadonlySet<string> | null {
  const removed = new Set<string>();
  for (const operation of operations) {
    if (operation.action === "add") removed.add(operation.block.id);
    else if (operation.action !== "connect") return null;
  }
  return removed.size === 0 ? null : removed;
}

/**
 * True when every edit is of one of `blocks`: adds, removes or changes one, or connects one. An
 * edit of a connector alone (`disconnect`, a connector's `z`) names no block, so it is not.
 */
function onlyAbout(operations: readonly BoardOperation[], blocks: ReadonlySet<string>): boolean {
  return operations.every((operation) => {
    // A comment names no block (ADR-0192).
    if (isCommentOperation(operation)) return false;
    switch (operation.action) {
      case "add":
        return blocks.has(operation.block.id);
      case "connect":
        return [operation.from, operation.to].some((end) =>
          typeof end === "string" && blocks.has(end)
        );
      case "disconnect":
      case "startView":
      case "background":
      case "tag":
      case "tagRemove":
      case "layer":
      case "layerRemove":
        return false;
      case "z":
        return operation.item === "block" && blocks.has(operation.id);
      default:
        return blocks.has(operation.id);
    }
  });
}

/**
 * One writer's undo and redo lists on one board.
 */
export class WriterHistory {
  readonly #undo: Entry[] = [];
  readonly #redo: Entry[] = [];

  /**
   * Records a new change's undo edits. A new change ends any redo. With `group`, the change
   * merges into the last entry when that entry is of the same group, still open, and edits the
   * text of the same blocks; the merged entry undoes this change first, then the earlier ones,
   * whose text edits are first moved past whatever changed between the two.
   */
  record(
    inverse: readonly BoardOperation[],
    group: string | null = null,
    place: RecordPlace = NOWHERE,
    label: string | null = null,
  ): void {
    // A change that edits nothing has nothing to undo, and leaves an open group open.
    if (inverse.length === 0) return;
    this.#redo.length = 0;
    // A gesture's changes merge whole; only an edit session's merge by the text they edit.
    const gesture = group !== null && group.startsWith(GESTURE_GROUP_PREFIX);
    const removed = group === null || gesture ? null : removedBlocksOf(inverse);
    // An edit that removes the block it left empty, which this writer added with nothing else
    // on its history since, leaves no step: the addition and the removal cancel out (#172).
    if (removed !== null && this.#cancelsAddition(removed)) return;
    const blocks = group === null
      ? null
      : gesture
      ? GESTURE_GROUP_PREFIX
      : removed !== null
      ? [...removed].sort().join("\n")
      : textBlocksOf(inverse);
    const last = this.#undo.at(-1);
    const merges = last !== undefined && blocks !== null && last.group !== null &&
      last.group.id === group && last.group.blocks === blocks &&
      last.operations.length + inverse.length <= MAX_GROUP_OPERATIONS;
    const earlier = merges ? place.rebase(last.operations, last.base, last.from) : null;
    if (last !== undefined && earlier !== null) {
      this.#undo[this.#undo.length - 1] = {
        operations: [...inverse, ...earlier],
        base: place.base,
        from: last.from,
        expectations: new Map([...last.expectations, ...place.expectations]),
        link: last.link,
        // A removal ends the edit's entry: nothing merges into it after.
        group: removed === null ? last.group : null,
        label: last.label ?? label,
      };
      return;
    }
    this.#push(this.#undo, {
      operations: inverse,
      base: place.base,
      from: place.base,
      expectations: place.expectations,
      link: place.link ?? null,
      // A linked change is one step with its other documents' halves: nothing merges into it.
      group: group === null || blocks === null || removed !== null || (place.link ?? null) !== null
        ? null
        : { id: group, blocks },
      label,
    });
  }

  /**
   * Drops the entries on top of the undo list that are only about `removed`, down to and with the
   * one that added them, when there is one: true then, and the removal leaves no step. False, and
   * nothing dropped, when an entry about anything else comes first.
   */
  #cancelsAddition(removed: ReadonlySet<string>): boolean {
    for (let at = this.#undo.length - 1; at >= 0; at--) {
      const operations = this.#undo[at]?.operations ?? [];
      if (!onlyAbout(operations, removed)) return false;
      const undoes = new Set(
        operations.flatMap((edit) => edit.action === "remove" ? [edit.id] : []),
      );
      if ([...removed].every((id) => undoes.has(id))) {
        this.#undo.length = at;
        return true;
      }
    }
    return false;
  }

  /**
   * Names the last undo entry `label` when it has no label yet (#1738): a run's first command's
   * title, so a merged edit keeps the name of its first change.
   */
  labelLast(label: string | null): void {
    const last = this.#undo.at(-1);
    if (label === null || last === undefined || last.label !== null) return;
    this.#undo[this.#undo.length - 1] = { ...last, label };
  }

  /**
   * The next undo or redo, taken off its list, or undefined when there is nothing to take. An
   * entry taken is gone even when applying it is refused, so one change that can no longer be
   * undone (someone removed its block) never blocks the ones before it. Taking one closes any
   * open group: typing after an undo starts a new entry.
   */
  take(step: HistoryStep): Entry | undefined {
    const entry = (step === "undo" ? this.#undo : this.#redo).pop();
    this.#close();
    return entry;
  }

  /**
   * Records the undo edits of an applied undo (onto redo) or redo (onto undo), with where they
   * stand.
   */
  stepped(
    step: HistoryStep,
    inverse: readonly BoardOperation[],
    place: EntryPlace = NOWHERE,
    label: string | null = null,
  ): void {
    if (inverse.length === 0) return;
    this.#push(step === "undo" ? this.#redo : this.#undo, {
      operations: inverse,
      base: place.base,
      from: place.base,
      expectations: place.expectations,
      link: place.link ?? null,
      group: null,
      label,
    });
  }

  /**
   * How many changes can be undone and redone.
   */
  get sizes(): {
    readonly undo: number;
    readonly redo: number;
    readonly undoLabel?: string;
    readonly redoLabel?: string;
  } {
    // The labels of the steps on top, which name what Undo and Redo would take (#1738).
    const undoLabel = this.#undo.at(-1)?.label ?? null;
    const redoLabel = this.#redo.at(-1)?.label ?? null;
    return {
      undo: this.#undo.length,
      redo: this.#redo.length,
      ...(undoLabel === null ? {} : { undoLabel }),
      ...(redoLabel === null ? {} : { redoLabel }),
    };
  }

  /**
   * Closes the last undo entry's group, so nothing merges into it any more.
   */
  #close(): void {
    const last = this.#undo.at(-1);
    if (last !== undefined && last.group !== null) {
      this.#undo[this.#undo.length - 1] = { ...last, group: null };
    }
  }

  #push(list: Entry[], entry: Entry): void {
    list.push(entry);
    if (list.length > MAX_UNDO) list.shift();
  }
}
