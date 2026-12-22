/**
 * @module
 * What a replace changes in one block or connector (#1252): the edits that put the replacement
 * where the words are, and nothing else. Each function reads one item and answers null when none
 * of its words match, so most of a large board costs one text scan each, or `tooLong` when the
 * result would not fit what the item holds, in which case the whole item is left as it is.
 *
 * - A note's, a sticky's, a text block's and a shape's text is changed by character edits, from
 *   the end of the text to the start so every position stays right. The replacement goes in
 *   after the words and the words are then deleted, so it takes the look of the words it
 *   replaces (a bold word stays bold).
 * - A heading, a sticky's title, a frame's name and a table's title are set whole.
 * - A connector's labels are set label by label.
 * - A table's column names and the cells of its text and person columns are set part by part;
 *   cells of numbers, dates, choices and links hold values a replace could break, so they are left.
 *   A table that would pass what it holds is left whole.
 *
 * ```mermaid
 * flowchart LR
 *   ITEM["A block, a connector or a table"] --> SCAN["occurrences: the spans of the words"]
 *   SCAN -->|"none"| NULL["null: not a match"]
 *   SCAN -->|"some"| FIT{"Fits what the item holds?"}
 *   FIT -->|"no"| LONG["tooLong"]
 *   FIT -->|"yes"| EDITS["insert and delete, title, label or tableEdit edits"]
 * ```
 */
import {
  type Block,
  blockDefinition,
  labelsOf,
  MAX_LABEL_TEXT,
  rowCell,
  tableOf,
  typedCell,
} from "@notorious/model/blocks";
import { MAX_TEXT, textLimitOf } from "@notorious/model/limits";
import type { Connector } from "@notorious/model";
import {
  type BoardOperation,
  MAX_CELL_TEXT,
  MAX_COLUMN_NAME,
  MAX_TABLE_TEXT,
  MAX_TITLE,
  type TableColumn,
} from "@notorious/protocol";
import { type MatchOptions, occurrences, replaced, type Span } from "./replaceMatches.ts";

/**
 * What a replace does to one item.
 */
export interface Change {
  /**
   * How many times the words were replaced in the item.
   */
  readonly occurrences: number;
  /**
   * The edits that make the change, in the order they are applied.
   */
  readonly operations: readonly BoardOperation[];
}

/**
 * An item the replacement would make longer than it can hold.
 */
export const TOO_LONG = Symbol("tooLong");

/**
 * What a replace reads for every item: the words as the scan reads them, the replacement, and
 * the options.
 */
export interface ReplaceWords {
  readonly words: string;
  readonly replacement: string;
  readonly options: MatchOptions;
  /**
   * How many more occurrences this item may change, used up as its fields are read: all of them
   * for a replace of everything, one for a replace of the first match.
   */
  readonly budget: { left: number };
}

/**
 * The spans in `text` that are worth replacing: the matches whose text is not already the
 * replacement, so running a replace twice changes nothing the second time.
 */
function spansIn(text: string, found: ReplaceWords): Span[] {
  if (text === "" || found.budget.left <= 0) return [];
  const spans = occurrences(text, found.words, found.options).filter((span) =>
    text.slice(span.at, span.at + span.length) !== found.replacement
  ).slice(0, found.budget.left);
  found.budget.left -= spans.length;
  return spans;
}

/**
 * How much longer `text` becomes when each of `spans` is replaced.
 */
function grownBy(spans: readonly Span[], found: ReplaceWords): number {
  return spans.reduce((total, span) => total + found.replacement.length - span.length, 0);
}

/**
 * The character edits that replace `spans` of block `id`'s text, last span first.
 */
function textEdits(id: string, spans: readonly Span[], replacement: string): BoardOperation[] {
  const edits: BoardOperation[] = [];
  for (const span of spans.toReversed()) {
    if (replacement !== "") {
      edits.push({ action: "insert", id, at: span.at + span.length, text: replacement });
    }
    edits.push({ action: "delete", id, at: span.at, length: span.length });
  }
  return edits;
}

/**
 * The most characters a block's text may hold, for its kind.
 */
function textRoom(block: Pick<Block, "kind">): number {
  return Math.min(MAX_TEXT, textLimitOf(block.kind));
}

/**
 * The change to a note, sticky, text block, shape or frame: its text and its title, whichever
 * its kind has and holds the words. Null when neither does.
 */
