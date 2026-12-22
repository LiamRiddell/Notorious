/**
 * @module
 * Everything the export extras plugin hands the page (ADR-0364): its commands, and how Copy as
 * image runs on the board's screen. The picture itself is painted by the page's clipboard
 * (`PluginPort.copyImage`), which also paints what the core asks a window for (its own exports,
 * a Mermaid diagram's PNG), so the painting stays the core's and the plugin owns the command.
 * The rows that run it (the selection menu's Copy as image and Export as image, the export
 * dialog's PNG and PDF) stay in the shared menus and the dialog, shown only while the plugin is
 * on (`pluginRows.ts`, `exportDialog.tsx`).
 */
import type { PagePlugin, PluginHandler, PluginPort } from "@notorious/app/plugin";
import { COPY_IMAGE_INPUT, EXPORT_EXTRAS_COMMANDS } from "./exportCommands.ts";

/**
 * `app.selection.copy_image`: copies a PNG of the selection in the theme asked for, the screen's
 * when none is named. Always available, so with nothing selected Ctrl+Shift+C says what to do.
 */
function copyImage(input: unknown, port: PluginPort): void {
  port.copyImage(COPY_IMAGE_INPUT.read(input, "input").theme);
}

/**
 * The export extras plugin's view command handlers, by name.
 */
export const EXPORT_EXTRAS_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.selection.copy_image": { run: copyImage },
});

/**
 * The export extras plugin's page parts.
 */
export const EXPORT_EXTRAS_PAGE: PagePlugin = Object.freeze({
  plugin: "exportExtras",
  commands: EXPORT_EXTRAS_COMMANDS,
  handlers: EXPORT_EXTRAS_HANDLERS,
});
