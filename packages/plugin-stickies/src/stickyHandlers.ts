/**
 * @module
 * How `app.sticky.bulk` runs on the board's screen (#655): the ideas typed in the sticky tool's
 * Bulk mode, one a line, become one sticky each through the board's own paste, in the color and
 * size chosen for the sticky tool (`BoardPort.bulkStickies`, which the clipboard owns, since
 * pasting lines as stickies is the board's paste whichever plugins are on).
 */
import type { PluginHandler, PluginPort } from "@notorious/app/plugin";
import { BULK_STICKIES_INPUT } from "./stickyCommands.ts";

/**
 * `app.sticky.bulk`: one sticky for each non-empty line of the text typed.
 */
function bulkStickies(input: unknown, port: PluginPort): void {
  port.bulkStickies(BULK_STICKIES_INPUT.read(input, "input").text);
}

/**
 * The stickies plugin's view command handlers, by name.
 */
export const STICKY_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.sticky.bulk": { run: bulkStickies },
});
