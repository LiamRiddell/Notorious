/**
 * @module
 *
 * The text and connector edit commands.
 */
import {
  CONNECTOR_LABELS,
  CONNECTOR_STYLE,
  CONNECTOR_WAYPOINTS,
  INLINE_MARKS,
  LIST_STYLES,
  MAX_INDENT,
  MAX_LINK,
  TEXT_LINES,
  TEXT_MARKS,
} from "@notorious/protocol";
import {
  checkNewConnection,
  CONNECTION_LIMITS_FIELD,
  CONNECTION_RULE_LIST,
} from "./connectionPlans.ts";
import { type EditCommand, newLineShape } from "./registry.ts";
import { planFormat, planFormatBlocks, planList } from "./markPlans.ts";
import { boolean, list, nullable, number, object, oneOf, optional, text, union } from "./schema.ts";
import { edit, FIELDS, MAX_REMOVED_CONNECTORS, MAX_STYLED_BLOCKS } from "./boardCommandInputs.ts";

/**
 * The text and connector edit commands.
 */
export const EDIT_TEXT_COMMANDS = [
  edit(
    "board.text.insert",
    "Insert text",
    "Inserts text into a block's body at a position. Without `marks` the text takes the marks " +
      "around it as typing does (bold typed at the end of a bold run is bold); with `marks` it " +
      "carries exactly those, counted from its own start, and none from the text around it. `lines` " +
      "gives the list format of the lines its line breaks start, line 1 being the line after its " +
      "first line break, in a kind that takes lists.",
    object({
      id: FIELDS.block,
      at: FIELDS.position,
      text: FIELDS.text,
      marks: optional(TEXT_MARKS),
      lines: optional(TEXT_LINES),
    }),
    (input) => [{ action: "insert", ...input }],
  ),
  edit(
    "board.text.format",
    "Format text",
    "Sets one mark over a run of a block's text, `from` up to `to` in UTF-16 code units, as one " +
      "change and one undo step: bold, italic, underline or strike with value true; link with a " +
      "web or mail address (a bare domain gets https://, and anything but http, https and mailto " +
      "is refused); color or highlight with a palette color's name or #rrggbb. Value null or " +
      "false takes the mark away. A sticky takes bold, italic, underline, strike and link, a " +
      "text block every mark, a shape every mark but link; a note's text is Markdown and takes " +
      "none. Bold, italic, underline, color and highlight grow over text typed at their end; " +
      "strike and link do not. Refused with invalid for an empty or reversed run, or one past " +
      "the end of the text, and bad_block for a mark the kind does not take.",
    object({
      id: FIELDS.block,
      from: FIELDS.position,
      to: FIELDS.position,
      mark: oneOf(INLINE_MARKS, "bold, italic, underline, strike, link, color or highlight"),
      value: nullable(
        union([
          boolean("True to set an on or off mark, false to take it away"),
          text({ max: MAX_LINK, description: "A link's address, or a color's name or #rrggbb" }),
        ]),
      ),
    }),
    (input, board) => planFormat(input, board),
  ),
  edit(
    "board.blocks.format",
    "Format blocks' text",
    "Sets one mark over the whole text of each of up to 10,000 blocks as one change and one " +
      "undo step, as board.text.format describes the marks and their values: what Ctrl+B does " +
      "with blocks selected. A block whose kind does not take the mark (a note), a locked " +
      "block and one with no text are left out; refused with missing for a block that is not " +
      "there and bad_block when none named takes the mark.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_STYLED_BLOCKS,
        unique: true,
        description: "The blocks whose whole text takes the mark",
      }),
      mark: oneOf(INLINE_MARKS, "bold, italic, underline, strike, link, color or highlight"),
      value: nullable(
        union([
          boolean("True to set an on or off mark, false to take it away"),
          text({ max: MAX_LINK, description: "A link's address, or a color's name or #rrggbb" }),
        ]),
      ),
    }),
    (input, board) => planFormatBlocks(input, board),
  ),
  edit(
    "board.text.list",
    "Make a list",
    "Makes every line a run of a text block's text touches, `from` to `to` with both ends " +
      "counted, a bulleted or numbered list item, or with list null plain lines again, as one " +
      "change and one undo step. `indent` sets each line's level, 0 to 4; left out, each line " +
      "keeps its own. Only a text block takes lists (bad_block for every other kind); a note " +
      "writes its lists as Markdown in its text.",
    object({
      id: FIELDS.block,
      from: FIELDS.position,
      to: FIELDS.position,
      list: nullable(oneOf(LIST_STYLES, "bullet, ordered, check or checked")),
      indent: optional(
        number({ min: 0, max: MAX_INDENT, whole: true, description: "Levels of indent, 0 to 4" }),
      ),
    }),
    (input, board) => planList(input, board),
  ),
  edit(
    "board.text.delete",
    "Delete text",
    "Deletes a run of text from a block's body.",
    object({ id: FIELDS.block, at: FIELDS.position, length: FIELDS.position }),
    (input) => [{ action: "delete", id: input.id, at: input.at, length: input.length }],
  ),
  edit(
    "board.connector.add",
    "Connect two blocks",
    "Draws a connector from one block to another, with an optional label at its middle, or " +
      "`labels` placed along it as board.connector.label describes. It draws above " +
      "every block and connector, or where its z key says. Each end attaches where its anchor " +
      "says: auto (where the line between the two blocks' middles leaves the block, the " +
      "default), the middle of the top, right, bottom or left side, or { x, y }, a point given " +
      "as fractions from 0 to 1 of the block's width and height from its top left corner. " +
      "Either end may instead be free: { x, y } in board units, a point on the board the end " +
      "stays at, which takes no anchor. Two free ends cannot be at one point. `style` sets how " +
      "it is drawn, as board.connector.style describes; a field left out reads as its default, " +
      "except its shape: a new connector is elbowed unless style.shape says otherwise. " +
      "`waypoints` bends the line through up to 64 points, as board.connector.waypoints.set " +
      "describes. " +
      "`refuse` names rules to hold it to, refused with invalid naming the first it breaks: " +
      "self (from a block to itself), repeat (the first block already has a connector to the " +
      "second) and loop (a flow already runs from the second block back to the first); " +
      "board.connector.check answers them without drawing. `limits` holds it to the most " +
      "connectors a block may have, refused with invalid like a rule: `outgoing` (the first " +
      "block already has that many connectors leaving it) and `incoming` (the second already " +
      "has that many arriving), whole numbers from 0, a side left out unlimited.",
    object({
      id: FIELDS.connector,
      from: FIELDS.end,
      to: FIELDS.end,
      label: optional(FIELDS.title),
      labels: optional(CONNECTOR_LABELS),
      z: optional(FIELDS.z),
      fromAnchor: optional(FIELDS.anchor),
      toAnchor: optional(FIELDS.anchor),
      style: optional(CONNECTOR_STYLE),
      waypoints: optional(CONNECTOR_WAYPOINTS),
      refuse: optional(CONNECTION_RULE_LIST),
      limits: optional(CONNECTION_LIMITS_FIELD),
    }),
    (input, board) => {
      const { refuse, limits, ...fields } = input;
      checkNewConnection(board, fields.from, fields.to, refuse, limits);
      const shape = newLineShape(board); // the board's own (ADR-0504); no shape stored reads straight
      return [{ action: "connect", ...fields, style: { shape, ...fields.style } }];
    },
  ),
  edit(
    "board.connectors.remove",
    "Remove connectors",
    "Removes up to 10,000 connectors as one change, one undo step bringing them all back. " +
      "Missing for a connector that does not exist, and then none is removed.",
    object({
      ids: list(FIELDS.connector, {
        min: 1,
        max: MAX_REMOVED_CONNECTORS,
        unique: true,
        description: "The connectors to remove",
      }),
    }),
    (input) => input.ids.map((id) => ({ action: "disconnect", id })),
  ),
  edit(
    "board.connector.remove",
    "Remove a connector",
    "Removes a connector between two blocks.",
    object({ id: FIELDS.connector }),
    (input) => [{ action: "disconnect", id: input.id }],
  ),
  // Find and replace across the board (#1252).
] as const satisfies readonly EditCommand[];
