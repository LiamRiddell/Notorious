/**
 * @module
 *
 * Every view command in one list, and the union of their names.
 */
import { IMAGE_VIEW_COMMAND_TABLE } from "./imageViewCommands.ts";
import type { ViewCommand } from "./registry.ts";
import { VIEW_TOOL_COMMANDS } from "./viewToolCommands.ts";
import { VIEW_TEXT_COMMANDS } from "./viewTextCommands.ts";
import { VIEW_REGION_COMMANDS } from "./viewRegionCommands.ts";
import { VIEW_LINK_COMMANDS } from "./viewLinkCommands.ts";
import { VIEW_NAVIGATION_COMMANDS } from "./viewNavigationCommands.ts";

/**
 * Every view command, declared with literal names.
 */
const VIEW_COMMAND_TABLE = [
  ...VIEW_TOOL_COMMANDS,
  ...VIEW_TEXT_COMMANDS,
  ...VIEW_REGION_COMMANDS,
  ...VIEW_LINK_COMMANDS,
  ...IMAGE_VIEW_COMMAND_TABLE,
  ...VIEW_NAVIGATION_COMMANDS,
] as const satisfies readonly ViewCommand[];

/**
 * Every view command.
 */
export const VIEW_COMMANDS: readonly ViewCommand[] = VIEW_COMMAND_TABLE;

/**
 * A view command's name, as a literal union.
 */
export type ViewCommandName = (typeof VIEW_COMMAND_TABLE)[number]["name"];
