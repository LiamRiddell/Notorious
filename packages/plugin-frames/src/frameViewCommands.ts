/**
 * @module
 * The frames plugin's view commands (#104, ADR-0396): the person's own ways round the board's
 * frames, run by the window that shows the board. Create frame and Remove frame, keep contents on
 * the selection; Collapse all in frame; the Frames panel (`app.frames.toggle`, `.view`); and going
 * to a frame, stepping through them and adding one after (`app.frame.*`). Data only, read by the
 * core and the page alike. Duplicate's Alt with an arrow, which steps through the frames with
 * nothing selected, stays the core's `app.selection.duplicate`, reading the core's order of frames.
 */
import {
  FIELDS,
  FRAMES_VIEWS,
  type KeyBinding,
  object,
  oneOf,
  type Schema,
  SHOWN_INPUT,
  type ViewCommand,
} from "@notorious/commands";

/**
 * The input of the Frames panel's commands on one frame (#104): the frame, by its id.
 */
export const FRAME_INPUT = object({ frame: FIELDS.block });

/**
 * The input of `app.frames.view`.
 */
export const FRAMES_VIEW_INPUT = object({
  view: oneOf(FRAMES_VIEWS, "list for names only, thumbnails for a picture of each frame"),
});

/**
 * The input of the commands that take none.
 */
const NOTHING = object({});

/**
 * One frame view command, a view command that writes nothing to the board itself.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  keys: readonly KeyBinding[] = [],
): ViewCommand<Input> {
  return {
    kind: "view",
    name,
    title,
    description,
    effect: "write",
    input,
    ...(keys.length === 0 ? {} : { keys }),
  };
}

/**
 * The frame view commands, in the order the palette and the tool list show them.
 */
export const FRAME_VIEW_COMMANDS: readonly ViewCommand[] = Object.freeze([
  view(
    "app.selection.unwrap",
    "Remove frame, keep contents",
    "Removes the selected frames with board.frame.unwrap and keeps what they held where it is, " +
      "one level up, as one change; what they held becomes the selection. Applies only when " +
      "every selected block is a frame; a frame locked in place is left out. It has no key: " +
      "Ctrl+Backspace is Clear content (ADR-0417).",
    NOTHING,
  ),
  view(
    "app.selection.frame",
    "Create frame",
    "Puts a frame around the selected blocks with board.frame.wrap, 40 board units out on " +
      "every side, the blocks inside it, then selects the frame with its name open. Refused " +
      "with a message when a selected block is locked in place.",
    NOTHING,
    [{ keys: "F", when: "selection" }],
  ),
  view(
    "app.frames.toggle",
    "Show or hide the Frames panel",
    "Opens the Frames panel at the right of the board (#104), listing every frame with the ones " +
      "inside a frame under it, in the board's order of frames, or closes it when it is open. Opening it " +
      "closes the Layers, Comments, Activity and History panels.",
    SHOWN_INPUT,
    [{ keys: "Ctrl+Shift+F", when: "board" }],
  ),
  view(
    "app.frames.view",
    "Show frames as a list or as thumbnails",
    "Shows the Frames panel's frames as a list of names, or as thumbnails: a picture of each " +
      "frame and what it holds over its name (#104). The panel keeps the choice while the app is " +
      "open. Changes nothing on the board.",
    FRAMES_VIEW_INPUT,
  ),
  view(
    "app.frame.show",
    "Go to frame",
    "Selects the frame and glides the view to fit it, as a click on its row in the Frames panel " +
      "does (#104). Does nothing for an id that is no frame on the board.",
    FRAME_INPUT,
  ),
  view(
    "app.frame.next",
    "Next frame",
    "Goes to the next frame in the Frames panel's order, from the selected frame, going round " +
      "after the last; with no frame selected, to the first (#104). Alt+Right runs it with " +
      "nothing selected, as app.selection.duplicate's key.",
    NOTHING,
  ),
  view(
    "app.frame.previous",
    "Previous frame",
    "Goes to the frame before the selected one in the Frames panel's order, going round before " +
      "the first; with no frame selected, to the last (#104). Alt+Left runs it with nothing " +
      "selected, as app.selection.duplicate's key.",
    NOTHING,
  ),
  view(
    "app.frame.add_after",
    "Add frame after",
    "Adds a frame the same size and format as the one named, 80 board units to its right, " +
      "named as a new frame is, and selects it (#104).",
    FRAME_INPUT,
  ),
  view(
    "app.selection.collapse_in_frame",
    "Collapse all in frame",
    "Folds every block the selected frames hold directly down to its title row with " +
      "board.block.collapse, as one change and one undo step. The frames themselves, blocks " +
      "locked in place and blocks a frame hides are left out; says so when they hold nothing " +
      "to fold.",
    NOTHING,
  ),
]);
