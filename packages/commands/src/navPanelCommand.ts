/**
 * @module
 * `app.nav.panel` (ADR-0462): opens or closes the navigation panel at the left of the window,
 * which is the Go to panel of ADR-0278 and the main menu's rows as one surface. It changes only
 * the person's own screen, so it is a view command, and so an MCP tool as well as Ctrl+Shift+B
 * and the Notorious mark in the title bar.
 */
import type { ViewCommand } from "./registry.ts";
import { boolean, object, optional } from "./schema.ts";

/**
 * The input of `app.nav.panel`: whether the navigation panel is open after the command, or none
 * to toggle it.
 */
export const NAV_PANEL_INPUT = object({
  open: optional(boolean("Whether the panel is open afterwards; toggles if absent")),
});

/**
 * The command that shows or hides the navigation panel.
 */
export const NAV_PANEL_COMMAND: ViewCommand<{ readonly open?: boolean | undefined }> & {
  readonly name: "app.nav.panel";
} = {
  kind: "view",
  name: "app.nav.panel",
  title: "Show or hide the navigation panel",
  description: "Opens or closes the navigation panel at the left (ADR-0462): the vault's name, a " +
    "search field, Home, the recent boards, the projects with their boards, then Settings and " +
    "the main menu. `open` sets it; with none it toggles. It docks beside the board and pushes " +
    "it right in a window 800 pixels wide or more, and overlays it below that. The state is " +
    "kept on this device. Pressed in Settings it leaves Settings and opens the panel; asked to " +
    "close there it changes nothing. Changes only the person's own screen.",
  effect: "write",
  input: NAV_PANEL_INPUT,
  keys: [{ keys: "Ctrl+Shift+B", when: "always" }],
};
