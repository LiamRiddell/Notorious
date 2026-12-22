/**
 * @module
 * @notorious/plugin-connectors: the connectors plugin (#1544, ADR-0393), the lines that join
 * blocks. Its commands (connecting many blocks to one, joining blocks brought close, a connected
 * copy, moving an end, styling, a look, labels, a block put into a line, bends, floating ends,
 * reversing and checking a connection) with their plans, and the handlers of its view commands,
 * live here and reach the app only through the interfaces the layers own (`@notorious/app/plugin`,
 * `@notorious/commands`); the app's composition hands `CONNECTORS_PAGE` to the page and
 * `CONNECTORS_COMMANDS` to the core and the board worker (ADR-0364). What a stored connector is,
 * its route and its drawing, and the add and remove edits the core's own features make with
 * stored lines, are the core's, kept, drawn, merged and exported whether the plugin is on or off.
 * See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-connectors";

export { CONNECTORS_PAGE } from "./src/connectorsPage.ts";
export { CONNECTORS_COMMANDS } from "./src/connectorCommands.ts";
export { CONNECTOR_HANDLERS } from "./src/connectorHandlers.ts";
