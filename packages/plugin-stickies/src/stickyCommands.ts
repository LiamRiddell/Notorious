/**
 * @module
 * The stickies plugin's commands (#1544, ADR-0384): `board.sticky.shape` (#116), `board.sticky.size`
 * (#43) and `board.sticky.add_next` (#205), the sticky's own edits, planned against the board by
 * `stickyPlans.ts` wherever a board is planned (the board worker, the core's MCP gateway), and
 * `app.sticky.bulk` (#655), the sticky tool's Bulk mode, run by the window that shows the board.
 * Each is in the palette and in the registry the MCP gateway reads while the plugin is on. They are
 * data only, read by the core, the board worker and the page alike. A sticky is made by the
 * board's own `board.block.add`, and many at once by `board.clipboard.paste`, which stay the core's.
 */
import {
  type CommandPlugin,
  type EditCommand,
  FIELDS,
  list,
  MAX_PASTED_TEXT,
  MAX_STYLED_BLOCKS,
  object,
  oneOf,
  type Schema,
  text,
  type ViewCommand,
} from "@notorious/commands";
import { NEXT_STICKY_DIRECTIONS, STICKY_SIZE_NAMES } from "@notorious/model/blocks";
import { STICKY_SHAPES } from "@notorious/protocol";
import { planAddNextSticky, planStickyShape, planStickySize } from "./stickyPlans.ts";

/**
 * The input of `app.sticky.bulk` (#655): the ideas typed in Bulk mode, one a line.
 */
export const BULK_STICKIES_INPUT = object({
  text: text({ max: MAX_PASTED_TEXT, description: "The ideas, one a line" }),
});

/**
 * One sticky edit, planned against the board as it is before the run.
 */
function edit<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  plan: EditCommand<Input>["plan"],
): EditCommand<Input> {
  return { kind: "edit", name, title, description, effect: "write", input, plan };
}

/**
 * One view command, run by the window that shows the board.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
): ViewCommand<Input> {
  return { kind: "view", name, title, description, effect: "write", input };
}

/**
 * The sticky's own edits.
 */
const EDIT_COMMANDS: readonly EditCommand[] = [
  edit(
    "board.sticky.shape",
    "Set sticky shape",
    "Makes one sticky or many square or rectangular as one change (#116): each " +
      "keeps its height, middle, text, color and frame, and its width becomes its height (square) " +
      "or half again (rectangle). A sticky already of that shape and width is left as it is; " +
      "when nothing changes the answer's seq is null. Refused with missing for a block that is " +
      "not there, bad_block for one that is not a sticky, and locked_block or locked when a " +
      "sticky is locked in place or held by someone else.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_STYLED_BLOCKS,
        unique: true,
        description: "The stickies to reshape",
      }),
      shape: oneOf(STICKY_SHAPES, "square, or rectangle"),
    }),
    (input, board) => planStickyShape(board, input.ids, input.shape),
  ),
  edit(
    "board.sticky.size",
    "Set sticky size",
    "Sets one sticky or many to size S, M or L as one change (#43): each takes " +
      "that size for its shape (S square 200 by 200, M 300, L 400; a rectangle half again as " +
      "wide) about its middle, its text and color kept and a fixed type size scaled with it. " +
      "Blocks that are not stickies are left out; when none is, it is refused with bad_block. " +
      "A sticky already that size is left as it is; when nothing changes the answer's seq is " +
      "null. Refused with missing for a block that is not there, and locked_block or locked " +
      "when a sticky is locked in place or held by someone else.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_STYLED_BLOCKS,
        unique: true,
        description: "The stickies to size",
      }),
      size: oneOf(STICKY_SIZE_NAMES, "S, M or L"),
    }),
    (input, board) => planStickySize(board, input.ids, input.size),
  ),
  edit(
    "board.sticky.add_next",
    "Add the next sticky",
    "Adds an empty sticky beside another as one change (#205), as Tab does while a sticky is " +
      "typed in, for brainstorming fast: the same color, shape, size and type size, " +
      "20 units to its right with their tops in line, or below it with their left sides in " +
      "line, further out past any card or shape in the way (at most 50 steps). It joins the " +
      "frame under its middle. The answer names it in `created`. Refused with missing for a " +
      "block that is not there and bad_block for one that is not a sticky (Only sticky notes " +
      "can add a next sticky).",
    object({
      from: FIELDS.block,
      direction: oneOf(NEXT_STICKY_DIRECTIONS, "right, or below"),
    }),
    (input, board) => planAddNextSticky(input, board),
  ),
];

/**
 * The sticky tool's Bulk mode.
 */
const VIEW_COMMANDS: readonly ViewCommand[] = [
  view(
    "app.sticky.bulk",
    "Add stickies in bulk",
    "Adds one sticky for each non-empty line of `text`, as the sticky tool's Bulk mode does " +
      "(#655): with board.clipboard.paste and `as` lines, in the color and size chosen for the " +
      "sticky tool, in a grid of up to ten columns 20 units apart, centered on the middle of the " +
      "view or in the one frame selected, as one change; the stickies are selected. More than " +
      "5,000 lines adds nothing and says so.",
    BULK_STICKIES_INPUT,
  ),
];

/**
 * The stickies plugin's commands, as the core's registry and the page's take them.
 */
export const STICKIES_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "stickies",
  commands: Object.freeze([...EDIT_COMMANDS, ...VIEW_COMMANDS]),
});
