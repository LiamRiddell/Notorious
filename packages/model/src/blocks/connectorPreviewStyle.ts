/**
 * @module
 * The style of the connector line drawn while a connector is being dragged out (#515). The line
 * takes the connector style the person has chosen, each field read on its own so one malformed
 * field costs only itself, and a field left out or unreadable reads as the default. A preview is
 * never fainter than `MIN_PREVIEW_OPACITY`, so a line chosen at zero opacity still shows where
 * the drag is going. The route of the line is not part of the style: a line being drawn runs as
 * `board.connector.add` will make it.
 *
 * ```mermaid
 * flowchart LR
 *   CHOSEN["Chosen style, from outside"] -->|"plainConnectorStyle"| READ["Fields that read"]
 *   READ -->|"resolveConnectorStyle"| WHOLE["Every field, defaults filled"]
 *   WHOLE -->|"opacity floor"| PREVIEW["Style the preview line is drawn in"]
 * ```
 */
import { CONNECTOR_STYLE_DEFAULTS, resolveConnectorStyle } from "@notorious/protocol";
import type { ConnectorStyle, ResolvedConnectorStyle } from "@notorious/protocol";
import { plainConnectorStyle } from "./connectorStyle.ts";

/**
 * The lowest opacity a connector preview is drawn at, so a line chosen transparent still shows.
 */
export const MIN_PREVIEW_OPACITY = 0.25;

/**
 * The chosen style's fields that read; a value whose getter throws reads as no field.
 */
function readChosen(chosen: unknown): ConnectorStyle {
  try {
    return plainConnectorStyle(chosen);
  } catch (error) {
    // A hostile value's getter threw: the preview draws the default style instead, and what it
    // threw goes to the watchdog of the thread it runs on.
    reportError(error);
    return {};
  }
}

/**
 * The style the in-progress connector line is drawn in: the chosen style read field by field
 * (anything that is not a style, or a field that is malformed, reads as the default), with the
 * opacity raised to `MIN_PREVIEW_OPACITY` where it is lower. Never throws, whatever it is given.
 */
export function previewConnectorStyle(chosen: unknown): ResolvedConnectorStyle {
  const style = resolveConnectorStyle(readChosen(chosen));
  if (style.opacity >= MIN_PREVIEW_OPACITY) return style;
  return { ...style, opacity: MIN_PREVIEW_OPACITY };
}

/**
 * The style a preview takes when nothing is chosen: every field at its default.
 */
export const DEFAULT_PREVIEW_STYLE: ResolvedConnectorStyle = Object.freeze({
  ...CONNECTOR_STYLE_DEFAULTS,
});
