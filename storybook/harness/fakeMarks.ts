/**
 * @module
 * The fake board's rich text (#170, ADR-0121), as the board keeps it: typing moves a block's marks
 * the way the board's Loro marks move (an insertion naming its marks carries exactly those), a
 * deletion takes its run's marks with it, and `board.text.format` and `board.blocks.format` set
 * or take away one mark, refused as the board refuses them. The moving is the model's own
 * (`marksAfterInsert`, `marksAfterDelete`, `marksAfterFormat`), which its tests hold to the board.
 * A text block's list lines move the same way (`linesAfterInsert`, `linesAfterDelete`), and
 * `board.text.list` sets them as the board does (`linesAfterList`).
 */
import type { SceneBlock } from "@notorious/canvas";
import {
  blockDefinition,
  checkMarkAt,
  isInlineMark,
  isListStyle,
  type LineFormat,
  linesAfterDelete,
  linesAfterInsert,
  linesAfterList,
  lineStarts,
  markRefusal,
  marksAfterDelete,
  marksAfterFormat,
  marksAfterInsert,
  storedMarkValue,
  type TextMark,
} from "@notorious/model/blocks";
import { MAX_INDENT, TEXT_LINES, TEXT_MARKS } from "@notorious/protocol";
import { check } from "@notorious/validation";

/**
 * A block with its marks set to `marks`, left out when there are none.
 */
function withMarks(block: SceneBlock, marks: readonly TextMark[]): SceneBlock {
  const { marks: _marks, ...rest } = block;
  return marks.length === 0 ? rest : { ...rest, marks };
}

/**
 * A block's marks once `length` characters are inserted at `at`, with exactly `named` over them
 * when the insertion names its marks (read as the board reads them, refused otherwise).
 */
export function insertedMarks(
  block: SceneBlock,
  at: number,
  length: number,
  named: unknown,
): SceneBlock | string {
  if (named === undefined) {
    return withMarks(block, marksAfterInsert(block.marks ?? [], at, length));
  }
  const read = check(TEXT_MARKS, named);
  if (!read.ok || blockDefinition(block.kind)?.fields.richText === undefined) {
    return "not marks the block takes";
  }
  return withMarks(
    block,
    marksAfterInsert(block.marks ?? [], at, length, read.value),
  );
}

/**
 * A block's marks once `length` characters are deleted from `at`.
 */
export function deletedMarks(
  block: SceneBlock,
  at: number,
  length: number,
): SceneBlock {
  return withMarks(block, marksAfterDelete(block.marks ?? [], at, length));
}

/**
 * A block with one mark set over `from` up to `to`, or taken away with a null or false value, or
 * why the board refuses it: a mark its kind does not take, a run outside its text, a value the
 * mark does not hold.
 */
export function formattedText(
  block: SceneBlock,
  from: unknown,
  to: unknown,
  mark: unknown,
  value: unknown,
): SceneBlock | string {
  // Refuse a mark that does not exist or that this block's kind does not take.
  if (!isInlineMark(mark)) return "no such mark";
  const refused = markRefusal(
    blockDefinition(block.kind)?.fields.richText,
    mark,
  );
  if (refused !== null) return "bad_block";
  if (
    typeof from !== "number" || typeof to !== "number" || from < 0 ||
    to > block.text.length
  ) {
    return "not a run of the text";
  }
  if (from >= to) return "an empty run";
  // A null or false value clears the mark over the run; anything else must be a valid value.
  if (value === null || value === false) {
    return withMarks(
      block,
      marksAfterFormat(block.marks ?? [], from, to, mark, null),
    );
  }
  const stored = storedMarkValue(mark, value);
  if (!stored.ok) return stored.message;
  return withMarks(
    block,
    marksAfterFormat(block.marks ?? [], from, to, mark, stored.value),
  );
}

/**
 * A block with one mark over its whole text, as `board.blocks.format` sets it; the block as it
 * is when its kind does not take the mark, it is locked or it holds no text.
 */
export function formattedWhole(
  block: SceneBlock,
  mark: unknown,
  value: unknown,
): SceneBlock | string {
  if (!isInlineMark(mark)) return "no such mark";
  const takes = markRefusal(blockDefinition(block.kind)?.fields.richText, mark) === null;
  if (!takes || block.locked || block.text.length === 0) return block;
  return formattedText(block, 0, block.text.length, mark, value);
}

/**
 * A block with line `input.line` of its text checked or unchecked, as `board.text.check` does
 * (#1742, #1740): a note's task line has the one character between its brackets set, a text
 * block's checklist line is flipped between its `check` and `checked` lists. Why the board refuses
 * otherwise: a block with no checklist, a line that is no checklist item.
 */
