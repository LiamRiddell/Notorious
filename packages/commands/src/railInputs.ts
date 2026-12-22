/**
 * @module
 * The inputs of the rail's view commands (#207, fiveStars 02): a tool by its slot id, a new order
 * of the pinned tools, and a slot's place on the person's rail. `viewToolCommands.ts` declares the
 * commands and passes these on.
 */
import { list, number, object, text } from "./schema.ts";

/**
 * A tool on the rail by its slot id (#207): letters, digits, `_` and `-`, a letter first. Kinds
 * from plug-ins have slots too, so the ids are not a closed list; the page refuses one no slot
 * has.
 */
export const RAIL_TOOL_ID = text({
  max: 64,
  pattern: /^[A-Za-z][A-Za-z0-9_-]*$/,
  description: "A tool's slot id on the rail, such as sticky or frame",
});

/**
 * The most tools a rail layout may pin (#207).
 */
export const MAX_RAIL_TOOLS = 50;

/**
 * The most rail slots a number key reaches: 1 to 9, as the reference whiteboard's (fiveStars 02).
 */
export const NUMBERED_SLOTS = 9;

/**
 * The input of `app.tool.slot`: a slot's place on this person's rail, from 1 at the top.
 */
export const RAIL_SLOT_INPUT = object({
  place: number({
    min: 1,
    max: NUMBERED_SLOTS,
    whole: true,
    description: "The slot's place on the rail, 1 for the top one",
  }),
});

/**
 * The input of `app.tool.pin` and `app.tool.unpin` (#207).
 */
export const RAIL_TOOL_INPUT = object({ tool: RAIL_TOOL_ID });

/**
 * The input of `app.tool.reorder` (#207): every pinned tool once, in the new order.
 */
export const RAIL_REORDER_INPUT = object({
  tools: list(RAIL_TOOL_ID, {
    max: MAX_RAIL_TOOLS,
    description: "Every pinned tool once, in the order the rail should show them",
  }),
});
