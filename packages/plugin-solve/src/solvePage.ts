/**
 * @module
 * Everything the Solve plugin hands the page (ADR-0364): its part of notes, the colors of a note
 * at rest and its part of the note's editor, and its one command, `solve.help.open`, the Help
 * guide (`solveHelp.ts`), with the handler that opens the Solve documentation through the page's
 * own way of opening a web address. Until the owner supplies the documentation's address the
 * command and its handler are both absent. Working a note out stays the core's, behind its own
 * switch (`SolvePlugin` in `@notorious/core`).
 */
import type { PagePlugin, PluginHandler, PluginPort } from "@notorious/app/plugin";
import { SOLVE_NOTES } from "./solveNotes.ts";
import {
  documentationAddress,
  SOLVE_COMMANDS,
  SOLVE_DOCUMENTATION_URL,
  SOLVE_HELP_COMMAND,
} from "./solveHelp.ts";

export { SOLVE_COMMANDS };

/**
 * The Help command's handler for the checked `address`: it opens that address and nothing else,
 * through the port's `openAddress`, which asks the person once per site and has the core open it.
 */
export function solveHelpHandler(address: string): PluginHandler {
  return Object.freeze({
    run: (_input: unknown, port: PluginPort) => {
      port.openAddress(address);
    },
  });
}

/**
 * The Solve plugin's view command handlers for a supplied documentation address: the Help
 * command's for a safe https address, none otherwise.
 */
export function solveHandlersFor(value: unknown): Readonly<Record<string, PluginHandler>> {
  const address = documentationAddress(value);
  return address === null
    ? Object.freeze({})
    : Object.freeze({ [SOLVE_HELP_COMMAND]: solveHelpHandler(address) });
}

/**
 * The Solve plugin's page parts.
 */
export const SOLVE_PAGE: PagePlugin = Object.freeze({
  plugin: "solve",
  commands: SOLVE_COMMANDS,
  handlers: solveHandlersFor(SOLVE_DOCUMENTATION_URL),
  note: SOLVE_NOTES,
});
