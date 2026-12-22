/**
 * @module
 *
 * The style, stroke, conversion, duplicate and paste edit commands.
 */
import { STICKY_COLORS, STICKY_SIZE_NAMES } from "@notorious/model/blocks";
import { DUPLICATE_DIRECTIONS, MAX_FRAGMENT_BLOCKS } from "@notorious/model/fragment";
import { BLOCK_STYLE, CONNECTOR_STYLE, STROKE_POINTS, STYLE_PATCH } from "@notorious/protocol";
import { PASTE_AS, planClipboardPaste } from "./clipboardPlans.ts";
import { MAX_PASTED_CELLS, MAX_PASTED_COLUMNS } from "./pastedCells.ts";
import { PASTE_PLACEMENT, planDuplicate, planPaste } from "./copyPlans.ts";
import { type EditCommand } from "./registry.ts";
import { boardRecognitionSource, planStrokeRecognition } from "./strokePlans.ts";
import { CONVERT_TARGETS, MAX_CONVERTED_BLOCKS, planConvert } from "./convertPlans.ts";
import { planStylePaste } from "./stylePlans.ts";
import { MAX_PASTED_HTML, MAX_PASTED_TEXT } from "./pastedText.ts";
import { anything, boolean, list, nullable, object, oneOf, optional, text } from "./schema.ts";
import {
  BOARD_POINT,
  DUPLICATE_OFFSET,
  edit,
  FIELDS,
  MAX_STYLED_BLOCKS,
} from "./boardCommandInputs.ts";

/**
 * The style, stroke, conversion, duplicate and paste edit commands.
 */
