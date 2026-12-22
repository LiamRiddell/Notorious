/**
 * @module
 * @notorious/plugin-shapes/commands: the shapes plugin's commands and their plans, data only, for
 * the processes that keep a command registry and draw nothing: the core, its MCP gateway and the
 * board worker, which plans its edit. `board.shape.list` names its outlines here in English from
 * the plugin's words (#1895). The page takes its commands with the rest of the plugin from the
 * main entry. See README.md (ADR-0364).
 */
import type { Command, CommandPlugin } from "@notorious/commands";
import { shapesCommandPlugin } from "./src/shapesCommands.ts";
import { englishShapeName } from "./src/shapeEnglishNames.ts";

/**
 * What the shapes plugin hands the core's command registry (ADR-0364).
 */
export const SHAPES_COMMANDS: CommandPlugin = shapesCommandPlugin(englishShapeName);

/**
 * The shapes plugin's commands, in the order the palette and the tool list show them.
 */
export const SHAPES_COMMAND_LIST: readonly Command[] = SHAPES_COMMANDS.commands;
export { englishShapeName } from "./src/shapeEnglishNames.ts";
export { type ListedOutline, listedOutlines, shapeListCommand } from "./src/shapeList.ts";
export {
  BASIC_SHAPE_TYPES,
  isBasicShape,
  LIBRARY_OUTLINES,
  LIBRARY_OUTLINES_REFUSAL,
  outlinesNamed,
} from "./src/basicShapes.ts";
export {
  boardSwitchSource,
  planShapeSwitch,
  type SwitchedBlock,
  type SwitchSource,
} from "./src/shapePlans.ts";
