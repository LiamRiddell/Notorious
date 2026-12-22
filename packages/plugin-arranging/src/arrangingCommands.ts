/**
 * @module
 * Every command of the arranging plugin, as it hands them to the command registry of every
 * process (ADR-0364): its edits, which plan wherever a board is planned, its reads, which the
 * core answers from the board, and its view commands, which the page runs on the selection.
 * They are data only, read by the core, the board worker and the page alike.
 */
import type { Command, CommandPlugin } from "@notorious/commands";
import { ARRANGING_EDITS } from "./arrangingEdits.ts";
import { ARRANGING_REQUESTS } from "./arrangingRequests.ts";
import { ARRANGING_VIEWS } from "./arrangingViews.ts";

/**
 * The arranging commands, in the order the palette and the tool list show them.
 */
export const ARRANGING_COMMAND_LIST: readonly Command[] = Object.freeze([
  ...ARRANGING_EDITS,
  ...ARRANGING_REQUESTS,
  ...ARRANGING_VIEWS,
]);

/**
 * What the arranging plugin hands the command registry of every process (ADR-0364).
 */
export const ARRANGING_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "arranging",
  commands: ARRANGING_COMMAND_LIST,
});
