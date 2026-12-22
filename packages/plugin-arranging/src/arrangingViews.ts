/**
 * @module
 * The arranging plugin's view commands (#163, #191, #1307): `app.selection.arrange`, `.flip`,
 * `.align` and `.distribute` run on the person's selection with the keys the settled key map
 * gives them, each sending the plugin's own edit for the selection's blocks that may move
 * (`arrangingHandlers.ts`). Each is in the palette and the key map while the plugin is on.
 */
import { type KeyBinding, object, oneOf, type Schema, type ViewCommand } from "@notorious/commands";
import { ARRANGE_TARGETS } from "@notorious/model/blocks";
import { FLIP_AXIS } from "@notorious/protocol";
import { ALIGN_EDGES, DISTRIBUTE_AXES } from "./alignPlans.ts";

/**
 * The input of `app.selection.arrange`: where the selection goes in the stacking order.
 */
export const ARRANGE_INPUT = object({
  to: oneOf(ARRANGE_TARGETS, "Where the selection goes: front, back, forward or backward"),
});

/**
 * The input of `app.selection.flip` (#163): which way the selection mirrors.
 */
export const FLIP_INPUT = object({ axis: FLIP_AXIS });

/**
 * The input of `app.selection.align` (#1307): the edge or middle the selection lines up on.
 */
export const ALIGN_INPUT = object({
  edge: oneOf(ALIGN_EDGES, "The edge or middle the selection lines up on"),
});

/**
 * The input of `app.selection.distribute` (#1307): across or down.
 */
export const DISTRIBUTE_INPUT = object({
  axis: oneOf(DISTRIBUTE_AXES, "Across (horizontal) or down (vertical)"),
});

/**
 * The reference whiteboard's and a design tool's align and distribute keys (#1307): Alt with A, D,
 * W and S for the left, right, top and bottom edges, H and V for the middles across and down, and
 * Shift with H or V to space the selection evenly. Alt is Option on macOS, read by the letter's key
 * there; Ctrl with Alt is never bound, because Windows sends AltGr as Ctrl and Alt.
 */
function alignKeys(): KeyBinding[] {
  const edges = [
    ["A", "left"],
    ["D", "right"],
    ["W", "top"],
    ["S", "bottom"],
    ["H", "center"],
    ["V", "middle"],
  ] as const;
  return edges.map(([key, edge]): KeyBinding => ({
    keys: `Alt+${key}`,
    when: "selection",
    input: { edge },
  }));
}

/**
 * The keys that arrange the selection, both sets the settled key map keeps (#191): the reference
 * whiteboard's Page Up and Page Down, with Shift a step, and a design tool's brackets, Ctrl+Shift
 * for the front and the back, Ctrl alone a step. The steps repeat while held; the front and the
 * back go there once. They are the selection's keys only, so Page Up and Page Down reach an open
 * editor.
 */
function arrangeKeys(): KeyBinding[] {
  const keys = [
    ["PageUp", "front"],
    ["Ctrl+Shift+]", "front"],
    ["PageDown", "back"],
    ["Ctrl+Shift+[", "back"],
    ["Shift+PageUp", "forward"],
    ["Ctrl+]", "forward"],
    ["Shift+PageDown", "backward"],
    ["Ctrl+[", "backward"],
  ] as const;
  return keys.map(([chord, to]): KeyBinding => ({
    keys: chord,
    when: "selection",
    input: { to },
    ...(to === "forward" || to === "backward" ? { repeat: true } : {}),
  }));
}

/**
 * Builds a view command from its parts.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  keys: readonly KeyBinding[],
): ViewCommand<Input> {
  return { kind: "view", name, title, description, effect: "write", input, keys };
}

/**
 * The arranging plugin's view commands, in the order the palette shows them.
 */
export const ARRANGING_VIEWS: readonly ViewCommand[] = Object.freeze([
  view(
    "app.selection.arrange",
    "Arrange",
    "Brings the selected blocks to the front or sends them to the back of their band, or one " +
      "step forward or backward past the next block that overlaps them, with " +
      "board.block.arrange; says so when nothing moved.",
    ARRANGE_INPUT,
    arrangeKeys(),
  ),
  view(
    "app.selection.flip",
    "Flip horizontal or vertical",
    "Mirrors the selected blocks across the center line of the box around them with " +
      "board.block.flip, as one change and one undo step (#163): Shift+H left to right, Shift+V " +
      "top to bottom. Shapes and images are drawn mirrored; stickies, notes, text blocks and " +
      "frames only move. Locked blocks are left out. With one sticky, text block, shape or note " +
      "selected the letter types into it instead, so a lone shape flips from the menu.",
    FLIP_INPUT,
    [
      { keys: "Shift+H", when: "selection", input: { axis: "horizontal" } },
      { keys: "Shift+V", when: "selection", input: { axis: "vertical" } },
    ],
  ),
  view(
    "app.selection.align",
    "Align",
    "Lines the selected blocks up on one edge or middle of the box around them with " +
      "board.block.align, as one change and one undo step, as the toolbar's Align menu does " +
      "(#1307): Alt+A left, Alt+D right, Alt+W top, Alt+S bottom, Alt+H the middles across " +
      "(center) and Alt+V the middles down (middle). Locked blocks are left out and said so; " +
      "fewer than two blocks that may move say so and change nothing.",
    ALIGN_INPUT,
    alignKeys(),
  ),
  view(
    "app.selection.distribute",
    "Distribute",
    "Spaces the selected blocks evenly across or down with board.block.distribute, as one " +
      "change and one undo step, as the toolbar's Align menu does (#1307): Alt+Shift+H across, " +
      "Alt+Shift+V down. Locked blocks are left out and said so; fewer than three blocks that " +
      "may move say so and change nothing.",
    DISTRIBUTE_INPUT,
    [
      { keys: "Alt+Shift+H", when: "selection", input: { axis: "horizontal" } },
      { keys: "Alt+Shift+V", when: "selection", input: { axis: "vertical" } },
    ],
  ),
]);
