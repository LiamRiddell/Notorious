/**
 * @module
 * The arranging plugin's edits (#89, #163, #187, #551, #554): `board.block.arrange` restacks
 * blocks and connectors, `board.block.align`, `.distribute` and `.tidy` line blocks up, space
 * them evenly and lay them out as a grid, `board.block.layout` lays them out by their connectors
 * or by size, `board.block.separate` moves overlapping blocks apart and `board.block.flip`
 * mirrors them. Each plans against the board wherever a board is planned (the board worker, the
 * core's MCP gateway), and is in the palette and the tool list while the plugin is on (ADR-0364).
 */
import {
  boardFitSource,
  boolean,
  type EditCommand,
  FIELDS,
  list,
  MAX_LAYOUT_BLOCKS,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  withMembers,
} from "@notorious/commands";
import { ARRANGE_TARGETS, MAX_ARRANGED } from "@notorious/model/blocks";
import { FLIP_AXIS } from "@notorious/protocol";
import {
  ALIGN_EDGES,
  DISTRIBUTE_AXES,
  planAlign,
  planDistribute,
  planTidy,
  TIDY_GAP,
} from "./alignPlans.ts";
import { planArrange } from "./arrangePlan.ts";
import { MATCH_DIMENSIONS, planMatchSize } from "./matchSizePlans.ts";
import { MAX_FLIPPED_BLOCKS, planFlipEdits } from "./flipPlans.ts";
import {
  boardLayoutSource,
  LAYOUT_DIRECTIONS,
  LAYOUT_ENGINES,
  planLayout,
  planSeparate,
} from "./layoutPlans.ts";

/**
 * Builds an edit command from its parts, so each one reads as a single declaration.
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
 * The blocks a flip names: one to 10,000, none twice.
 */
const FLIPPED_IDS = list(FIELDS.block, {
  min: 1,
  max: MAX_FLIPPED_BLOCKS,
  unique: true,
  description: "The blocks to flip, mirrored across the center line of the box around them",
});

/**
 * The arranging plugin's edits, in the order the palette and the tool list show them.
 */
