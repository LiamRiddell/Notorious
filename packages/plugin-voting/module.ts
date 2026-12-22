/**
 * @module
 * @notorious/plugin-voting: the voting plugin (#1010, ADR-0243), a dot vote on a board held by the
 * board's actor, each person seeing only their own dots until it ends. Its code lives here and
 * reaches the app only through the interfaces the app owns (`@notorious/app/plugin`,
 * `@notorious/commands`, `@notorious/plugins`); the app's composition hands `VOTING_PAGE` to the
 * page and `VOTING_COMMANDS` to the core (ADR-0364). See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-voting";

export { VOTING_PAGE } from "./src/votingPage.ts";
export { VOTING_COMMANDS } from "./src/voteCommands.ts";
