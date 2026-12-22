/**
 * @module
 * The shapes plugin's commands (#114, ADR-0364): `board.shape.switch`, which changes the outline
 * of one shape or many as one change, planned against the board wherever a board is planned (the
 * board worker, the core's MCP gateway), and `board.shape.list` (#1895), which lists the outlines
 * offered now with their names, so an agent picks one by id (`shapeList.ts`). Both are in the
 * palette and the tool list while the plugin is on. A shape is placed by `board.block.add` and
 * styled by `board.block.style`, which the shared packages own. Data only, read by the core, the
 * board worker and the page alike; the core's entry (`../commands.ts`) names the listed outlines
 * in English from the plugin's words, which the page's code never imports (ADR-0401).
 */
import {
  type Command,
  type CommandPlugin,
  type EditCommand,
  FIELDS,
  list,
  MAX_STYLED_BLOCKS,
  object,
  oneOf,
  type Schema,
} from "@notorious/commands";
import { SHAPE_TYPES } from "@notorious/protocol";
import { boardSwitchSource, planShapeSwitch } from "./shapePlans.ts";
import { LIBRARY_OUTLINES_REFUSAL } from "./basicShapes.ts";
import { shapeLabel } from "./shapeDefinition.ts";
import { shapeListCommand } from "./shapeList.ts";
import type { ShapeType } from "@notorious/protocol";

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
  return Object.freeze({ kind: "edit", name, title, description, effect: "write", input, plan });
}

/**
 * `board.shape.switch`: every named shape takes the outline asked for, keeping everything else.
 */
const SHAPE_SWITCH = edit(
  "board.shape.switch",
  "Switch shape type",
  "Changes the outline of one shape or many as one change: rectangle, circle (an oval), " +
    "rhombus, triangle, the rest of the basic shapes and the flowchart shapes " +
    "(flow_chart_process, flow_chart_decision and the rest). Each shape keeps its text, " +
    "size, angle, place, frame, connectors and every other style field, so switching back " +
    "restores it; a connector's end moves onto the new outline. A shape already of that " +
    "outline is left as " +
    "it is; when nothing changes the answer's seq is null. Refused with missing for a block " +
    "that is not there, bad_block for one that is not a shape, and locked_block or locked " +
    "when a shape is locked in place or held by someone else.",
  object({
    ids: list(FIELDS.block, {
      min: 1,
      max: MAX_STYLED_BLOCKS,
      unique: true,
      description: "The shapes to switch",
    }),
    shape: oneOf(SHAPE_TYPES, "The outline to switch to"),
  }),
  (input, board) => planShapeSwitch(boardSwitchSource(board), input.ids, input.shape),
);

/**
 * What the shapes plugin hands a command registry (ADR-0364), its listed outlines named by
 * `name`: its commands in the order the palette and the tool list show them, and its refusal of
 * the outlines held back.
 */
export function shapesCommandPlugin(name: (shape: ShapeType) => string): CommandPlugin {
  return Object.freeze({
    plugin: "shapes",
    commands: Object.freeze([SHAPE_SWITCH, shapeListCommand(name)]),
    // The outlines past the nine are held back until 0.38.0: a new use of one is refused by name.
    refuses: LIBRARY_OUTLINES_REFUSAL,
  });
}

/**
 * The page's shapes commands: the page never answers an agent's list, so its outlines are named
 * by their ids.
 */
export const SHAPES_COMMANDS: CommandPlugin = shapesCommandPlugin(shapeLabel);

/**
 * The page's shapes commands, in the order the palette and the tool list show them.
 */
export const SHAPES_COMMAND_LIST: readonly Command[] = SHAPES_COMMANDS.commands;