export const ARRANGING_EDITS: readonly EditCommand[] = Object.freeze([
  edit(
    "board.block.arrange",
    "Arrange blocks",
    "Changes where blocks and connectors stack, as one change: `front` above every item of " +
      "their band, `back` under every one, `forward` directly above the nearest item above " +
      "them that overlaps one of them, `backward` directly under the nearest such item below. " +
      "Frames stack among frames, under every other block and connector. The items keep their " +
      "order among themselves. When nothing would move the board is left as it is and the " +
      "answer's seq is null. Refused whole when an item is missing or held by someone else.",
    object({
      blocks: list(FIELDS.block, {
        max: MAX_ARRANGED,
        unique: true,
        description: "The blocks to arrange",
      }),
      connectors: optional(list(FIELDS.connector, {
        max: MAX_ARRANGED,
        unique: true,
        description: "The connectors to arrange",
      })),
      to: oneOf(ARRANGE_TARGETS, "Where they go: front, back, forward or backward"),
    }),
    (input, board) => planArrange({ ...input, blocks: withMembers(board, input.blocks) }, board),
  ),
  edit(
    "board.block.align",
    "Align blocks",
    "Lines blocks up on one edge or middle of the box around them, as one change: left, " +
      "center or right moves them across, top, middle or bottom down. A block whose frame is " +
      "also listed moves with that frame; a frame moves with everything it holds; no block " +
      "changes frame. Blocks already lined up are left as they are; when nothing moves the " +
      "answer's seq is null. Needs two or more blocks. A block locked in place stays where it is " +
      "and the others line up to it, or to the box around the locked ones when there are " +
      "several. Refused whole with missing for a block that is not there, and locked when one " +
      "is held by someone else.",
    object({
      ids: list(FIELDS.block, {
        min: 2,
        max: MAX_LAYOUT_BLOCKS,
        unique: true,
        description: "The blocks to line up",
      }),
      edge: oneOf(ALIGN_EDGES, "The edge or middle they line up on"),
    }),
    (input, board) => planAlign(input.ids, input.edge, boardFitSource(board)),
  ),
  edit(
    "board.block.distribute",
    "Distribute blocks",
    "Spaces blocks evenly across (horizontal) or down (vertical), as one change: the first and " +
      "last on that axis stay where they are and every gap between neighbors becomes the " +
      "same; blocks that overlap too much for that get their middles evenly apart. Frames " +
      "move with what they hold and no block changes frame. Needs three or more blocks; when " +
      "nothing moves the answer's seq is null.",
    object({
      ids: list(FIELDS.block, {
        min: 3,
        max: MAX_LAYOUT_BLOCKS,
        unique: true,
        description: "The blocks to space evenly",
      }),
      axis: oneOf(DISTRIBUTE_AXES, "Across or down"),
    }),
    (input, board) => planDistribute(input.ids, input.axis, boardFitSource(board)),
  ),
  edit(
    "board.block.match_size",
    "Match size",
    "Gives every block after the first in `ids` the first's width (`dimension: width`), its " +
      "height (`height`) or both (`both`), as one change, each resized as board.block.resize " +
      "resizes it: a group scales what it holds. Blocks already that size are left as they are; " +
      "when nothing changes the answer's seq is null. Needs two or more blocks. Refused with " +
      "missing for a block that is not there, and locked_block when one is locked in place.",
    object({
      ids: list(FIELDS.block, {
        min: 2,
        max: MAX_LAYOUT_BLOCKS,
        unique: true,
        description: "The blocks; every one after the first takes the first's size",
      }),
      dimension: oneOf(MATCH_DIMENSIONS, "Match the first block's width, height or both"),
    }),
    (input, board) => planMatchSize(input.ids, input.dimension, board),
  ),
  edit(
    "board.block.tidy",
    "Tidy up blocks",
    "Lays blocks out as an even grid, as one change: in reading order, each at the top left " +
      `of a cell as large as the largest block, the cells ${TIDY_GAP} board units apart, the ` +
      "grid starting at the top left of the box around them. The number of columns follows " +
      "the box's shape unless `columns` is given. Frames move with what they hold and no " +
      "block changes frame. Needs two or more blocks; when nothing moves the answer's seq is " +
      "null.",
    object({
      ids: list(FIELDS.block, {
        min: 2,
        max: MAX_LAYOUT_BLOCKS,
        unique: true,
        description: "The blocks to tidy",
      }),
      columns: optional(
        number({ min: 1, max: MAX_LAYOUT_BLOCKS, whole: true, description: "Columns" }),
      ),
    }),
    (input, board) => planTidy(input.ids, input.columns, boardFitSource(board)),
  ),
  edit(
    "board.block.layout",
    "Lay out blocks",
    "Lays blocks out by their connectors, or by size alone, as one change. With `engine` layers " +
      "(unless given) " +
      "they are laid out as a flow: each block in a column one further along than " +
      "every block with a connector to it, the columns 120 board units apart and the blocks of " +
      "a column 40 apart, each level with what feeds it where there is room, so a tree comes " +
      "out as a tree. `direction` says where the flow runs: right (unless given), down, left " +
      "or up. A connector runs from its start to its end, one with a free end joins nothing, " +
      "and a loop is broken where it closes. Blocks no connector joins are laid out apart, one " +
      "group after another. The layout starts at the top left of the box around the blocks. " +
      "Frames move with what they hold, a connector to a block a frame holds counts as the " +
      "frame's, and no block changes frame. With `engine` force they are spread out instead, " +
      "keeping their shape: each connector pulls its two blocks toward 80 board units apart, " +
      "blocks too near push apart, and no two blocks end closer than 40; a force layout takes " +
      "no direction (invalid). With `engine` tree they are laid out as a tidy tree running " +
      "`direction` (down unless given): each connector's end a level past its start, levels 120 " +
      "apart, each block centered over its children, 40 between neighbors; a block with two " +
      "parents goes under the first connector's and a connector closing a loop is passed over. " +
      "With `engine` mindMap each root sits in the middle with its branches shared left and " +
      "right by size, each side a tree; a mind map takes no direction (invalid). With `engine` " +
      "radial the most connected root sits in the middle and each ring is one connector " +
      "further out, each block's children spread over its share of the turn. With `engine` " +
      "circle every block stands evenly on one ring, in the order the connectors walk, so a " +
      "tree's connectors do not cross. Neither takes a direction (invalid). With `engine` " +
      "grid they are laid out in rows and columns in reading order, each in the middle of a " +
      "cell as large as the largest block, the cells 40 apart, in `columns` columns or as many " +
      "as make the grid nearest a square. With `engine` pack they are packed tightly, largest " +
      "first, each as high up and then as far left as it fits in a width that makes the whole " +
      "near a square, 40 between neighbors and none overlapping. A grid and a packing read no " +
      "connectors and take no direction (invalid); `columns` is invalid with any engine but " +
      "grid. Groups move with their members as frames do. With `sides` true " +
      "(invalid with force, grid and pack) each connector between two of the blocks laid out then " +
      "leaves its block on the side facing the block it goes to and arrives on the side facing " +
      "the block it came from, ends sharing a side spread along it in the order of the blocks " +
      "they join, so the lines fan out and do not cross at a block; a connector to a block a " +
      "frame holds keeps its anchors. Needs two or more " +
      "blocks; when nothing moves the answer's seq is null.",
    object({
      ids: list(FIELDS.block, {
        min: 2,
        max: MAX_LAYOUT_BLOCKS,
        unique: true,
        description: "The blocks to lay out",
      }),
      direction: optional(
        oneOf(
          LAYOUT_DIRECTIONS,
          "Where the flow or tree runs: right (a flow's default), down (a tree's), left or up",
        ),
      ),
      engine: optional(
        oneOf(
          LAYOUT_ENGINES,
          "How: layers along the flow (unless given), force to spread, tree, mindMap, radial, " +
            "circle, grid or pack",
        ),
      ),
      columns: optional(
        number({
          min: 1,
          max: MAX_LAYOUT_BLOCKS,
          whole: true,
          description: "A grid's columns, nearest a square unless given",
        }),
      ),
      sides: optional(
        boolean("True to move each connector's ends to the sides that face the other block"),
      ),
    }),
    (input, board) => planLayout(input.ids, input, boardLayoutSource(board)),
  ),
  edit(
    "board.block.separate",
    "Remove overlaps",
    "Moves blocks apart where they overlap, as one change. A block that overlaps none of the " +
      "others stays where it is. Of those that overlap, the one nearest their middle stays and " +
      "each other keeps its place when it is free, or moves to the nearest free place, 24 " +
      "board units from the block it met: beside it, else a little further round, else just " +
      "past all of them. Blocks that only touch along an edge do not overlap. Frames and " +
      "groups move with what they hold, and no block changes frame. Needs two or more blocks; " +
      "when nothing overlaps the answer's seq is null. board.block.overlaps names the pairs.",
    object({
      ids: list(FIELDS.block, {
        min: 2,
        max: MAX_LAYOUT_BLOCKS,
        unique: true,
        description: "The blocks to move apart",
      }),
    }),
    (input, board) => planSeparate(input.ids, boardLayoutSource(board)),
  ),
  edit(
    "board.block.flip",
    "Flip blocks",
    "Mirrors blocks across the center line of the box around them, as one change and one undo " +
      "step (#163): `horizontal` swaps left and right, `vertical` top and bottom, so two blocks " +
      "at x 0 and 200, each 100 wide, swap places and a second flip puts them back. Each block's " +
      "place mirrors (a lone block stays where it is), and everything a named frame or group " +
      "holds goes with it. A shape or an image is drawn mirrored: its `flipX` or `flipY` turns " +
      "over and its angle becomes its negative. A sticky, a note, a text block, a frame, a board " +
      "link or a drawing only moves, its text kept readable. A connector end on a mirrored block " +
      "keeps its place on the mirrored picture (left becomes right on a horizontal flip, top " +
      "becomes bottom on a vertical one), and a line between two of them mirrors its bends. A " +
      "block locked in place is left out, and a block the board does not have is refused with " +
      "missing. When nothing changes (a lone sticky) the answer's seq is null.",
    object({ ids: FLIPPED_IDS, axis: FLIP_AXIS }),
    (input, board) => planFlipEdits(board, input.ids, input.axis),
  ),
]);
