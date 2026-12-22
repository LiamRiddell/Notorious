/**
 * @module
 * What the rail's view commands do on the board's screen (#207, fiveStars 02): pin, unpin and
 * reorder the person's tools, reset the layout, show or hide the More tools panel, and pick the
 * tool in a place of the rail, as the reference whiteboard's number keys do. Each reads its input
 * through the command's own schema; a refused layout change, or a place with no tool, is a
 * `PageCommandError` naming why. `pageCommands.ts` holds them with every other view command's
 * handler.
 */
import { check } from "@notorious/validation";
import {
  RAIL_REORDER_INPUT,
  RAIL_SLOT_INPUT,
  RAIL_TOOL_INPUT,
  SHOWN_INPUT,
  TOOL_INPUT,
} from "@notorious/commands";
import { PageCommandError } from "./pageCommands/pageCommands.ts";
import { type ViewHandler } from "./pageCommands/pageCommandTypes.ts";

/**
 * The rail's commands by name.
 */
type RailCommand =
  | "app.tool.slot"
  | "app.tool.pin"
  | "app.tool.unpin"
  | "app.tool.reorder"
  | "app.tool.reset_layout"
  | "app.tool.panel";

/**
 * Raises the refusal of a rail layout operation by name; does nothing for null, which is done.
 */
function refuseWith(refusal: string | null): void {
  if (refusal !== null) throw new PageCommandError(refusal);
}

/**
 * The rail's handlers.
 */
export const RAIL_VIEW_HANDLERS: Readonly<Record<RailCommand, ViewHandler>> = {
  "app.tool.slot": {
    run: (input, port) => {
      const { place } = RAIL_SLOT_INPUT.read(input, "input");
      const tool = port.railLayout.toolAt(place);
      // A place past the rail's end, or More, which picks no tool, changes nothing.
      const read = tool === null ? null : check(TOOL_INPUT, { tool });
      if (read === null || !read.ok) {
        throw new PageCommandError(`there is no tool at place ${place}`);
      }
      port.setTool(read.value.tool);
    },
  },
  "app.tool.pin": {
    run: (input, port) =>
      refuseWith(port.railLayout.pin(RAIL_TOOL_INPUT.read(input, "input").tool)),
  },
  "app.tool.unpin": {
    run: (input, port) =>
      refuseWith(port.railLayout.unpin(RAIL_TOOL_INPUT.read(input, "input").tool)),
  },
  "app.tool.reorder": {
    run: (input, port) =>
      refuseWith(port.railLayout.reorder(RAIL_REORDER_INPUT.read(input, "input").tools)),
  },
  "app.tool.reset_layout": { run: (_, port) => port.railLayout.reset() },
  "app.tool.panel": {
    run: (input, port) =>
      port.railLayout.setPanelOpen(
        SHOWN_INPUT.read(input, "input").visible ?? !port.railLayout.panelOpen,
      ),
  },
};
