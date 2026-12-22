/**
 * @module
 * @notorious/plugin-tables: the tables plugin (#1250, ADR-0331), a block of rows and typed
 * columns shown as a grid or as a card per row. Its drawing, its view, its card and cell layer,
 * its title editor, its toolbar with its sort, filter, group, column, row and files menus, and
 * its panels live here and reach the page only through the interfaces the layers own
 * (`@notorious/canvas/plugin`, `@notorious/app/plugin`); the app's composition hands
 * `TABLES_PAGE` to the page (ADR-0364 and its addendum). Its model, the table's definition and its
 * writers, is the `./model` entry (ADR-0368); its wire shape, its stored data's readers and its
 * layout stay the core's. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-tables";

export { TABLE_KIND, TABLES_COMMANDS, TABLES_PAGE } from "./src/tablesPage.ts";
export { TableCells } from "./src/tableCells.ts";
