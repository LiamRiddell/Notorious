/**
 * @module
 * The board link (ADR-0072, docs/features/sub-board-links.md): a card that stands for another
 * board of the vault. It holds one field of its own, `target`, the linked board's document id,
 * and nothing else: its name, its project and its preview are read from the vault when it is
 * drawn, read or exported, so a rename or a move never leaves a card stale. It resizes freely
 * down to 200 by 140 and takes the frame's fill choices from the board palette.
 *
 * It is written to JSON Canvas as a `file` node naming the linked board's own `.canvas` file, the
 * way Obsidian puts one canvas inside another, with the target under `notorious`; to Markdown as
 * a line `[Budget](Budget.md)` in a "Linked boards" file; and to CSV as a row with the board's
 * name and id. A card whose board is gone is written as what it shows ("Board not found").
 */
import { type CanvasStyle, defineBlock, type Size } from "./definition.ts";
import { canvasKind, canvasNodeStyle, exportedColor } from "./exportParts.ts";
import { type ExportedLink, type ExportLinks, isBoardId, NO_EXPORT_LINKS } from "./links.ts";
import type { Block } from "./block.ts";
import type { StyleDeclarations } from "./style.ts";

/**
 * The board link's nouns.
 */
const BOARD_LINK_NOUN = Object.freeze({
  bare: "board link",
  indefinite: "a board link",
  plural: "board links",
});

/**
 * The board link's style: a fill from the frame's choices, the board palette, a custom color or
 * none, white unless chosen (ADR-0056).
 */
const BOARD_LINK_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  fill: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: false,
    default: "white",
  },
});

/**
 * The Markdown section a board's links are written under.
 */
export const LINKED_BOARDS_SECTION = "Linked boards";

/**
 * What a card whose target is in Recently deleted says.
 */
export const DELETED_BOARD_TEXT = "This board was deleted";

/**
 * What a card whose target the vault does not hold says.
 */
export const MISSING_BOARD_TEXT = "Board not found";

/**
 * What a card whose target is outside the reader's scope says: nothing of the board, not even its
 * id.
 */
export const HIDDEN_BOARD_TEXT = "This board is not available to you";

/**
 * What a card that links to the board it is on says (only a paste can make one).
 */
export const SELF_LINK_TEXT = "Links to this board";

/**
 * What a card shows for a linked board whose name has nothing to draw.
 */
export const UNNAMED_BOARD_TEXT = "Untitled board";

/**
 * What a card's target stands for in an export: the export's answer for its target, or not found
 * for a card with none.
 */
function linkOf(block: Block, links: ExportLinks): ExportedLink {
  return block.target === undefined ? NO_EXPORT_LINKS("") : links(block.target);
}

/**
 * What a card whose board is not written says, as text: deleted with its last known name, or not
 * found with its id, for support.
 */
export function goneText(block: Block, linked: ExportedLink): string {
  if (linked.state === "hidden") return HIDDEN_BOARD_TEXT;
  if (linked.state === "deleted") {
    return linked.name === null ? DELETED_BOARD_TEXT : `${DELETED_BOARD_TEXT} (${linked.name})`;
  }
  return block.target === undefined
    ? MISSING_BOARD_TEXT
    : `${MISSING_BOARD_TEXT} (${block.target})`;
}

/**
 * Text for a Markdown link's label, with the characters that would end or break it escaped, so a
 * board named `](javascript:x)` stays a name.
 */
function markdownLabel(name: string): string {
  return name.replace(/[\\[\]<>*_`]/g, (character) => `\\${character}`);
}

/**
 * A path for a Markdown link's destination, each folder and file name percent encoded, so spaces,
 * brackets and parentheses never end the link early.
 */
function markdownDestination(path: string): string {
  return path.split("/").map((part) =>
    encodeURIComponent(part).replace(/[()]/g, (character) => character === "(" ? "%28" : "%29")
  ).join("/");
}

/**
 * What a card carries under `notorious` in JSON Canvas, and its color: its kind, its style and its
 * target, always, so an import reads it back as a board link.
 */
function canvasLook(block: Block): CanvasStyle {
  const color = exportedColor(block.style.fill);
  return {
    ...(color === undefined ? {} : { color }),
    notorious: {
      kind: "boardLink",
      style: block.style,
      ...(block.target === undefined ? {} : { target: block.target }),
    },
  };
}

/**
 * The size a board link starts at. It has no original size to go back to (board-link.md section
 * 7): the card crops its preview to any shape, so Scale to original size is not offered.
 */
const BOARD_LINK_SIZE: Size = Object.freeze({ w: 320, h: 220 });

/**
 * The board link's definition.
 */
export const BOARD_LINK = defineBlock({
  kind: "boardLink",
  noun: BOARD_LINK_NOUN,
  defaultSize: BOARD_LINK_SIZE,
  minimumSize: { w: 200, h: 140 },
  resize: "free",
  layer: "card",
  marquee: "touch",
  fields: { title: "none", body: false, collapsible: false, target: true },
  style: BOARD_LINK_STYLE,
  canContain: false,
  rotatable: false,
  flips: false,
  originalSize: () => null,
  solve: false,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "none",
    typing: "none",
    activation: "open",
    onCreate: "select",
    drawToAdd: "none",
    dots: "hover",
    handles: "all",
    kindRows: Object.freeze(["open-board", "restore-board", "change-board", "collapse"]),
    // Its header, as the link card's: the linked board's name and its actions (#1745).
    header: Object.freeze({ icon: "board" }),
  }),
  formats: {
    jsonCanvas: {
      write: (block, _results, links = NO_EXPORT_LINKS) => {
        const linked = linkOf(block, links);
        return linked.canvas === null
          ? { type: "text", text: goneText(block, linked), ...canvasLook(block) }
          : { type: "file", file: linked.canvas, ...canvasLook(block) };
      },
      // Only a node Notorious wrote names its target; a file node from another tool is a file.
      read: (node, place) => {
        const target = node.type === "link" ? undefined : node.notorious?.target;
        if (node.type === "link" || canvasKind(node, undefined) !== "boardLink") return null;
        if (!isBoardId(target)) return null;
        return {
          ...place,
          kind: "boardLink",
          target,
          ...canvasNodeStyle(node, { style: BOARD_LINK_STYLE, noun: BOARD_LINK_NOUN }),
        };
      },
    },
    markdown: {
      section: LINKED_BOARDS_SECTION,
      entry: (block, _results, links = NO_EXPORT_LINKS) => {
        const linked = linkOf(block, links);
        if (linked.name === null || linked.markdown === null) {
          return `- ${goneText(block, linked)}`;
        }
        return `- [${markdownLabel(linked.name)}](${markdownDestination(linked.markdown)})`;
      },
    },
    csv: {
      columns: ["board", "target"],
      row: (block, links = NO_EXPORT_LINKS) => {
        const linked = linkOf(block, links);
        const name = linked.name === null || linked.state === "deleted"
          ? goneText(block, linked)
          : linked.name;
        return [name, block.target ?? ""];
      },
    },
  },
});
