/**
 * @module
 * A connector as a replay reads it at a version (boardHistory.ts): its ends, its labels, its
 * waypoints, its stacking key, its anchors and its style, each read on its own.
 */
import type { LoroMap } from "loro-crdt";
import {
  AUTO_ANCHOR,
  isStackKey,
  readAnchor,
  readTarget,
  readWaypoints,
} from "@notorious/protocol";
import { ITEM_ID } from "./limits.ts";
import { styleField, WAYPOINTS_KEY, waypointsField } from "./boardConnectors.ts";
import { firstLabelText, labelsField, readLabels } from "./connectorLabels.ts";
import { readConnectorStyle } from "./blocks/connectorStyle.ts";
import type { HistoryConnector } from "./boardHistory.ts";

/**
 * A connector's map read as a replay shows it, or null for one whose ends do not read.
 */
export function readConnector(value: LoroMap): HistoryConnector | null {
  const from = readTarget(value.get("from"));
  const to = readTarget(value.get("to"));
  if (from === undefined || to === undefined) return null;
  if ([from, to].some((end) => typeof end === "string" && !ITEM_ID.test(end))) return null;
  const z = value.get("z");
  const labels = readLabels(value);
  return {
    from,
    to,
    label: firstLabelText(labels),
    ...labelsField(labels),
    ...waypointsField(readWaypoints(value.get(WAYPOINTS_KEY))),
    z: isStackKey(z) ? z : "",
    fromAnchor: typeof from === "string" ? readAnchor(value.get("fromAnchor")) : AUTO_ANCHOR,
    toAnchor: typeof to === "string" ? readAnchor(value.get("toAnchor")) : AUTO_ANCHOR,
    ...styleField(readConnectorStyle((key) => value.get(key))),
  };
}
