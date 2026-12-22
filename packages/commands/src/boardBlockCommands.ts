/**
 * @module
 *
 * The add, link, move, resize, fold and react edit commands.
 */
import { kindNouns } from "@notorious/model/blocks";
import { LINK_VIEWS, REACTION_EMOJI } from "@notorious/protocol";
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
    `Adds ${kindNouns()} at a place on the board, optionally inside a frame. It draws above ` +
      "every block of its band (frames under everything else), or where its z key says. A " +
      "board link takes `target`, the id of the board it opens, a board of this vault other " +
      "than this one and, for an agent limited to some boards, one of them (not_allowed " +
      "otherwise); no other kind takes one. A frame may take `preset` (its format, as " +
      "board.frame.preset lists them; the size is still `w` and `h`), `contentHidden`, " +
      "`clip` and `frameOrder` (its place in the order of frames, a stacking key); no other kind " +
      "takes them. A frame's name is drawn above its top edge: leave 120 free above a frame, or " +
      "a block there hides the name. A shape, a text block or an image may take `rotation`, in " +
      "degrees clockwise about its center; no other kind turns. A shape or an image may take " +
      "`flipX` and `flipY`, true to draw it mirrored left to right or top to bottom; no other " +
      "kind flips. A shape names its outline in " +
      "`style.shape` " +
      '(rectangle unless named, such as { "shape": "rhombus" }) and holds at most 6,000 ' +
      "characters of text. A drawing needs `points`: x, y (board units from its top left " +
      "corner) and pen pressure (0 to 1) for each of 1 to 10,000 points, and draws them scaled " +
      "into its box; `style.pen` is `pen` or `highlighter`, `style.border` its ink and " +
      "`style.borderWidth` its line's width; no other kind takes points. An image needs `image`: " +
      "the asset holding its picture (`<id>.<ext>`) and the picture's width and height " +
      "in pixels; its `text` is its alt text (at most 1,000 characters) and its `title` its " +
      "caption, and no other kind takes a picture. A link card needs `href`, the web page or " +
      "email address it stands for, and keeps it; its `title` names the page. A stamp is a small " +
      "round mark placed anywhere, over a card or the empty board (48 by 48 as placed), naming " +
      "which in `style.stamp`: thumbs_up (unless named), thumbs_down, plus_one, check, cross, " +
      "heart, star, question, exclamation, or number_1 to number_9; it holds no text and never " +
      "turns, and who placed it is the block's creator. A table may " +
      "take `table`, its columns, rows and view as a read gives them (board.table.add makes " +
      "one from names and values); no other kind takes one. A Mermaid diagram (kind mermaid) " +
      "holds the Mermaid source of the diagram it draws as its `text`, at most 50,000 " +
      'characters of plain text such as "flowchart LR\\n  a --> b" (480 by 320 unless ' +
      "sized); it never turns, a read answers its source as its text, and " +
      "board.mermaid.export answers its drawing. A sticky, a text block or a shape may take " +
      "`marks` and a text block `lines`, as board.text.format and board.text.list set them, " +
      "line 0 being the first. Any block may name the `layer` it goes on (Default when left " +
      "out); a block in a frame or a group is on its holder's layer whatever it names.",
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
    (input, board) => foldEdits(board, input.ids, input.folded),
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
