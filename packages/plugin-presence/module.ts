/**
 * @module
 * @notorious/plugin-presence: the presence plugin (ADR-0362, ADR-0373): following another person's
 * view (#153) and the way back (#1254), bringing people to the person's view and being brought
 * (#184, ADR-0227), the cursor chat (#985, ADR-0238) and floating emoji (#984, ADR-0237). Its code
 * lives here and reaches the app only through the interfaces the app owns (`@notorious/app/plugin`,
 * `@notorious/commands`, `@notorious/plugins`); the app's composition hands `PRESENCE_PAGE` to the
 * page and `PRESENCE_COMMANDS` to the core (ADR-0364). See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-presence";

export { PRESENCE_PAGE } from "./src/presencePage.ts";
export { PRESENCE_COMMANDS } from "./src/presenceCommands.ts";
