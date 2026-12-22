/**
 * @module
 * The checklist command (#1742, #1740, note.md section 13): `board.text.check` turns a checklist
 * line of a note or a text block on or off. A note keeps its checklist as Markdown task lines
 * (`- [ ] item`, `- [x] item`), so the command changes the one character between the brackets; a
 * text block keeps it as the line's list format, `check` or `checked`, which the command flips.
 * Either way it is one change and one undo step, the same whether a person presses the box on the
 * card or an agent calls `board_text_check`.
 */
import type { Board } from "@notorious/model";
import { blockDefinition, checkMarkAt, lineStarts } from "@notorious/model/blocks";
import { type BoardOperation, ITEM_ID_PATTERN } from "@notorious/protocol";
import { CommandError, type EditCommand } from "./registry.ts";
import { REPLACE_COMMANDS } from "./replaceCommands.ts";
import { boolean, number, object, optional, text } from "./schema.ts";

/**
 * What `board.text.check` takes: the note or text block, the line counted from 0 and, optionally,
 * the state to put it in.
 */
export interface CheckInput {
  readonly id: string;
  readonly line: number;
  readonly checked?: boolean | undefined;
}

/**
 * The most lines a note's checklist line may be counted to.
 */
const MAX_CHECK_LINE = 1_000_000;

/**
 * The edit that checks or unchecks line `input.line` of a text block (#1740): the line's list
 * format flipped between `check` and `checked`, at the indent it has, so one change and one undo
 * step, as `board.text.list` makes. No edit when the line is already so. Refused with `invalid`
 * for a line past the text or one that is no checklist item.
 */
function planTextBlockCheck(input: CheckInput, board: Board, text: string): BoardOperation[] {
  const starts = lineStarts(text);
  const start = starts[input.line];
  if (start === undefined) throw new CommandError("invalid", "the text has no such line");
  const format = board.listFormatsOf(input.id, start, start)[0];
  const checked = format?.list === "checked";
  if (format?.list !== "check" && !checked) {
    throw new CommandError("invalid", "that line is not a checklist item");
  }
  const wanted = input.checked ?? !checked;
  if (wanted === checked) return [];
  return [{
    action: "list",
    id: input.id,
    from: start,
    to: start,
    list: wanted ? "checked" : "check",
    indent: format.indent,
  }];
}

/**
 * The edits that check or uncheck line `input.line` of a note or a text block. A note's box is
 * its one character between the brackets replaced by `x` or a space; a text block's is its line's
 * list format, `check` or `checked`. No edit when the line is already so. Refused with `missing`
 * for a block that is not there, `bad_block` for one that holds no checklist (a sticky, a shape),
 * and `invalid` for a line past the text or one that is no checklist item.
 */
export function planCheck(input: CheckInput, board: Board): BoardOperation[] {
  const words = board.wordsOf(input.id);
  if (words === undefined) throw new CommandError("missing", `no block ${input.id}`);
  const definition = blockDefinition(words.kind);
  // A text block keeps its checklist as a list format on each line (ADR-0453).
  if (definition?.fields.richText?.lists === true) {
    return planTextBlockCheck(input, board, words.text);
  }
  // Only a Solve document with no rich text, a note, keeps its checklist as Markdown task lines.
  if (definition?.solve !== true || definition.fields.richText !== undefined) {
    throw new CommandError("bad_block", "only a note or a text block holds a checklist");
  }
  const lines = words.text.split("\n");
  const line = lines[input.line];
  if (line === undefined) throw new CommandError("invalid", "the note has no such line");
  const mark = checkMarkAt(line);
  if (mark === -1) throw new CommandError("invalid", "that line is not a checklist item");
  let start = 0;
  for (let index = 0; index < input.line; index++) start += (lines[index]?.length ?? 0) + 1;
  const at = start + mark;
  const checked = line.charAt(mark) !== " ";
  const wanted = input.checked ?? !checked;
  if (wanted === checked) return [];
  return [
    { action: "delete", id: input.id, at, length: 1 },
    { action: "insert", id: input.id, at, text: wanted ? "x" : " " },
  ];
}

/**
 * The input of `board.text.check`.
 */
export const CHECK_INPUT = object({
  id: text({ max: 64, pattern: ITEM_ID_PATTERN, description: "The note or text block" }),
  line: number({
    min: 0,
    max: MAX_CHECK_LINE,
    whole: true,
    description: "The checklist line, counted from 0",
  }),
  checked: optional(boolean("True to check the line, false to uncheck it; left out, it flips")),
});

/**
 * `board.text.check`.
 */
export const CHECK_COMMAND: EditCommand<CheckInput> & { readonly name: "board.text.check" } = {
  kind: "edit",
  name: "board.text.check",
  title: "Check a checklist line",
  description:
    "Checks or unchecks one checklist line of a note, a Markdown task line (`- [ ] item` and " +
    "`- [x] item`), or of a text block, a line whose list is check or checked, as one change and " +
    "one undo step: the press on its box does the same. `line` counts from 0 in the text; " +
    "`checked` says the state to put it in, and left out the line flips. A line already in that " +
    "state changes nothing. Refused with missing for a block that is not there, bad_block for a " +
    "block that holds no checklist and invalid for a line that is not a checklist item.",
  effect: "write",
  input: CHECK_INPUT,
  plan: (input: CheckInput, board: Board): readonly BoardOperation[] => planCheck(input, board),
};

/**
 * The text commands after find and replace: replace, and check.
 */
export const TEXT_COMMANDS = [
  ...REPLACE_COMMANDS,
  CHECK_COMMAND,
] as const satisfies readonly EditCommand[];
