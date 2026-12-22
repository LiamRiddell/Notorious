/**
 * @module
 * Reading an outline (#1833, mind-map.md sections 13 and 14): a nested list, Markdown's own (a
 * dash, a star, a plus or a number and a space before each item, each level indented under the
 * one above), read by indentation alone and never run. `board.mindmap.add` makes a mind map from
 * one, and a paste of text that reads as one offers Paste as mind map (`pastedOutline`), so the
 * people who paste and the agents who add read the same list the same way. A second root, an empty
 * outline, a level skipped or a limit passed is refused by name.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["Text"] --> PARSE["parseOutline: items and levels, refused by name"]
 *   PARSE -->|"board.mindmap.add"| MAP["A whole mind map in one change"]
 *   TEXT --> PASTED["pastedOutline: a list worth offering as a map"]
 *   PASTED -->|"the paste chip"| MAP
 * ```
 */
import type { CommandCall } from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * The most items one outline holds.
 */
export const MAX_OUTLINE_NODES = 2_000;

/**
 * The deepest an outline goes: the root is level 1.
 */
export const MAX_OUTLINE_DEPTH = 32;

/**
 * The most characters one item's words hold.
 */
export const MAX_OUTLINE_WORDS = 500;

/**
 * The most characters an outline holds in all.
 */
export const MAX_OUTLINE_TEXT = 200_000;

/**
 * One item of an outline: its words, its level (the root is 1) and the index of its parent item,
 * or -1 for the root.
 */
export interface OutlineItem {
  readonly text: string;
  readonly level: number;
  readonly parent: number;
}

/**
 * The marker a list item starts with: a dash, a star, a plus or a number and a dot or a bracket,
 * then a space.
 */
const MARKER = /^(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/;

/**
 * The columns an indent is worth: a tab is four, a space one.
 */
function indentOf(line: string): number {
  let columns = 0;
  for (const character of line) {
    if (character === " ") columns += 1;
    else if (character === "\t") columns += 4;
    else break;
  }
  return columns;
}

/**
 * The items of `outline`, parent before child, in reading order. Blank lines are skipped. An item
 * sits one level under the nearest item above it that is indented less. Refused `invalid` for an
 * outline with no item, with a second root (an item as shallow as the first), with an item more than
 * one level under its parent, with words past `MAX_OUTLINE_WORDS`, with more than
 * `MAX_OUTLINE_NODES` items or deeper than `MAX_OUTLINE_DEPTH`, and `too_large` past
 * `MAX_OUTLINE_TEXT` characters.
 */
export function parseOutline(outline: string): OutlineItem[] {
  if (typeof outline !== "string") throw new CommandError("invalid", "the outline is not text");
  if (outline.length > MAX_OUTLINE_TEXT) {
    throw new CommandError("too_large", `the outline is past ${MAX_OUTLINE_TEXT} characters`);
  }
  const items: OutlineItem[] = [];
  // The indent of each open level, shallowest first.
  const open: { readonly indent: number; readonly at: number }[] = [];
  for (const line of outline.split(/\r\n|\r|\n/)) {
    const words = line.trim().replace(MARKER, "").trim();
    if (words === "") continue;
    if ([...words].length > MAX_OUTLINE_WORDS) {
      throw new CommandError("invalid", `an item is past ${MAX_OUTLINE_WORDS} characters`);
    }
    const indent = indentOf(line);
    while (open.length > 0 && (open.at(-1)?.indent ?? 0) >= indent) open.pop();
    const parent = open.at(-1)?.at ?? -1;
    const level = open.length + 1;
    if (items.length > 0 && parent === -1) {
      throw new CommandError(
        "invalid",
        "the outline has a second root: indent every item under the first",
      );
    }
    if (level > MAX_OUTLINE_DEPTH) {
      throw new CommandError("invalid", `the outline is deeper than ${MAX_OUTLINE_DEPTH} levels`);
    }
    if (items.length >= MAX_OUTLINE_NODES) {
      throw new CommandError("invalid", `the outline holds more than ${MAX_OUTLINE_NODES} items`);
    }
    open.push({ indent, at: items.length });
    items.push({ text: words, level, parent });
  }
  if (items.length === 0) throw new CommandError("invalid", "the outline has no item");
  return items;
}

/**
 * A line that starts a list item: leading space, then the marker.
 */
const ITEM_LINE = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\S/;

/**
 * The most items a pasted list is read for before it is taken as no outline: past this it is a
 * list too long to be offered a map, and the chip would only ask the page to count more lines.
 */
const MAX_PASTED_OUTLINE_LINES = 5_000;

/**
 * How many items the text holds as an outline Paste as mind map can offer, or 0 when it is none: a
 * list of one root with at least one item under it, every non-blank line a list item (so indented
 * prose and a heading with a list are not offered), within the outline's limits. Text that is
 * refused by `parseOutline`, however it is refused, is no outline here and never throws.
 */
export function pastedOutline(text: unknown): number {
  if (typeof text !== "string" || text.length > MAX_OUTLINE_TEXT) return 0;
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > MAX_PASTED_OUTLINE_LINES) return 0;
  const written = lines.filter((line) => line.trim() !== "");
  if (written.length < 2 || !written.every((line) => ITEM_LINE.test(line))) return 0;
  try {
    const items = parseOutline(text);
    return items.length >= 2 && items.some((item) => item.level >= 2) ? items.length : 0;
  } catch (error) {
    if (error instanceof CommandError) return 0;
    throw error;
  }
}

/**
 * The size of a mind map's root, which `board.mindmap.add` places by its top left corner.
 */
const ROOT_SIZE = Object.freeze({ w: 160, h: 56 });

/**
 * Where the pasted note sat: the point it was centered on.
 */
export interface MindMapPastePlace {
  readonly at: { readonly x: number; readonly y: number };
}

/**
 * The calls that replace the note blocks `pasted` with the map `outline` makes, its root centered
 * where the note was: the removals, then `board.mindmap.add`, which one request takes as one change
 * (Paste as mind map, #1833). The outline is the command's input, read as plain text there.
 */
export function mindMapPasteCalls(
  pasted: readonly string[],
  outline: string,
  place: MindMapPastePlace,
): CommandCall[] {
  return [
    ...pasted.map((id) => ({ command: "board.block.remove", input: { id } })),
    {
      command: "board.mindmap.add",
      input: {
        outline,
        x: Math.round(place.at.x - ROOT_SIZE.w / 2),
        y: Math.round(place.at.y - ROOT_SIZE.h / 2),
      },
    },
  ];
}
