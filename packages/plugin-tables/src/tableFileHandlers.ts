/**
 * @module
 * How the tables plugin's row file view commands run on the board's screen (#1411, ADR-0400): each
 * reaches the plugin's board editor on this board through the port (`editorCommand`), where a
 * row's files are attached and saved (`rowFiles.ts`). A board with no editor of this plugin runs
 * nothing.
 */
import type { PluginHandler } from "@notorious/app/plugin";

/**
 * The handler that hands command `name` to the board's editor.
 */
function onEditor(name: string): PluginHandler {
  return { run: (input, port) => void port.editorCommand?.(name, input) };
}

/**
 * The row file view commands' handlers, by name.
 */
export const TABLE_FILE_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.table.row.attach": onEditor("app.table.row.attach"),
  "app.table.file.download": onEditor("app.table.file.download"),
});
