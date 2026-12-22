/**
 * @module
 * How the shared context toolbar and style panel read the selected lines' style (#62, ADR-0100):
 * the lines a control reads, the value they share for a style field or `mixed`, the colors they
 * are drawn in, the connector field a stroke panel's field stands for, a cap's name, and the line
 * style as rows of the More menu when the bar has no room for its popover. The line's own toolbar
 * and menu are the connectors plugin's (ADR-0397); these stay the core's because the shared
 * toolbar, the style panel and the plugin's sections all read them, as `groupRefusal.ts` stays.
 * Each reads only the selection as drawn, never a plugin.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["SelectionView.connectors"] --> VALUE["connectorValue, connectorColors"]
 *   VALUE --> TOOLBAR["selectionToolbar.ts: the line style popover"]
 *   VALUE --> PANEL["stylePanel.tsx: connectorField"]
 *   VALUE --> ROWS["lineRows: More's rows, one board.connector.style each"]
 * ```
 */
import {
  type ConnectorCap,
  type ConnectorStyleField,
  LINE_STROKES,
  resolveConnectorStyle,
} from "@notorious/model/blocks";
import type { SceneConnector } from "@notorious/canvas";
import type { MenuRow, SelectionView } from "./shared/contract.ts";
import { choiceWords } from "./shared/styleSections.ts";
import { translate } from "./shared/worded.ts";

/**
 * The selected connectors a control reads.
 */
export function selectedConnectors(selection: SelectionView): readonly SceneConnector[] {
  return selection.connectors ?? [];
}

/**
 * The value every selected connector reads for `field`, its default where it sets none, `mixed`
 * when they differ, or undefined with none selected.
 */
export function connectorValue(
  connectors: readonly SceneConnector[],
  field: ConnectorStyleField,
): string | number | "mixed" | undefined {
  let found: string | number | undefined;
  for (const connector of connectors) {
    const value = resolveConnectorStyle(connector.style)[field];
    if (found === undefined) found = value;
    else if (found !== value) return "mixed";
  }
  return found;
}

/**
 * Each color the selected connectors are drawn in, none twice, in the selection's order.
 */
export function connectorColors(connectors: readonly SceneConnector[]): string[] {
  return [...new Set(connectors.map((connector) => resolveConnectorStyle(connector.style).color))];
}

/**
 * The name of each cap a picker offers, in the reference whiteboard's order, as a screen reader
 * says it (#90): one message over the cap's key.
 */
export function capName(cap: ConnectorCap): string {
  return translate("line.cap", { cap });
}

/**
 * The connector field a stroke panel's field stands for, on the line style item.
 */
export function connectorField(field: string): ConnectorStyleField | null {
  switch (field) {
    case "border":
      return "color";
    case "borderOpacity":
      return "opacity";
    case "borderStyle":
      return "stroke";
    case "borderWidth":
      return "width";
    default:
      return null;
  }
}

/**
 * The widths the More menu offers a line, as the stroke popover's presets.
 */
export const LINE_WIDTH_PRESETS = Object.freeze([1, 2, 4, 8, 12, 24]);

/**
 * The line style as rows of the More menu, for when the bar has no room for its popover: the
 * line styles, then the widths, the one the selection has checked, each row one
 * `board.connector.style` for every selected connector.
 */
export function lineRows(selection: SelectionView): MenuRow[] {
  const connectors = selectedConnectors(selection);
  const ids = connectors.map((connector) => connector.id);
  const row = (field: "stroke" | "width", value: string | number, now: unknown): MenuRow => ({
    id: `line.${field}.${value}`,
    label: field === "width" ? translate("line.width", { width: value }) : choiceWords(value),
    ...(now === value ? { checked: true } : {}),
    does: { command: "board.connector.style", input: { ids, patch: { [field]: value } } },
  });
  const stroke = connectorValue(connectors, "stroke");
  const width = connectorValue(connectors, "width");
  return [
    ...LINE_STROKES.map((value) => row("stroke", value, stroke)),
    ...LINE_WIDTH_PRESETS.map((value) => row("width", value, width)),
    ...jumpsRows(connectors, ids),
    ...avoidRows(connectors, ids),
  ];
}

/**
 * The words the Line jumps row gives when it is dimmed.
 */
function noJumpsOnCurves(): string {
  return translate("line.noJumpsOnCurves");
}

/**
 * The Line jumps row of the More menu (#165, ADR-0224): a toggle that sets `jumps` on every
 * selected connector, on unless they all have it on already. It is dimmed when every selected
 * connector is curved, since a curved line draws plain crossings; with straight and curved lines
 * mixed it sets all of them and the curved ones keep drawing plain crossings.
 */
function jumpsRows(connectors: readonly SceneConnector[], ids: readonly string[]): MenuRow[] {
  if (connectors.length === 0) return [];
  const on = connectors.every((connector) => resolveConnectorStyle(connector.style).jumps === "on");
  const curved = connectors.every((connector) =>
    resolveConnectorStyle(connector.style).shape === "curved"
  );
  return [{
    id: "line.jumps",
    label: translate("line.lineJumps"),
    ...(on ? { checked: true } : {}),
    ...(curved ? { disabled: noJumpsOnCurves() } : {}),
    does: {
      command: "board.connector.style",
      input: { ids, patch: { jumps: on ? "off" : "on" } },
    },
  }];
}

/**
 * The words the Go around blocks row gives when it is dimmed.
 */
function avoidNeedsElbows(): string {
  return translate("line.avoidNeedsElbows");
}

/**
 * The Go around blocks row of the More menu (#522, ADR-0251): a toggle that sets `avoid` on every
 * selected connector, on unless they all have it on already. It is dimmed when no selected
 * connector is elbowed, since a straight or curved line is not routed around blocks; with
 * elbowed and other lines mixed it sets all of them and only the elbowed ones go around.
 */
function avoidRows(connectors: readonly SceneConnector[], ids: readonly string[]): MenuRow[] {
  if (connectors.length === 0) return [];
  const on = connectors.every((connector) => resolveConnectorStyle(connector.style).avoid === "on");
  const elbowed = connectors.some((connector) =>
    resolveConnectorStyle(connector.style).shape === "elbowed"
  );
  return [{
    id: "line.avoid",
    label: translate("line.goAroundBlocks"),
    ...(on ? { checked: true } : {}),
    ...(elbowed ? {} : { disabled: avoidNeedsElbows() }),
    does: {
      command: "board.connector.style",
      input: { ids, patch: { avoid: on ? "off" : "on" } },
    },
  }];
}
