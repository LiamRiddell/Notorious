/**
 * @module
 * The frames plugin's board commands (#1544, ADR-0387): `board.frame.preset` sets a frame's format
 * (ADR-0090), `.wrap` frames blocks (#74), `.fit` fits frames to what they hold (#179), `.hide` and
 * `.show` cover and uncover what they hold (#128), `.clip` clips it at their edges (#134),
 * `.reorder` and `.organize` set the board's order of frames (#139, ADR-0205), and `.unwrap`
 * removes frames and keeps what they hold (#142). Each is planned against the board wherever a
 * board is planned (the board worker, the core's MCP gateway), and is in the registry the MCP
 * gateway reads while the plugin is on. They are data only, read by the core, the board worker
 * and the page alike.
 *
 * What a frame stores (its place in the order, its preset, hidden content and clipping) and what
 * the board does with what it holds (membership, nesting, removal handing its blocks on) is the
 * core's, kept with the plugin off; so is the removal plan `board.frame.unwrap` runs
 * (`planUnwrap`), which the board's own removal shares.
 */
import {
  boardFitSource,
  boolean,
  type CommandPlugin,
  type EditCommand,
  FIELDS,
  list,
  number,
  object,
  oneOf,
  optional,
  type PlanBoard as Board,
  planUnwrap,
  type Schema,
} from "@notorious/commands";
import { FRAME_PRESET_SIZES } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { boardWrapSource, planFit, planWrap, WRAP_PADDING } from "./framePlans.ts";
import { FRAME_VIEW_COMMANDS } from "./frameViewCommands.ts";
import {
  MAX_REORDERED_FRAMES,
  planOrganize,
  planReorder,
  REORDER_PLACES,
} from "./frameOrderPlans.ts";

/**
 * The most frames one hide, show or clip command changes.
 */
export const MAX_FRAMED_BLOCKS = 10_000;

/**
 * The frames a hide, a show or a clip names: one to 10,000, none twice.
 */
const FRAME_IDS = list(FIELDS.block, {
  min: 1,
  max: MAX_FRAMED_BLOCKS,
  unique: true,
  description: "The frames",
});

/**
 * The `format` edits that set `field` to `value` on each of `ids`, leaving out a frame already that
 * way, so hiding a hidden frame changes nothing. A block the board does not have, or one that is
 * not a frame, is kept, for the board to refuse by name.
 */
function frameEdits(
  board: Board,
  ids: readonly string[],
  field: "contentHidden" | "clip",
  value: boolean,
): BoardOperation[] {
  return ids.flatMap((id): BoardOperation[] => {
    if (board.block(id)?.[field] === value) return [];
    return [
      field === "clip"
        ? { action: "format", id, clip: value }
        : { action: "format", id, contentHidden: value },
    ];
  });
}

/**
 * One frame edit, planned against the board as it is before the run.
 */
function edit<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  plan: EditCommand<Input>["plan"],
): EditCommand<Input> {
  const words = SEARCH_WORDS[name];
  const command = { kind: "edit", name, title, description, effect: "write", input, plan } as const;
  return words === undefined ? command : { ...command, searchWords: words };
}

/**
 * The words people use for some frame edits that their names and titles do not carry, for Code
 * Mode's API search (ADR-0413).
 */
const SEARCH_WORDS: Readonly<Record<string, readonly string[]>> = {
  "board.frame.wrap": ["put", "move", "into", "enclose", "surround", "group", "box"],
};

/**
 * The frame edits, in the order the board's table listed them.
 */
