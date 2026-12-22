/**
 * @module
 *
 * The rich text verbs (#170, ADR-0121): `board.text.format` sets one mark over a run of a block's
 * text, and `board.text.list` makes the lines a run touches list items. Each is one edit, so one
 * change and one undo step, and the board works out its undo from the marks and lines as they were.
 * A plan is made against the board before the run it is part of, while typing sent in the same run
 * may still lengthen the text, so the run is checked against the text where the edit is applied;
 * here only what the input says on its own is checked: a run that marks something, a mark the kind
 * takes and a value the mark holds, a link read into the address it is stored as.
 */
import type { Board } from "@notorious/model";
import {
  blockDefinition,
  type InlineMark,
  type ListStyle,
  markRefusal,
  storedMarkValue,
} from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * What `board.text.format` takes: the block, the run, the mark and its value.
 */
export interface FormatInput {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly mark: InlineMark;
  readonly value: boolean | string | null;
}

/**
 * What `board.text.list` takes: the block, the run whose lines change, the list and the indent.
 */
export interface ListInput {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly list: ListStyle | null;
  readonly indent?: number;
}

/**
 * The noun of a block's kind, for a refusal.
 */
function nounOf(board: Board, id: string): string {
  return blockDefinition(board.kindOf(id))?.noun.indefinite ?? "this block";
}

/**
 * The edit that sets or takes away one mark: refused with `invalid` for a run that marks nothing
 * (empty or reversed) or a value the mark does not hold, the message saying why (a link outside
 * the web and mail is "Only web and mail links are allowed"), and with `bad_block` for a kind that
 * does not take the mark. A block not on the board yet is left to the board's own check.
 */
export function planFormat(input: FormatInput, board: Board): BoardOperation[] {
  const { id, from, to, mark } = input;
  if (from >= to) {
    throw new CommandError(
      "invalid",
      "from must come before to: an empty or reversed run marks nothing",
    );
  }
  const kind = board.kindOf(id);
  const refused = kind === undefined
    ? null
    : markRefusal(blockDefinition(kind)?.fields.richText, mark);
  if (refused !== null) throw new CommandError("bad_block", `${nounOf(board, id)}: ${refused}`);
  if (input.value === null || input.value === false) {
    return [{ action: "mark", id, from, to, mark, value: null }];
  }
  const value = storedMarkValue(mark, input.value);
  if (!value.ok) throw new CommandError("invalid", value.message);
  return [{ action: "mark", id, from, to, mark, value: value.value }];
}

/**
 * The edit that makes the lines a run touches list items, or plain lines with a null list:
 * refused with `invalid` for a reversed run and `bad_block` for a kind that takes no lists.
 */
export function planList(input: ListInput, board: Board): BoardOperation[] {
  const { id, from, to, list } = input;
  if (from > to) throw new CommandError("invalid", "from must not come after to");
  const kind = board.kindOf(id);
  if (kind !== undefined && blockDefinition(kind)?.fields.richText?.lists !== true) {
    throw new CommandError("bad_block", `${nounOf(board, id)}: it takes no lists`);
  }
  return [{
    action: "list",
    id,
    from,
    to,
    list,
    ...(input.indent === undefined ? {} : { indent: input.indent }),
  }];
}

/**
 * What `board.blocks.format` takes: the blocks, the mark and its value.
 */
export interface FormatBlocksInput {
  readonly ids: readonly string[];
  readonly mark: InlineMark;
  readonly value: boolean | string | null;
}

/**
 * The edits that set one mark over the whole text of each named block whose kind takes it (#170),
 * as Ctrl+B with blocks selected does: a block of another kind, a locked one and one with no text
 * are left out, so a mixed selection marks what it can. Refused with `missing` for a block that is
 * not there, `bad_block` when no block named takes the mark, and `invalid` for a value the mark
 * does not hold.
 */
export function planFormatBlocks(input: FormatBlocksInput, board: Board): BoardOperation[] {
  const { mark } = input;
  const value = input.value === null || input.value === false
    ? null
    : storedMarkValue(mark, input.value);
  if (value !== null && !value.ok) throw new CommandError("invalid", value.message);
  const edits: BoardOperation[] = [];
  for (const id of input.ids) {
    const kind = board.kindOf(id);
    if (kind === undefined) throw new CommandError("missing", `no block ${id}`);
    const takes = markRefusal(blockDefinition(kind)?.fields.richText, mark) === null;
    const length = board.textLength(id);
    if (!takes || length <= 0 || board.isLocked(id) === true) continue;
    edits.push({ action: "mark", id, from: 0, to: length, mark, value: value?.value ?? null });
  }
  if (edits.length === 0) {
    throw new CommandError("bad_block", `no block named takes ${mark} over text it holds`);
  }
  return edits;
}
