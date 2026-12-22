/**
 * @module
 * How `board.block.convert` plans against a board (#173, ADR-0225): each sticky, text block or
 * note named becomes the kind asked for, keeping its id, the middle of its box, its frame, its
 * connectors and its text. One `convert` edit changes the kind; the edits around it make the block
 * fit the new kind first and give it the new kind's size after.
 *
 * - A title the new kind has no row for (a text block) becomes the first line of the text, bold.
 * - Marks the new kind does not take are taken off (a note takes none, a sticky five).
 * - List lines become `- ` and `1. ` text lines where the new kind has no lists.
 * - Tags, a turn and a fold the new kind cannot carry are taken off.
 * - The box becomes the new kind's default size about the old middle; a text block is auto width.
 *
 * A block already of the kind is left out, so converting what is converted changes nothing. A
 * block that is not there is refused with `missing`, and a frame, shape or any other kind with
 * `bad_block`, naming the kind. A block locked in place, or held by someone else, is refused by
 * the board, by name. Text that would pass the new kind's limit is refused with `too_large`.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["ids, kind"] --> CHECK{"Each a sticky, text<br/>block or note?"}
 *   CHECK -->|"no"| REFUSE["Refused: missing or bad_block"]
 *   CHECK -->|"yes"| SAME{"Already that kind?"}
 *   SAME -->|"yes"| SKIP["Left out"]
 *   SAME -->|"no"| FIT["Unfold, straighten, untag, drop marks,<br/>lists to lines, title to text"]
 *   FIT --> CONVERT["convert"] --> SIZE["style reset, move, resize"]
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import { roundToHundredths } from "@notorious/common";
import type { Board } from "@notorious/model";
import {
  type Block,
  blockDefinition,
  CONVERTIBLE_KINDS,
  type ConvertibleKind,
  isConvertibleKind,
  kindProblem,
  lineStarts,
  markdownListStart,
} from "@notorious/model/blocks";
import {
  type BoardOperation,
  type LineFormat,
  MAX_INDENT,
  type TextMark,
} from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * The most blocks one conversion names.
 */
export const MAX_CONVERTED_BLOCKS = 1_000;

/**
 * The most edits one conversion plans, which a note of tens of thousands of list lines would pass.
 */
export const MAX_CONVERT_EDITS = 20_000;

/**
 * The most characters a block's body holds when its kind sets no limit of its own, the model's
 * `MAX_TEXT`, which a test keeps in step.
 */
export const DEFAULT_TEXT_LIMIT = 1_000_000;

/**
 * The text a list line starts with when the kind has no lists: three spaces for each level of
 * indent, then `- ` or its number. Numbered items count up at their level; a shallower item or a
 * plain line starts the count again, as the Markdown export numbers them.
 */
export function listLinePrefixes(
  lines: readonly LineFormat[],
): ReadonlyMap<number, string> {
  const prefixes = new Map<number, string>();
  const counts: number[] = [];
  let previous = -2;
  // Walked in order of line, once each, so a far-off line number costs nothing.
  for (const format of [...lines].sort((left, right) => left.line - right.line)) {
    if (format.line === previous) continue;
    // A plain line between two list lines starts the numbering again.
    if (format.line !== previous + 1) counts.length = 0;
    previous = format.line;
    const level = Math.min(MAX_INDENT, Math.max(0, Math.trunc(format.indent ?? 0)));
    counts.length = level + 1;
    const count = format.list === "ordered" ? (counts[level] ?? 0) + 1 : 0;
    counts[level] = count;
    prefixes.set(format.line, `${"   ".repeat(level)}${markdownListStart(format.list, count)}`);
  }
  return prefixes;
}

/**
 * The marks of `block` that its new kind does not take, each as the `mark` edit that takes it off.
 */
function unsupportedMarkEdits(block: Block, to: ConvertibleKind): BoardOperation[] {
  const rule = blockDefinition(to)?.fields.richText;
  const taken: readonly string[] = rule?.marks ?? [];
  return (block.marks ?? []).filter((mark: TextMark) => !taken.includes(mark.mark)).map((
    mark,
  ): BoardOperation => ({
    action: "mark",
    id: block.id,
    from: mark.from,
    to: mark.to,
    mark: mark.mark,
    value: null,
  }));
}

/**
 * The edits that turn a block's list lines into text lines, last line first so the positions of
 * the earlier lines stay true: each line stops being a list item and starts with its marker.
 */
function listLineEdits(block: Block): BoardOperation[] {
  const lines = block.lines ?? [];
  if (lines.length === 0) return [];
  const prefixes = listLinePrefixes(lines);
  const starts = lineStarts(block.text);
  const edits: BoardOperation[] = [];
  for (const format of [...lines].sort((left, right) => right.line - left.line)) {
    const at = starts[format.line];
    const prefix = prefixes.get(format.line);
    if (at === undefined || prefix === undefined) continue;
    edits.push({ action: "list", id: block.id, from: at, to: at, list: null });
    edits.push({ action: "insert", id: block.id, at, text: prefix, marks: [] });
  }
  return edits;
}

/**
 * The characters the text gains in becoming a kind with no lists or no title.
 */