const FRAME_EDITS: readonly EditCommand[] = [
  edit(
    "board.frame.preset",
    "Set a frame's preset",
    "Sets a frame's format, as one change: custom, a4 (794 by 1123), letter (816 by 1056), " +
      "ratio_16_9 (1280 by 720), ratio_4_3 (1024 by 768), ratio_1_1 (1080 by 1080), mobile " +
      "(390 by 844), tablet (834 by 1194) or desktop (1440 by 1024), in board units. A preset " +
      "other than custom resizes the frame to its size from its top left corner; what the " +
      "frame holds keeps its place and size. A resize that changes a frame's proportions makes " +
      "it custom again. Refused with bad_block for a block that is not a frame.",
    object({ id: FIELDS.block, preset: FIELDS.preset }),
    (input) => {
      const size = FRAME_PRESET_SIZES[input.preset];
      return [
        { action: "format", id: input.id, preset: input.preset },
        ...(input.preset === "custom"
          ? []
          : [{ action: "resize" as const, id: input.id, w: size.w, h: size.h }]),
      ];
    },
  ),
  edit(
    "board.frame.wrap",
    "Frame blocks",
    "Adds a frame around blocks, as one change and one undo step: their bounds plus `padding` " +
      `board units on every side (${WRAP_PADDING} when left out), widened to whole units, ` +
      'named `title` or "Frame N", one more than the highest on the board. Every listed block ' +
      "whose frame is not listed goes into it, frames included; blocks that share a frame get " +
      "the new frame inside that frame. The new frame's id is `id`, or a new one, and the " +
      "answer names it in `created`. Refused whole with missing for a block that is not " +
      "there, invalid for blocks in different frames, and locked_block or locked when a block " +
      "is locked in place or held by someone else.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_FRAMED_BLOCKS,
        unique: true,
        description: "The blocks to frame",
      }),
      id: optional(FIELDS.block),
      title: optional(FIELDS.title),
      padding: optional(
        number({ min: 0, max: 10_000, description: "Board units around the blocks" }),
      ),
    }),
    (input, board) => planWrap(input, boardWrapSource(board)),
  ),
  edit(
    "board.frame.fit",
    "Fit frames to their contents",
    "Resizes frames to what they hold, as one change and one undo step: each frame's direct " +
      `children's bounds plus ${WRAP_PADDING} board units on every side, widened to whole ` +
      "units. What the frame holds keeps its place and size; a frame whose proportions change " +
      "becomes custom. A frame holding nothing, or already that size, is left as it is; when " +
      "nothing changes the answer's seq is null. Refused with missing for a block that is not " +
      "there and bad_block for a block that is not a frame.",
    object({ ids: FRAME_IDS }),
    (input, board) => planFit(input.ids, boardFitSource(board)),
  ),
  edit(
    "board.frame.hide",
    "Hide frame content",
    "Hides what frames hold behind a cover for everyone looking at the board, as one change. " +
      "Hiding is a presentation aid, not access control: agents, search and every export still " +
      "read the hidden blocks. A frame already hidden is left as it is; when nothing changes " +
      "the answer's seq is null. Refused with bad_block for a block that is not a frame.",
    object({ ids: FRAME_IDS }),
    (input, board) => frameEdits(board, input.ids, "contentHidden", true),
  ),
  edit(
    "board.frame.show",
    "Show frame content",
    "Shows what frames hid with board.frame.hide again, as one change. A frame already shown " +
      "is left as it is; when nothing changes the answer's seq is null. Refused with bad_block " +
      "for a block that is not a frame.",
    object({ ids: FRAME_IDS }),
    (input, board) => frameEdits(board, input.ids, "contentHidden", false),
  ),
  edit(
    "board.frame.clip",
    "Clip frame content",
    "Turns clipping on or off for frames, as one change: a frame that clips draws what it holds " +
      "only inside its edges. Nothing is removed or moved, and exports write every block whole. " +
      "A frame already that way is left as it is; when nothing changes the answer's seq is " +
      "null. Refused with bad_block for a block that is not a frame.",
    object({ ids: FRAME_IDS, clip: boolean("True to clip the content at the frame's edges") }),
    (input, board) => frameEdits(board, input.ids, "clip", input.clip),
  ),
  edit(
    "board.frame.reorder",
    "Reorder frames",
    "Moves frames before or after another frame in the board's order of frames, which the " +
      "Frames panel lists and next and previous frame follow, for everyone, as one change and " +
      "one undo step (#139). `ids` go in the order given, together, on the `place` side of " +
      "`frame`; each must be on the same level as `frame` (on the board, or right inside the " +
      "same frame). Nothing on the board moves. When the order is already that, the answer's seq " +
      "is null. Refused with missing for a block that is not there, bad_block for one that is " +
      "not a frame, and invalid for a frame on another level or `frame` itself.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_REORDERED_FRAMES,
        unique: true,
        description: "The frames moved, in the order they go",
      }),
      frame: FIELDS.block,
      place: oneOf(REORDER_PLACES, "Before or after `frame`"),
    }),
    (input, board) => planReorder(board, input),
  ),
  edit(
    "board.frame.organize",
    "Organize frames",
    "Sorts every frame of the board by where it sits, top to bottom and then left to right, as " +
      "one change and one undo step (#139): the order board.frame.reorder set is taken away, " +
      "and frames on one row (tops within 40 board units) read left to right. Nothing on the " +
      "board moves. When no frame has a place of its own, the answer's seq is null.",
    object({}),
    (_input, board) => planOrganize(board),
  ),
  edit(
    "board.frame.unwrap",
    "Remove frame, keep contents",
    "Removes frames and keeps what they hold where it is, as one change and one undo step: " +
      "each frame's blocks go to the frame around it, or to the board, at unchanged places and " +
      "stacking, and the connectors that touch a frame itself go with it. Refused whole with " +
      "missing for a block that is not there, bad_block for one that is not a frame, and " +
      "locked_block or locked when a frame is locked in place or held by someone else.",
    object({ ids: FRAME_IDS }),
    (input, board) => planUnwrap(board, input.ids),
  ),
];

/**
 * The frames plugin's commands, as the core's registry, the board worker and the page take them:
 * its board edits, then the person's frame view commands (ADR-0396).
 */
export const FRAMES_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "frames",
  commands: Object.freeze([...FRAME_EDITS, ...FRAME_VIEW_COMMANDS]),
});
