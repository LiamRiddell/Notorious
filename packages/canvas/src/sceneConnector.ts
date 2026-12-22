/**
 * @module
 * A connector as the scene draws it, and as the burial of lines among the cards reads it
 * (ADR-0125): its ends, labels, bends, anchors, style, stacking key and lock, the most buried
 * lines a frame draws, and a connector's burial record. Kept apart from `scene.ts`, which
 * re-exports it, so the scene stays within its size.
 */
import type {
  ConnectorAnchor,
  ConnectorLabel,
  ConnectorPath,
  ConnectorStyle,
  ConnectorTarget,
  Waypoint,
} from "@notorious/model/blocks";
import { type BuriedLine, steppedBounds } from "./lineBurial.ts";

/**
 * A connector as the scene draws it.
 */
export interface SceneConnector {
  readonly id: string;
  /**
   * The block each end attaches to, or the point on the board where a free end lies (ADR-0089).
   */
  readonly from: ConnectorTarget;
  readonly to: ConnectorTarget;
  readonly label: string;
  /**
   * Its labels along the line (ADR-0176), left out when it has none.
   */
  readonly labels?: readonly ConnectorLabel[];
  /**
   * The points its line bends through (ADR-0198), left out when it bends nowhere.
   */
  readonly waypoints?: readonly Waypoint[];
  /**
   * Where each end attaches to its block (ADR-0083); a connector that names none attaches `auto`.
   */
  readonly fromAnchor?: ConnectorAnchor;
  readonly toAnchor?: ConnectorAnchor;
  /**
   * How it is drawn (ADR-0100): the style fields it sets, each left out drawn at its default.
   */
  readonly style?: ConnectorStyle;
  /**
   * Its stacking key (ADR-0070), which places it among the cards (ADR-0125); one left out, or
   * empty, stacks under every keyed item.
   */
  readonly z?: string;
  /**
   * Whether it is locked in place and who locked it (#1099, ADR-0300); left out when it is not.
   * A locked line shows a padlock, offers no end or bend handles and takes no label.
   */
  readonly locked?: true;
  readonly lockedBy?: { readonly kind: "person" | "agent"; readonly name: string };
}

/**
 * The most buried connectors drawn among the cards' sprites below the card level (ADR-0125); any
 * beyond draw over the cards with the rest, so a hostile board cannot make a Graphics a line.
 */
export const MAX_BURIED_STROKES = 1_000;

/**
 * The most buried connectors the card layer draws between its cards in one frame (ADR-0125);
 * any beyond on screen draw over the cards with the rest.
 */
export const MAX_BURIED_LINES = 300;

/**
 * A connector as burial reads it: its key, the place of the board layer it draws on (ADR-0134),
 * its ends, and its path's rectangle widened to whole steps, so a zoom that changes its width
 * leaves it as it was.
 */
export function buriedLine(
  connector: SceneConnector,
  path: ConnectorPath,
  level = 0,
): BuriedLine {
  return {
    id: connector.id,
    z: connector.z ?? "",
    ...(level === 0 ? {} : { level }),
    bounds: steppedBounds(path.bounds),
    from: connector.from,
    to: connector.to,
    ...(connector.fromAnchor === undefined ? {} : { fromAnchor: connector.fromAnchor }),
    ...(connector.toAnchor === undefined ? {} : { toAnchor: connector.toAnchor }),
  };
}