export function blockChange(
  block: Pick<Block, "id" | "kind" | "title" | "text">,
  found: ReplaceWords,
): Change | typeof TOO_LONG | null {
  const fields = blockDefinition(block.kind)?.fields;
  if (fields === undefined) return null;
  const text = fields.body ? spansIn(block.text, found) : [];
  const title = fields.title !== "none" ? spansIn(block.title, found) : [];
  if (text.length === 0 && title.length === 0) return null;
  if (block.text.length + grownBy(text, found) > textRoom(block)) return TOO_LONG;
  if (block.title.length + grownBy(title, found) > MAX_TITLE) return TOO_LONG;
  const operations = textEdits(block.id, text, found.replacement);
  if (title.length > 0) {
    const next = replaced(block.title, title, found.replacement);
    operations.push({ action: "title", id: block.id, title: next });
  }
  return { occurrences: text.length + title.length, operations };
}

/**
 * The change to a connector: each of its labels that holds the words, set to its new text. A
 * label the replacement empties is removed, as an empty label text removes it everywhere.
 */
export function connectorChange(
  connector: Connector,
  found: ReplaceWords,
): Change | typeof TOO_LONG | null {
  const operations: BoardOperation[] = [];
  let count = 0;
  for (const label of labelsOf(connector)) {
    const spans = spansIn(label.text, found);
    if (spans.length === 0) continue;
    if (label.text.length + grownBy(spans, found) > MAX_LABEL_TEXT) return TOO_LONG;
    count += spans.length;
    const text = replaced(label.text, spans, found.replacement);
    operations.push({ action: "label", id: connector.id, label: label.id, text });
  }
  return count === 0 ? null : { occurrences: count, operations };
}

/**
 * Whether a column's cells are text a replace may rewrite: a column of text or of people's names.
 */
function rewritable(column: TableColumn): boolean {
  return column.type === "text" || column.type === "person";
}

/**
 * The change to a table's cells: each cell of a rewritable column that holds the words, set to
 * its new text. Null when none does; TOO_LONG when a cell, or the cells together, would pass what
 * the table holds, or when a person's name would no longer read as one.
 */
function cellChange(
  block: Block,
  found: ReplaceWords,
): { readonly count: number; readonly operations: BoardOperation[] } | typeof TOO_LONG | null {
  const table = tableOf(block);
  const operations: BoardOperation[] = [];
  let count = 0;
  let growth = 0;
  for (const column of table.columns.filter(rewritable)) {
    for (const row of table.rows) {
      const value = rowCell(row, column.id);
      const spans = spansIn(value, found);
      if (spans.length === 0) continue;
      const next = replaced(value, spans, found.replacement);
      if (next.length > MAX_CELL_TEXT || typedCell(column, next) !== next) return TOO_LONG;
      count += spans.length;
      growth += next.length - value.length;
      const edit = { change: "cell", row: row.id, column: column.id, value: next } as const;
      operations.push({ action: "tableEdit", id: block.id, edit });
    }
  }
  if (count === 0) return null;
  const held = table.rows.reduce(
    (total, row) => total + Object.values(row.cells).reduce((sum, cell) => sum + cell.length, 0),
    0,
  );
  return held + growth > MAX_TABLE_TEXT ? TOO_LONG : { count, operations };
}

/**
 * The change to a table's column names: each name that holds the words, set whole. The column
 * is sent as it is with its new name.
 */
function nameChange(
  block: Block,
  found: ReplaceWords,
): { readonly count: number; readonly operations: BoardOperation[] } | typeof TOO_LONG | null {
  const operations: BoardOperation[] = [];
  let count = 0;
  for (const column of tableOf(block).columns) {
    const spans = spansIn(column.name, found);
    if (spans.length === 0) continue;
    const name = replaced(column.name, spans, found.replacement);
    if (name.length > MAX_COLUMN_NAME) return TOO_LONG;
    count += spans.length;
    const { choices, ...rest } = column;
    const renamed = {
      ...rest,
      name,
      ...(choices === undefined ? {} : { choices: choices.map((choice) => ({ ...choice })) }),
    };
    operations.push({
      action: "tableEdit",
      id: block.id,
      edit: { change: "column", column: renamed },
    });
  }
  return count === 0 ? null : { count, operations };
}

/**
 * The change to a table: its title, its column names and its cells, whichever hold the words.
 */
export function tableChange(
  block: Block,
  found: ReplaceWords,
): Change | typeof TOO_LONG | null {
  const title = spansIn(block.title, found);
  if (block.title.length + grownBy(title, found) > MAX_TITLE) return TOO_LONG;
  const names = nameChange(block, found);
  const cells = cellChange(block, found);
  if (names === TOO_LONG || cells === TOO_LONG) return TOO_LONG;
  const parts = [names, cells].filter((part) => part !== null);
  const operations: BoardOperation[] = title.length === 0 ? [] : [{
    action: "title",
    id: block.id,
    title: replaced(block.title, title, found.replacement),
  }];
  for (const part of parts) operations.push(...part.operations);
  const count = title.length + parts.reduce((total, part) => total + part.count, 0);
  return count === 0 ? null : { occurrences: count, operations };
}
