/**
 * @module
 * The presentations plugin's commands (#235, ADR-0258): `app.view.present`, which presents the
 * board's frames as slides, and its steps `app.present.next`, `.previous`, `.go_to` and `.leave`,
 * view commands run by the window that shows the board, so each is in the command palette and in
 * the registry the MCP gateway reads while the plugin is on. They are data only, read by the core
 * and the page alike, so this file imports nothing but the command interface.
 */
import {
  type CommandPlugin,
  FIELDS,
  number,
  object,
  optional,
  type ViewCommand,
} from "@notorious/commands";

/**
 * The input of `app.view.present` (#235): the frame to start at, the first slide when left out.
 */
export const PRESENT_INPUT = object({
  frame: optional(FIELDS.block),
});

/**
 * The input of `app.present.go_to` (#235): a slide by its number, counting from 1.
 */
export const PRESENT_GO_INPUT = object({
  slide: number({ min: 1, max: 1_000_000, whole: true, description: "The slide, counting from 1" }),
});

/**
 * The input of the commands that take none.
 */
const NOTHING = object({});

/**
 * One presentation command, a view command that writes nothing to the board.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: ViewCommand<Input>["input"],
): ViewCommand<Input> {
  return { kind: "view", name, title, description, effect: "write", input };
}

/**
 * The presentation commands, in the order the palette and the tool list show them.
 */
export const PRESENT_COMMANDS: readonly ViewCommand[] = Object.freeze([
  view(
    "app.view.present",
    "Present the frames",
    "Presents the board's frames as slides (#235): hides the panels and the tool rail, fits one " +
      "frame to the screen with nothing outside it drawn, and shows a slide counter and a " +
      "progress bar. Slides are the frames in the Frames panel's stored order, nested frames " +
      "after their frame, skipping frames that hide their content. Starts at `frame`, or at the " +
      "first slide; says so and does nothing when the board has no frame to present. While " +
      "presenting, the arrow keys, Space, Page Down, Enter and a click step on, Escape leaves, " +
      "and no other key picks a tool or edits. Changes nothing on the board.",
    PRESENT_INPUT,
  ),
  view(
    "app.present.next",
    "Next slide",
    "Shows the next slide of the presentation. Does nothing on the last slide. Available only " +
      "while presenting (#235).",
    NOTHING,
  ),
  view(
    "app.present.previous",
    "Previous slide",
    "Shows the slide before the current one. Does nothing on the first slide. Available only " +
      "while presenting (#235).",
    NOTHING,
  ),
  view(
    "app.present.go_to",
    "Go to slide",
    "Shows slide number `slide`, counting from 1 (the last slide for a number past it), and " +
      "fits it again to the window. Available only while presenting (#235).",
    PRESENT_GO_INPUT,
  ),
  view(
    "app.present.leave",
    "Stop presenting",
    "Leaves the presentation, brings back the panels and the tool rail, and restores the view " +
      "and the selection the presentation started from (#235). Escape runs it. Available only " +
      "while presenting.",
    NOTHING,
  ),
]);

/**
 * The presentations plugin's commands as the core's and the page's registries take them.
 */
export const PRESENTATIONS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "presentations",
  commands: PRESENT_COMMANDS,
});
