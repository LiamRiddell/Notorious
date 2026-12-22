/**
 * @module
 *
 * Every board edit command in one list, and the union of their names.
 */
import { TEXT_COMMANDS } from "./checkCommands.ts";
import { type EditCommand } from "./registry.ts";
import { EDIT_BLOCK_COMMANDS } from "./boardBlockCommands.ts";
import { EDIT_STYLE_COMMANDS } from "./boardStyleCommands.ts";
import { EDIT_SCENE_COMMANDS } from "./boardSceneCommands.ts";
import { EDIT_TEXT_COMMANDS } from "./boardTextCommands.ts";

/**
 * Every board edit command, declared with literal names.
 */
const EDIT_COMMAND_TABLE = [
  ...EDIT_BLOCK_COMMANDS,
  ...EDIT_STYLE_COMMANDS,
  ...EDIT_SCENE_COMMANDS,
  ...EDIT_TEXT_COMMANDS,
  ...TEXT_COMMANDS,
] as const satisfies readonly EditCommand[];

/**
 * Every board edit command.
 */
export const EDIT_COMMANDS: readonly EditCommand[] = EDIT_COMMAND_TABLE;

/**
 * The name of a board edit command: a literal union, so code that names a command that does
 * not exist fails to compile.
 */
export type EditCommandName = (typeof EDIT_COMMAND_TABLE)[number]["name"];
