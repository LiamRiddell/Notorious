/**
 * @module
 *
 * The add, link, move, resize, fold and react edit commands.
 */
import { LINK_VIEWS, REACTION_EMOJI } from "@notorious/protocol";
import { blockAddDescription } from "./blockAddDescription.ts";
import { foldEdits, MAX_FOLDED_BLOCKS } from "./foldPlans.ts";
import { RESIZE_DESCRIPTION } from "./resizeDescription.ts";
import { planMove, planResize } from "./groupPlans.ts";
import { planAdd, planRetarget } from "./linkPlans.ts";
import { planLinkConvert, planResizeKept } from "./linkViewPlans.ts";
import { type EditCommand } from "./registry.ts";
import { onNamedLayer } from "./namedLayers.ts";
import { planScale, SCALE_ANCHORS } from "./textPlans.ts";
import { boolean, list, number, object, oneOf, optional } from "./schema.ts";
import {
  COLLAPSE_INPUT,
  collapseEdits,
  edit,
  FIELDS,
  MAX_STYLED_BLOCKS,
  NEW_BLOCK,
} from "./boardCommandInputs.ts";

/**
 * The add, link, move, resize, fold and react edit commands.
 */
export const EDIT_BLOCK_COMMANDS = [
  edit(
    "board.block.add",
    "Add a block",
    blockAddDescription(),
    object({ block: NEW_BLOCK }),
    (input, board, at) => planAdd(onNamedLayer(input.block, board), at),
    (input) => input.block.target === undefined ? [] : [input.block.target],
  ),
  edit(
    "board.link.retarget",
    "Change a board link's board",
    "Points a board link at another board of this vault, by its id, as one change. Refused " +
      "with bad_block for a block that is not a board link or a target that is no board id, " +
      "not_allowed for a board outside the boards you may use, no_board for a board the vault " +
      "does not hold, and self_link for this board.",
    object({ block: FIELDS.block, target: FIELDS.target }),
    (input, board, at) => planRetarget(input, board, at),
    (input) => [input.target],
  ),
  edit(
    "board.link.convert",
    "Show link cards as a card or an embed",
    "Sets how link cards are shown, as one change and one undo step (#182): `embed` makes a " +
      "card to a YouTube, Vimeo or Loom video a 16:9 embed with a play glyph, its width, left " +
      "and top kept, that plays in place when someone plays it (nothing loads from the video " +
      "site before); `card` gives it back the plain card's height. The link stays the card's " +
      "address and every export keeps it. A card already in the view is left as it is; when " +
      "nothing changes the answer's seq is null. Refused with missing for a block that is not " +
      "there, bad_block for one that is not a link card or, for embed, whose address is not a " +
      "listed video, and locked_block or locked when a card is locked in place or held by " +
      "someone else.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_STYLED_BLOCKS,
        unique: true,
        description: "The link cards to show differently",
      }),
      view: oneOf(LINK_VIEWS, "card, or embed"),
    }),
    (input, board) => planLinkConvert(board, input.ids, input.view),
  ),
  edit(
    "board.text.scale",
    "Scale a text block",
    "Scales a text block whole, as dragging its corner does: its type size times `factor`, " +
      "rounded to a tenth and held from 1 to 1,000, and its box by the same amount, keeping " +
      "`anchor` (a corner, or its center; top-left when left out) where it is, as one change. " +
      "Refused with bad_block for a block that is not a text block.",
    object({
      id: FIELDS.block,
      factor: number({ min: 0.001, max: 1000, description: "How many times larger: 2 doubles" }),
      anchor: optional(oneOf(SCALE_ANCHORS, "The point that stays where it is")),
    }),
    (input, board) => planScale({ ...input, anchor: input.anchor ?? "top-left" }, board),
  ),
  edit(
    "board.block.move",
    "Move a block",
    "Moves a block so its top left corner is at x, y. A group moves every block in it by the " +
      "same amount, and its box follows them.",
    object({ id: FIELDS.block, x: FIELDS.coordinate, y: FIELDS.coordinate }),
    (input, board) => planMove(board, input.id, input.x, input.y),
  ),
  edit(
    "board.block.resize",
    "Resize a block",
    RESIZE_DESCRIPTION,
    object({ id: FIELDS.block, w: FIELDS.size, h: FIELDS.size }),
    (input, board) =>
      planResizeKept(board, input.id, input.w) ?? planResize(board, input.id, input.w, input.h),
  ),
  edit(
    "board.block.rename",
    "Rename a block",
    "Sets a block's title.",
    object({ id: FIELDS.block, title: FIELDS.title }),
    (input) => [{ action: "title", id: input.id, title: input.title }],
  ),
  edit(
    "board.block.collapse",
    "Collapse blocks",
    "Folds blocks down to their title row for everyone, as one change and one undo step. " +
      "Nothing is removed or resized, and agents, search and export still read the whole " +
      "block. A block already collapsed is left as it is. Only a note, a table and a " +
      "frame fold. Refused with locked_block for a block locked in place, bad_block for a " +
      "block of any other kind (an image, a stroke, a shape), and with missing for a block " +
      "the board does not have; any of them refuses the whole change. board.block.expand is " +
      "its inverse.",
    COLLAPSE_INPUT,
    (input, board) => collapseEdits(input.ids, true, board),
  ),
  edit(
    "board.block.expand",
    "Expand blocks",
    "Unfolds collapsed blocks to the size they had, for everyone, as one change and one undo " +
      "step. A block already open is left as it is. Refused with locked_block for a block " +
      "locked in place, and with missing for a block the board does not have; either refuses " +
      "the whole change. board.block.collapse is its inverse.",
    COLLAPSE_INPUT,
    (input, board) => collapseEdits(input.ids, false, board),
  ),
  edit(
    "board.block.fold",
    "Fold or unfold a flow",
    "Folds blocks for everyone, as one change: a folded block stays shown and puts away the " +
      "blocks only a flow from it reaches (a connector runs from its from block to its to " +
      "block), with what they hold; a block a shown block outside the fold also feeds stays " +
      "shown, and a folded block is never put away by its own fold. With folded false it " +
      "unfolds them, showing those blocks again. Nothing is removed or moved, and agents, " +
      "search and export still read every block. Refused with invalid for folding a block no " +
      "flow leaves for another block, and with locked_block for a block locked in place. A " +
      "block already folded that way is left as it is; when nothing changes the answer's seq " +
      "is null. board.flow.read names what each fold hides.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_FOLDED_BLOCKS,
        unique: true,
        description: "The blocks to fold or unfold",
      }),
      folded: boolean("True to fold away what they lead to, false to show it again"),
    }),
    (input, board, place) => foldEdits(board, input.ids, input.folded, place.drawn),
  ),
  edit(
    "board.block.react",
    "React to a block",
    "Adds your emoji reaction to a block, or with on false takes it back. A reaction is yours " +
      "alone: the board records it under the name of whoever sends it, so no one reacts or " +
      "un-reacts for someone else, and the same person reacting with the same emoji twice " +
      "counts once. The emoji is exactly one emoji as a reader sees it (a family or a skin tone " +
      "is one; two side by side, a letter or any other text is refused with invalid). A block " +
      "holds reactions under at most 20 distinct emoji and an emoji lists at most 100 people. " +
      "Allowed on a block locked in place, since a reaction answers a block without changing " +
      "it. One change and one undo step; when nothing changes (already reacted, or nothing to " +
      "take back) the answer's seq is null.",
    object({
      id: FIELDS.block,
      emoji: REACTION_EMOJI,
      on: boolean("True to add your reaction, false to take it back"),
    }),
    (input) => [{ action: "react", id: input.id, emoji: input.emoji, on: input.on }],
  ),
] as const satisfies readonly EditCommand[];
