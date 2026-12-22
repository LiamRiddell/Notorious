/**
 * @module
 * What each title bar action is, as far as the command registry goes. The buttons and the
 * double click and right click on the bar run registered window commands, so an agent can do
 * the same by name. Dragging the window and its edges are pointer gestures, and `state` and
 * `theme` only keep the bar in step with the window; none of these is something a person
 * asks for by name (docs/architecture/mcp.md: gestures are UI input, not commands).
 */
import { WINDOW_ACTIONS, type WindowAction } from "@notorious/shell";

/**
 * A title bar action that is a pointer gesture, not a command.
 */
export const GESTURE = "gesture";

/**
 * A title bar action that only keeps the bar in step with the window.
 */
export const SYNC = "sync";

/**
 * A title bar action that is the person's alone and never a command an agent could run: Exit,
 * which quits Notorious and so would stop every agent at once.
 */
export const PERSON_ONLY = "person-only";

/**
 * The registered command each title bar action runs, or what it is instead.
 */
export const WINDOW_ACTION_COMMANDS: Readonly<Record<WindowAction, string>> = Object.freeze({
  minimize: "app.window.minimize",
  toggleMaximize: "app.window.toggle_maximize",
  close: "app.window.close",
  quit: PERSON_ONLY,
  systemMenu: "app.window.system_menu",
  startDrag: GESTURE,
  resizeTop: GESTURE,
  resizeBottom: GESTURE,
  resizeLeft: GESTURE,
  resizeRight: GESTURE,
  resizeTopLeft: GESTURE,
  resizeTopRight: GESTURE,
  resizeBottomLeft: GESTURE,
  resizeBottomRight: GESTURE,
  state: SYNC,
  theme: SYNC,
});

/**
 * The title bar action that runs a window command, so the shell can run the command for an
 * agent the way the button does for a person. Undefined for a command no action runs.
 */
export function windowActionFor(command: string): WindowAction | undefined {
  // The markers for gestures and syncing are not commands, so they never name an action.
  if (command === GESTURE || command === SYNC || command === PERSON_ONLY) return undefined;
  // Walking the typed list of actions keeps each key a WindowAction, where Object.entries
  // would widen it to text.
  return WINDOW_ACTIONS.find((action) => WINDOW_ACTION_COMMANDS[action] === command);
}
