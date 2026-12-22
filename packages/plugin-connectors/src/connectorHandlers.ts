/**
 * @module
 * How the connectors plugin's view commands run on the board's screen (#1544, ADR-0393), each
 * through the board's port (`PluginPort`) as the page ran them before: Set as default keeps the one
 * selected line's style for every new line on this board (#200), Add text to a line opens a label
 * on the one selected line (#67), and the style of the line being drawn is set for the drag (#515).
 * The first two are offered only while one line and no block is selected.
 */
import type { PluginHandler, PluginPort } from "@notorious/app/plugin";
import { CONNECTOR_PREVIEW_STYLE_INPUT, LINE_LABEL_INPUT } from "./connectorViews.ts";

/**
 * Whether exactly one line, and no block, is selected.
 */
function oneLine(_: unknown, port: PluginPort): boolean {
  return port.selection.length === 0 && port.connectorSelection.length === 1;
}

/**
 * The connectors plugin's view command handlers, by name.
 */
export const CONNECTOR_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.connector.set_default": {
    run: (_, port) => void port.setDefaultLine(),
    available: oneLine,
  },
  "app.line.label": {
    run: (input, port) =>
      void port.editLineLabel(LINE_LABEL_INPUT.read(input, "input").add === true),
    available: oneLine,
  },
  "app.view.connector_preview_style": {
    run: (input, port) =>
      port.setConnectorPreviewStyle(CONNECTOR_PREVIEW_STYLE_INPUT.read(input, "input").style),
  },
});
