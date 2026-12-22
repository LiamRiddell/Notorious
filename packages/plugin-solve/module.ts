/**
 * @module
 * @notorious/plugin-solve: Solve in notes (#1544), the page's side of working notes out: the colors
 * Solve gives a note's expressions at rest and while edited (ADR-0162, ADR-0164), each line's result
 * beside it while the note is edited (the answer column, #490) and the Help guide, which opens the
 * Solve documentation (`solve.help.open`). The words offered as a word is typed (ADR-0161) are held
 * back until a later release (ADR-0421). Its code lives here and reaches the app only through the
 * interfaces the app owns (`@notorious/app/plugin`, `@notorious/app/noteEditor`,
 * `@notorious/commands`); the app's composition hands `SOLVE_PAGE` to the page and `SOLVE_COMMANDS`
 * to the core (ADR-0364). Working a note out stays the core's, in `@notorious/solve-engine` behind
 * the core's switch, and a note's text, rows and results are the core's whether the plugin is on or
 * off. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-solve";

export { SOLVE_COMMANDS, SOLVE_PAGE } from "./src/solvePage.ts";
export {
  documentationAddress,
  SOLVE_DOCUMENTATION_URL,
  SOLVE_HELP_COMMAND,
} from "./src/solveHelp.ts";
