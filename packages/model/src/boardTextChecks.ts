/**
 * @module
 *
 * The checks of a block's text, its length, depth and formats.
 */
import { hasLoneSurrogate } from "@notorious/common";
import { LoroMap } from "loro-crdt";
import { type BlockKind } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import type { Block } from "./blocks/block.ts";
import { blockDefinition } from "./blocks/registry.ts";
import { textLimitOf } from "./textLimit.ts";
import { MAX_FRAME_DEPTH, MAX_TEXT } from "./limits.ts";
import { checkLines, checkMarks, type RichTextRule, type TextFormat } from "./blocks/textMarks.ts";
import { readFormat, RICH_KEY } from "./richText.ts";
import { BoardError } from "./boardTypes.ts";

/**
 * Refuses a body longer than its kind holds (a shape's 6,000 characters, ADR-0082) with
 * `bad_text` naming the kind and its limit. The block limit, MAX_TEXT, is checked with the text.
 */
export function checkBodyLength(kind: BlockKind, length: number): void {
  const limit = textLimitOf(kind);
  if (length > limit) {
    const noun = blockDefinition(kind)?.noun.indefinite ?? "this block";
    throw new BoardError("bad_text", `${noun}'s text must be at most ${limit} characters`);
  }
}

/**
 * A new block's body: text of at most MAX_TEXT characters with no broken character, and no
 * longer than its kind holds.
 */
export function checkBodyText(kind: BlockKind, value: unknown): string {
  const text = checkText(value, "text", MAX_TEXT);
  checkBodyLength(kind, text.length);
  return text;
}

/**
 * The refusal of a frame put so deep that frames would nest past MAX_FRAME_DEPTH (#144).
 */
export function tooDeep(): BoardError {
  return new BoardError("bad_parent", `frames can be nested at most ${MAX_FRAME_DEPTH} deep`);
}

/**
 * Reads a text value of at most `max` characters, or refuses it.
 */
export function checkText(value: unknown, name: string, max: number): string {
  if (typeof value !== "string" || value.length > max) {
    throw new BoardError("bad_text", `${name} must be text of at most ${max} characters`);
  }
  if (hasLoneSurrogate(value)) {
    throw new BoardError("bad_text", `${name} holds a broken character (a lone surrogate)`);
  }
  return value;
}

/**
 * The rich text rule of a kind (ADR-0121), or undefined for a kind whose text is plain.
 */
export function richTextOf(kind: BlockKind): RichTextRule | undefined {
  return blockDefinition(kind)?.fields.richText;
}

/**
 * Refuses rich text a kind does not take, `bad_block` naming the kind and why; nothing when
 * `refusal` is null.
 */
export function refuseRichText(kind: BlockKind, refusal: string | null): void {
  if (refusal === null) return;
  const noun = blockDefinition(kind)?.noun.indefinite ?? "this block";
  throw new BoardError("bad_block", `${noun}: ${refusal}`);
}

/**
 * A text's marks and lines checked against it and its kind (ADR-0121), each value in its stored
 * form, each left out when not given. `first` says whether line 0 may be given: a new block's text
 * may, an insertion, which never changes the line it goes into, may not. Refused with `bad_block`
 * for a kind that takes no rich text and `bad_text` naming the first mark or line that does not
 * fit.
 */
export function checkFormat(
  kind: BlockKind,
  text: string,
  format: TextFormat,
  first: boolean,
): TextFormat {
  const rule = richTextOf(kind);
  const given = (format.marks?.length ?? 0) + (format.lines?.length ?? 0) > 0;
  if (rule === undefined && given) refuseRichText(kind, "it takes no rich text");
  const marks = format.marks === undefined ? undefined : checkMarks(format.marks, text, rule);
  if (marks !== undefined && !marks.ok) throw new BoardError("bad_text", marks.message);
  const lines = format.lines === undefined
    ? undefined
    : checkLines(format.lines, text, rule, first);
  if (lines !== undefined && !lines.ok) throw new BoardError("bad_text", lines.message);
  return {
    ...(marks?.ok === true ? { marks: marks.value } : {}),
    ...(lines?.ok === true ? { lines: lines.value } : {}),
  };
}

/**
 * Whether a checked format holds any mark or list.
 */
export function hasFormat(format: TextFormat): boolean {
  return (format.marks?.length ?? 0) > 0 || (format.lines?.length ?? 0) > 0;
}

/**
 * A block read from its plain value with the marks and line formats its text holds (ADR-0121),
 * read only for a kind that takes rich text and a block that has been marked.
 */
export function withFormat(
  block: Block | undefined,
  value: LoroMap,
  json: unknown,
): Block | undefined {
  if (block === undefined) return undefined;
  const rule = richTextOf(block.kind);
  // A block never marked reads as the plain text it is, without asking for its marks.
  if (rule === undefined || ownField(json, RICH_KEY) !== true) return block;
  const format = readFormat(value, rule);
  return format.marks === undefined && format.lines === undefined ? block : { ...block, ...format };
}