function addedLength(block: Block, to: ConvertibleKind): number {
  const rule = blockDefinition(to)?.fields.richText;
  let added = 0;
  if (rule?.lists !== true) {
    for (const prefix of listLinePrefixes(block.lines ?? []).values()) added += prefix.length;
  }
  if (blockDefinition(to)?.fields.title === "none" && block.title !== "") {
    added += block.title.length + (block.text === "" ? 0 : 1);
  }
  return added;
}

/**
 * The edit that clears a title the new kind has no row for, which comes before the conversion.
 */
function titleClearEdits(block: Block): BoardOperation[] {
  return block.title === "" ? [] : [{ action: "title", id: block.id, title: "" }];
}

/**
 * The edit that writes a cleared title into the text as its first line, in bold, which comes after
 * the conversion because the kind it came from may take no marks.
 */
function titleLineEdits(block: Block): BoardOperation[] {
  if (block.title === "") return [];
  const text = block.text === "" ? block.title : `${block.title}\n`;
  return [{
    action: "insert",
    id: block.id,
    at: 0,
    text,
    marks: [{ from: 0, to: block.title.length, mark: "bold" }],
  }];
}

/**
 * The edits that take off what the kind `to` cannot carry: a fold, a turn and tags.
 */
function carriedEdits(block: Block, to: ConvertibleKind): BoardOperation[] {
  const target = blockDefinition(to);
  const edits: BoardOperation[] = [];
  if (block.collapsed && target?.fields.collapsible !== true) {
    edits.push({ action: "collapse", id: block.id, collapsed: false });
  }
  if (block.rotation !== undefined && block.rotation !== 0 && target?.rotatable !== true) {
    edits.push({ action: "rotate", id: block.id, rotation: 0 });
  }
  if (target?.fields.tags !== true) {
    for (const tag of block.tags ?? []) {
      edits.push({ action: "blockTag", id: block.id, tag, on: false });
    }
  }
  return edits;
}

/**
 * The edits after the kind changes: a text block is auto width and a sticky square again, and the
 * box becomes the new kind's default size about the old middle.
 */
function boxEdits(block: Block, to: ConvertibleKind): BoardOperation[] {
  const size = blockDefinition(to)?.defaultSize ?? { w: block.w, h: block.h };
  const edits: BoardOperation[] = [];
  // A field only the new kind declares starts from its default, whatever the old box had.
  const declared = blockDefinition(to)?.style ?? {};
  if (Object.hasOwn(declared, "widthMode")) {
    edits.push({ action: "style", id: block.id, style: { widthMode: null } });
  }
  if (Object.hasOwn(declared, "stickyShape")) {
    edits.push({ action: "style", id: block.id, style: { stickyShape: null } });
  }
  edits.push({
    action: "move",
    id: block.id,
    x: roundToHundredths(block.x + block.w / 2 - size.w / 2),
    y: roundToHundredths(block.y + block.h / 2 - size.h / 2),
  });
  edits.push({ action: "resize", id: block.id, w: size.w, h: size.h });
  return edits;
}

/**
 * The edits that convert one block to `to`, in the order that keeps it valid at every step.
 */
export function convertEdits(block: Block, to: ConvertibleKind): BoardOperation[] {
  // A block of a million list lines would plan two million edits before any count was made.
  if (2 * (block.lines?.length ?? 0) + (block.marks?.length ?? 0) > MAX_CONVERT_EDITS) {
    throw new CommandError(
      "too_large",
      `ids: block ${block.id} holds too much formatting to convert`,
    );
  }
  const target = blockDefinition(to);
  const limit = target?.fields.maxText ?? DEFAULT_TEXT_LIMIT;
  if (block.text.length + addedLength(block, to) > limit) {
    throw new CommandError(
      "too_large",
      `ids: the text of block ${block.id} would pass ${limit} characters as ${
        target?.noun.indefinite ?? "that kind"
      }`,
    );
  }
  const plainLists = target?.fields.richText?.lists !== true;
  return [
    ...carriedEdits(block, to),
    ...unsupportedMarkEdits(block, to),
    ...(plainLists ? listLineEdits(block) : []),
    ...(target?.fields.title === "none" ? titleClearEdits(block) : []),
    { action: "convert", id: block.id, kind: to },
    ...(target?.fields.title === "none" ? titleLineEdits(block) : []),
    ...boxEdits(block, to),
  ];
}

/**
 * The edits that convert `ids` to `kind`, one block after another, none for a block already of
 * that kind.
 */
export function planConvert(
  board: Board,
  ids: readonly string[],
  kind: ConvertibleKind,
): BoardOperation[] {
  const edits: BoardOperation[] = [];
  for (const id of ids) {
    const block = board.block(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    if (!isConvertibleKind(block.kind)) {
      throw new CommandError("bad_block", `ids: block ${id}: ${kindProblem(block.kind, kind)}`);
    }
    if (block.kind === kind) continue;
    edits.push(...convertEdits(block, kind));
    if (edits.length > MAX_CONVERT_EDITS) {
      throw new CommandError(
        "too_large",
        `ids: converting these would take over ${MAX_CONVERT_EDITS} edits`,
      );
    }
  }
  return edits;
}

/**
 * The kinds a block converts to, for a command's input and a toolbar's menu.
 */
export const CONVERT_TARGETS: readonly ConvertibleKind[] = CONVERTIBLE_KINDS;