export function checkedText(
  block: SceneBlock,
  input: Readonly<Record<string, unknown>>,
): SceneBlock | string {
  const { line, checked } = input;
  if (typeof line !== "number" || !Number.isInteger(line) || line < 0) return "not a line";
  if (checked !== undefined && typeof checked !== "boolean") return "not a state";
  const definition = blockDefinition(block.kind);
  if (definition?.fields.richText?.lists === true) {
    const start = lineStarts(block.text)[line];
    const format = block.lines?.find((entry) => entry.line === line);
    if (start === undefined || (format?.list !== "check" && format?.list !== "checked")) {
      return "that line is not a checklist item";
    }
    const wanted = checked ?? format.list === "check";
    if (wanted === (format.list === "checked")) return block;
    const list = wanted ? "checked" : "check";
    return listedText(block, { from: start, to: start, list, indent: format.indent ?? 0 });
  }
  if (definition?.solve !== true) return "bad_block";
  const rows = block.text.split("\n");
  const row = rows[line];
  const mark = row === undefined ? -1 : checkMarkAt(row);
  if (row === undefined || mark === -1) return "that line is not a checklist item";
  const wanted = checked ?? row.charAt(mark) === " ";
  rows[line] = row.slice(0, mark) + (wanted ? "x" : " ") + row.slice(mark + 1);
  return { ...block, text: rows.join("\n") };
}

/**
 * The edit of the text command that sets or checks list lines, by its name, on a block: for
 * `board.text.list` or `board.text.check` with `input`; undefined for any other command.
 */
export function textListEdit(
  command: string,
  input: Readonly<Record<string, unknown>>,
): ((block: SceneBlock) => SceneBlock | string) | undefined {
  if (command === "board.text.list") return (block) => listedText(block, input);
  if (command === "board.text.check") return (block) => checkedText(block, input);
  return undefined;
}

/**
 * A block with its list lines set to `lines`, left out when there are none.
 */
function withLines(
  block: SceneBlock,
  lines: readonly LineFormat[],
): SceneBlock {
  const { lines: _lines, ...rest } = block;
  return lines.length === 0 ? rest : { ...rest, lines };
}

/**
 * A block's list lines once `inserted` is put in at `at` of its text, the lines its line breaks
 * start taking exactly `named` (read as the board reads them, refused otherwise).
 */
export function insertedLines(
  block: SceneBlock,
  at: number,
  inserted: string,
  named: unknown,
): SceneBlock | string {
  const read = check(TEXT_LINES, named ?? []);
  if (!read.ok) return "not lines the block takes";
  if (
    read.value.length > 0 &&
    blockDefinition(block.kind)?.fields.richText?.lists !== true
  ) {
    return "not lines the block takes";
  }
  if ((block.lines ?? []).length === 0 && read.value.length === 0) return block;
  return withLines(
    block,
    linesAfterInsert(block.lines ?? [], block.text, at, inserted, read.value),
  );
}

/**
 * A block's list lines once `length` characters are deleted from `at` of its text.
 */
export function deletedLines(
  block: SceneBlock,
  at: number,
  length: number,
): SceneBlock {
  if ((block.lines ?? []).length === 0) return block;
  return withLines(
    block,
    linesAfterDelete(block.lines ?? [], block.text, at, length),
  );
}

/**
 * A block with the lines `from` up to `to` of its text made `list` items (at `indent`, or each at
 * its own), or plain with a null list, as `board.text.list` does; why the board refuses
 * otherwise: a kind that takes no lists, a run outside its text, an indent out of range.
 */
export function listedText(
  block: SceneBlock,
  input: Readonly<Record<string, unknown>>,
): SceneBlock | string {
  const { from, to, list, indent } = input;
  if (blockDefinition(block.kind)?.fields.richText?.lists !== true) {
    return "bad_block";
  }
  if (
    typeof from !== "number" || typeof to !== "number" || from < 0 ||
    to > block.text.length
  ) {
    return "not a run of the text";
  }
  if (list !== null && !isListStyle(list)) return "a list is bullet, ordered, check or checked";
  if (
    indent !== undefined &&
    (typeof indent !== "number" || !Number.isInteger(indent) || indent < 0 ||
      indent > MAX_INDENT)
  ) {
    return "not an indent";
  }
  const level = typeof indent === "number" ? indent : undefined;
  return withLines(
    block,
    linesAfterList(block.lines ?? [], block.text, from, to, list, level),
  );
}
