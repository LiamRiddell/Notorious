/**
 * @module
 * The right-click menu of a selection of connectors (#31), in the reference whiteboard's order: Add
 * label (a new label on the one selected line, typed where it sits, `app.line.label`, #67, dimmed
 * for several), Line type (straight or
 * elbowed), Start of line and End of line (each cap), Reverse direction, Reset path (a bent line
 * alone), then Delete. Each row runs
 * a registered command once for every selected connector, as one change and one undo step: the
 * toolbar's own `board.connector.style` and `board.connector.reverse`. A row shows the value the
 * selected connectors share with a check, and none when they differ. Add label waits for the label
 * to be edited where it sits on the line (#67). The rows are the connectors plugin's (ADR-0397):
 * the core's `connectorMenu` asks for them only while the plugin is on, and adds Lock, Set as
 * default and Delete itself.
 */
import {
  CONNECTOR_CAPS,
  type ConnectorCap,
  LINE_SHAPES,
  resolveConnectorStyle,
} from "@notorious/model/blocks";
import { capName, type MenuRow, type SceneConnector } from "@notorious/app/plugin";
import { translate } from "./connectorsWords.ts";
import { REVERSE_ICON } from "./capIcons.ts";

/**
 * Why Add label is dimmed for several lines: a label is typed on one line at a time.
 */
export function oneLineToLabel(): string {
  return translate("line.selectOneLine");
}

/**
 * The value every connector reads for `pick`, or undefined when they differ.
 */
function shared<Value>(
  connectors: readonly SceneConnector[],
  pick: (connector: SceneConnector) => Value,
): Value | undefined {
  const values = new Set(connectors.map(pick));
  return values.size === 1 ? [...values][0] : undefined;
}

/**
 * A row setting `patch` on every connector in `ids`.
 */
function styleRow(
  id: string,
  label: string,
  ids: readonly string[],
  patch: Readonly<Record<string, string>>,
  checked: boolean,
): MenuRow {
  return {
    id,
    label,
    checked,
    does: { command: "board.connector.style", input: { ids, patch } },
  };
}

/**
 * The submenu of one end's caps, the shared one checked.
 */
function capRow(connectors: readonly SceneConnector[], field: "startCap" | "endCap"): MenuRow {
  const ids = connectors.map((connector) => connector.id);
  const current = shared(connectors, (connector) => resolveConnectorStyle(connector.style)[field]);
  const start = field === "startCap";
  return {
    id: start ? "line-start" : "line-end",
    label: translate(start ? "line.startOfLine" : "line.endOfLine"),
    icon: start ? "arrow-left" : "arrow-right",
    does: {
      items: CONNECTOR_CAPS.map((cap: ConnectorCap) =>
        styleRow(
          `${field}.${cap}`,
          capName(cap),
          ids,
          { [field]: cap },
          cap === current,
        )
      ),
    },
  };
}

/**
 * Reset path (#102, ADR-0198): takes every bend out of one selected line so it runs its shape's
 * own path again, as one `board.connector.waypoints.set` with no points. Offered for a single line
 * that has waypoints; a command sets one line's points, so several lines have no such row.
 */
function resetPathRow(connectors: readonly SceneConnector[]): readonly MenuRow[] {
  const [only] = connectors;
  if (connectors.length !== 1 || only === undefined) return [];
  if ((only.waypoints?.length ?? 0) === 0) return [];
  return [{
    id: "line-reset-path",
    label: translate("line.resetPath"),
    icon: "waypoints",
    does: { command: "board.connector.waypoints.set", input: { id: only.id, points: [] } },
  }];
}

/**
 * The connector menu's rows for the connectors selected, in two sections: the line's own rows,
 * then Delete. With no connector given, Delete alone.
 */
export function connectorRows(
  connectors: readonly SceneConnector[],
  deleteRow: MenuRow,
): readonly (readonly MenuRow[])[] {
  if (connectors.length === 0) return [[deleteRow]];
  const ids = connectors.map((connector) => connector.id);
  const shape = shared(connectors, (connector) => resolveConnectorStyle(connector.style).shape);
  const lineType: MenuRow = {
    id: "line-type",
    label: translate("line.lineType"),
    icon: "spline",
    does: {
      items: LINE_SHAPES.map((type) =>
        styleRow(
          `shape.${type}`,
          translate("line.word", { word: type }),
          ids,
          { shape: type },
          shape === type,
        )
      ),
    },
  };
  const reverse: MenuRow = {
    id: "line-reverse",
    label: translate("line.reverseDirection"),
    icon: REVERSE_ICON,
    does: { command: "board.connector.reverse", input: { ids } },
  };
  const label: MenuRow = {
    id: "line-label",
    label: translate("line.addLabel"),
    icon: "type",
    does: { command: "app.line.label", input: { add: true } },
    ...(connectors.length === 1 ? {} : { disabled: oneLineToLabel() }),
  };
  return [[
    label,
    lineType,
    capRow(connectors, "startCap"),
    capRow(connectors, "endCap"),
    reverse,
    ...resetPathRow(connectors),
    floatRow(connectors),
  ], [deleteRow]];
}

/**
 * Why Float ends is dimmed: no selected line has an end pinned to a side or a point.
 */
export function endsFloat(): string {
  return translate("line.endsFloat");
}

/**
 * Float ends (#523, ADR-0208): every pinned end of the selected lines leaves its block where the
 * line toward the other end crosses the outline, as one `board.connector.float`; dimmed with the
 * reason when none is pinned.
 */
function floatRow(connectors: readonly SceneConnector[]): MenuRow {
  const row: MenuRow = {
    id: "line-float",
    label: translate("line.floatEnds"),
    icon: "move",
    does: {
      command: "board.connector.float",
      input: { ids: connectors.map((connector) => connector.id) },
    },
  };
  return connectors.some(pinned) ? row : { ...row, disabled: endsFloat() };
}

/**
 * Whether a line has an end on a block pinned to a side or a point, not floating.
 */
function pinned(connector: SceneConnector): boolean {
  const from = typeof connector.from === "string" && (connector.fromAnchor ?? "auto") !== "auto";
  const to = typeof connector.to === "string" && (connector.toAnchor ?? "auto") !== "auto";
  return from || to;
}
