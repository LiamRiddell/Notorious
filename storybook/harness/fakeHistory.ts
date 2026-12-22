/**
 * @module
 * The fake board's undo history, kept as the core keeps the person's (docs/architecture/
 * mcp.md, Undo): each change keeps the blocks it changed as they were before it, and the
 * changes of one edit session that only edit the text of the same blocks merge into one entry,
 * so one undo after an edit takes back the whole edit, as the collaboration server does with
 * a run's `group`.
 */
import type { SceneBlock, SceneConnector } from "@notorious/canvas";

/**
 * The connectors a change changed, each as it was before it, or undefined for one it added.
 */
export type ConnectorsBefore = ReadonlyMap<string, SceneConnector | undefined>;

/**
 * No connectors changed.
 */
const NO_LINES: ConnectorsBefore = new Map();

/**
 * One change as the history keeps it: each block it changed as it was before (undefined for a
 * block it added), and the group it may still merge with.
 */
export interface FakeHistoryEntry {
  readonly before: ReadonlyMap<string, SceneBlock | undefined>;
  readonly merge: { readonly group: string; readonly blocks: string } | null;
  /**
   * The connectors it changed as they were before it (#44).
   */
  readonly lines: ConnectorsBefore;
}

/**
 * The most changes the fake board keeps to undo, as the core does.
 */
export const FAKE_MAX_UNDO = 100;

/**
 * The fake board's undo and redo lists.
 */
export class FakeHistory {
  readonly #undo: FakeHistoryEntry[] = [];
  readonly #redo: FakeHistoryEntry[] = [];

  /**
   * Keeps a change: the blocks it changed as they were before it. A change of `group` that only
   * edits text merges into the last entry of the same group and blocks, which already holds
   * those blocks as they were before the edit began. A change of `group` that only removes
   * blocks (`removal`, an edit leaving a text block empty, #172) cancels the entries about those
   * blocks down to the one that added them, as the core does, or else ends the edit's entry,
   * which already puts them back as they were before the edit.
   */
  record(
    before: ReadonlyMap<string, SceneBlock | undefined>,
    group: string | null,
    textOnly: boolean,
    lines: ConnectorsBefore = NO_LINES,
    removal = false,
  ): void {
    if (before.size === 0 && lines.size === 0) return;
    this.#redo.length = 0;
    const blocks = [...before.keys()].sort().join("\n");
    const last = this.#undo.at(-1);
    if (group !== null && removal && lines.size === 0) {
      if (this.#cancelsAddition(before)) return;
      if (last?.merge?.group === group && last.merge.blocks === blocks) {
        this.#undo[this.#undo.length - 1] = { ...last, merge: null };
        return;
      }
    }
    const merge = group !== null && textOnly ? { group, blocks } : null;
    if (
      merge !== null && last?.merge?.group === group &&
      last.merge.blocks === blocks
    ) return;
    this.#undo.push({ before, merge, lines });
    if (this.#undo.length > FAKE_MAX_UNDO) this.#undo.shift();
  }

  /**
   * Drops the entries on top that are only about the removed blocks, down to and with the one
   * that added them, when there is one: true then.
   */
  #cancelsAddition(
    removed: ReadonlyMap<string, SceneBlock | undefined>,
  ): boolean {
    for (let at = this.#undo.length - 1; at >= 0; at--) {
      const entry = this.#undo[at];
      if (entry === undefined) return false;
      if (![...entry.before.keys()].every((id) => removed.has(id))) {
        return false;
      }
      const added = (id: string) => entry.before.has(id) && entry.before.get(id) === undefined;
      if ([...removed.keys()].every(added)) {
        this.#undo.length = at;
        return true;
      }
    }
    return false;
  }

  /**
   * The next change to undo or redo, taken off its list; the entry under it no longer merges.
   */
  take(step: "undo" | "redo"): FakeHistoryEntry | undefined {
    const entry = (step === "undo" ? this.#undo : this.#redo).pop();
    const last = this.#undo.at(-1);
    if (last !== undefined && last.merge !== null) {
      this.#undo[this.#undo.length - 1] = { ...last, merge: null };
    }
    return entry;
  }

  /**
   * Keeps what an undo or a redo changed, so the other way can take it back.
   */
  stepped(
    step: "undo" | "redo",
    before: ReadonlyMap<string, SceneBlock | undefined>,
    lines: ConnectorsBefore = NO_LINES,
  ): void {
    (step === "undo" ? this.#redo : this.#undo).push({
      before,
      merge: null,
      lines,
    });
  }

  /**
   * How many changes can be undone and redone.
   */
  get sizes(): { readonly undo: number; readonly redo: number } {
    return { undo: this.#undo.length, redo: this.#redo.length };
  }
}