export const EDIT_STYLE_COMMANDS = [
  edit(
    "board.block.style",
    "Style blocks",
    "Changes the style of one block or many as one change: each field the patch names is set, " +
      "or reset to the kind's default with null. Fields are fill, fillOpacity, border, " +
      "borderOpacity, borderStyle, borderWidth, cornerRadius, textColor, textOpacity, " +
      "fontFamily, fontSize, textAlign, verticalAlign and shape (a shape's outline, rectangle, " +
      "circle, rhombus, the rest of the basic shapes and the flowchart shapes such as " +
      "flow_chart_decision); a color is a palette name such as light_yellow, or #rrggbb. A " +
      "sticky also takes showAuthor (true or false, false by default), which prints who last " +
      "changed its text at its bottom left, a person by name and an agent as Agent: <name>; " +
      "the author itself is kept by the server from the writer of each text change and no " +
      "command sets it. Each " +
      "kind takes its own fields (a sticky's fill is one of its 16 colors), and the whole " +
      "change is refused when any block is missing, locked or does not take a field.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_STYLED_BLOCKS,
        unique: true,
        description: "The blocks to style",
      }),
      patch: STYLE_PATCH,
    }),
    (input) => {
      // One frozen patch for every block, so the board reads and checks it once per kind.
      const style = Object.freeze(input.patch);
      return input.ids.map((id) => ({ action: "style", id, style }));
    },
  ),
  edit(
    "board.style.paste",
    "Paste style",
    "Pastes a style onto blocks as one change and one undo step (#127): each block takes the " +
      "fields of `style` its kind declares, with values it allows, and leaves the rest, so a " +
      "sticky keeps to its 16 colors and a shape's outline goes only to shapes. Give it the " +
      "style board_style_copy answered. A block that takes none of it is left as it is. " +
      "Refused with missing for a block that is not there, and locked_block or locked when one " +
      "is locked in place or held by someone else.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_STYLED_BLOCKS,
        unique: true,
        description: "The blocks to paste the style onto",
      }),
      style: BLOCK_STYLE,
    }),
    (input, board) => planStylePaste(board, input.ids, input.style),
  ),
  edit(
    "board.stroke.recognize",
    "Turn a rough stroke into a shape or a connector",
    "Smart drawing (#168): reads one pen stroke and, when it is clearly something, makes that " +
      "instead of a drawing, as one change and one undo step. `points` are x, y (board units) " +
      "and pressure (0 to 1) for each of 1 to 10,000 points. A stroke that closes on itself " +
      "becomes a rectangle, circle, triangle (a flipped one when drawn point down) or rhombus " +
      "shape in the stroke's own bounding box, in the frame under its middle; an open straight " +
      "line becomes a connector from the block under its first point to the block under its " +
      "last, each within 16 units of the block, with an arrow cap when the stroke ended in an " +
      "arrow's head; a line with neither end on a block, or both on one, is not recognized; a zigzag scribble removes every block other than a frame " +
      "that its box covers by at least half the block's area. Anything else is not recognized: " +
      "nothing is changed and the answer's seq is null, so the caller keeps the stroke as a " +
      "drawing. `replaces`, a drawing on the board, is removed in the same change when its " +
      "points are recognized (Turn into shape). Refused with locked_block when a scribble " +
      "covers a block locked in place or `replaces` names one, missing when `replaces` is no " +
      "drawing, and too_large over 50 blocks.",
    object({
      points: STROKE_POINTS,
      replaces: optional(FIELDS.block),
      style: optional(BLOCK_STYLE),
      line: optional(CONNECTOR_STYLE),
    }),
    (input, board) => planStrokeRecognition(boardRecognitionSource(board), input),
  ),
  edit(
    "board.block.convert",
    "Switch type",
    "Changes stickies, text blocks and notes into another of the three as one change (#173). " +
      "Each block keeps its id, the middle of its box, its frame, " +
      "its connectors and its text, and takes the new kind's default size; a text block becomes " +
      "auto width. A title the new kind has no row for (a text block) becomes the first line of " +
      "the text in bold. Marks the new kind does not take are taken off (a note takes none, a " +
      "sticky five), list lines become `- ` and `1. ` lines where the new kind has no lists, and " +
      "tags, a turn and a fold the new kind cannot carry are taken off. Style the new kind does " +
      "not take, a sticky's color above all, is kept on the block, so converting it back " +
      "restores it. A block already of the kind is left as it is; when nothing changes the " +
      "answer's seq is null. Refused with missing for a block that is not there, bad_block for " +
      "a frame, a shape or any other kind that does not convert, too_large when the text would " +
      "pass the new kind's limit, and locked_block or locked when a block is locked in place " +
      "or held by someone else.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_CONVERTED_BLOCKS,
        unique: true,
        description: "The stickies, text blocks and notes to convert",
      }),
      kind: oneOf(CONVERT_TARGETS, "The kind to change them into: sticky, textBlock or note"),
    }),
    (input, board) => planConvert(board, input.ids, input.kind),
  ),
  edit(
    "board.block.duplicate",
    "Duplicate blocks",
    "Copies blocks beside them as one change: each block, everything its frames hold at any " +
      "depth and every connector whose two ends are both copied, under new ids. With " +
      "`direction` the copy goes that way with a 40 unit gap; with `offset` it moves by that " +
      "much from the originals; with neither it goes right of the blocks, or left, below or " +
      "above when something is there. A top-level copy joins the frame under its new middle. " +
      "The answer names the copies of the blocks named in `created`.",
    object({
      blocks: list(FIELDS.block, {
        min: 1,
        max: MAX_FRAGMENT_BLOCKS,
        unique: true,
        description: "The blocks to duplicate",
      }),
      connectors: optional(list(FIELDS.connector, {
        max: 10_000,
        unique: true,
        description: "Selected connectors; one is copied when both its ends are",
      })),
      direction: optional(oneOf(DUPLICATE_DIRECTIONS, "Where the copy goes")),
      offset: optional(object({ x: DUPLICATE_OFFSET, y: DUPLICATE_OFFSET })),
    }),
    (input, board) => planDuplicate(input, board),
  ),
  edit(
    "board.blocks.paste",
    "Paste blocks",
    "Pastes a board fragment, as board_blocks_copy answers it, as one change: every block and " +
      "connector is added under a new id, centered on `at` or where it was copied, and its " +
      "top-level blocks go into `parent` (null for the board) or, without one, each card into " +
      "the frame under its new middle. The whole fragment is checked first (at most 5,000 " +
      "blocks and 10 MB of text, no frames in a loop); one from a newer Notorious is refused " +
      "as newer_fragment, an older one as older_fragment. New top-level blocks are in `created`.",
    object({
      fragment: anything("A fragment: { format, vault, version, origin, blocks, connectors }"),
      at: optional(BOARD_POINT),
      ...PASTE_PLACEMENT,
    }),
    (input, board) => planPaste(input, board),
  ),
  edit(
    "board.clipboard.paste",
    "Paste text",
    "Pastes what another app put on the clipboard centered on `at`, as Ctrl+V does: give " +
      "exactly one of `text`, `html`, `url` and `table`. One plain paragraph of text (no line " +
      "break, no Markdown, at most 1,000 characters) becomes a text block; other text is a note, " +
      "a leading Markdown heading its title; text that is one http or https address, or `url`, becomes a " +
      "note titled with its host in ASCII holding the address (any other scheme stays text); " +
      "`html` is read as text into Markdown (headings, lists, emphasis, links, code), every " +
      "script, style and image dropped. `asIs` pastes the text as it is. Line breaks become line " +
      "feeds, control characters other than tab are dropped and the end is trimmed; more than " +
      "1,000,000 characters is refused with too_large. The note goes into `parent` (null for the " +
      "board) or the frame under `at`. Text of nothing but spaces changes nothing. Spreadsheet " +
      "cells go in `table` (rows of cells): `as` stickies (the default) makes one sticky per " +
      "non-empty cell in the cells' rows and columns, 20 units apart, centered on `at`, and " +
      "`as` text one note holding them as a Markdown table; `text` with `as` lines makes one " +
      "sticky per non-empty line in a grid of up to ten columns. `sticky` gives the stickies a " +
      "color and a size (S, M or L), the sticky's own color at S when left out, as Bulk mode " +
      "does with the sticky tool's choice; a paste that makes one note refuses it as invalid. " +
      "More than 5,000 cells or lines, 50 rows or 100 columns is refused with too_large. The " +
      "answer names the blocks made in `created`. `embed` true makes a lone Vimeo, Loom or " +
      "YouTube address a 16:9 embed (#182), any other a plain card. A mermaid fence, or text " +
      "opening with a diagram keyword, or `as` diagram, is a Mermaid diagram (#1905).",
    object({
      text: optional(text({ max: 2 * MAX_PASTED_TEXT })),
      html: optional(text({ max: MAX_PASTED_HTML })),
      url: optional(text({ max: 8_192 })),
      table: optional(
        list(list(text({ max: MAX_PASTED_TEXT }), { max: 4 * MAX_PASTED_COLUMNS }), {
          max: MAX_PASTED_CELLS,
        }),
      ),
      as: optional(oneOf(PASTE_AS, "How to lay the paste out")),
      asIs: optional(boolean("True to paste the text as it is, never as an address")),
      embed: optional(boolean("True to make a lone YouTube, Vimeo or Loom address an embed")),
      at: BOARD_POINT,
      parent: optional(nullable(FIELDS.block)),
      sticky: optional(object({
        color: optional(oneOf(STICKY_COLORS, "One of the sixteen sticky colors")),
        size: optional(oneOf(STICKY_SIZE_NAMES, "S, M or L")),
      })),
    }),
    (input, board) => planClipboardPaste(input, board),
  ),
] as const satisfies readonly EditCommand[];
