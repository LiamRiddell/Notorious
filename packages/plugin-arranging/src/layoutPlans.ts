/**
 * @module
 * How `board.block.layout` plans against a board (#551, ADR-0130; #552, ADR-0131; #1264, the
 * addendum to ADR-0130): the blocks named are units, as align and tidy take them (a block whose
 * frame or group is also named moves with it), and the connectors among them, a connector from or
 * to a block a frame or group holds counting as the holder's, are what the engine named lays out
 * (`layOutBy`: in ranks, by forces, as a tree or as a mind map); a grid and a packing (#1266) read
 * no connectors and lay the units out by their sizes alone.
 * Each unit moves with everything it holds, as one change and so one undo step; no block changes
 * frame, and a unit already in place is left out.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["ids"] --> UNITS["units: blocks whose frame is not named"]
 *   UNITS --> EDGES["connectors among them, each end read as its unit"]
 *   EDGES --> LAYOUT["layOutBy: layers, force, tree, mindMap, grid or pack"]
 *   LAYOUT --> MOVES["move each unit and what it holds"]
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import {
  boardFitSource,
  CommandError,
  type FitSource,
  type PlanBoard as Board,
} from "@notorious/commands";
import {
  chooseConnectorSides,
  type ConnectorTarget,
  LAYOUT_DIRECTIONS,
  LAYOUT_ENGINE_DIRECTION,
  LAYOUT_ENGINE_SIDES,
  LAYOUT_ENGINES,
  layOutBy,
  type LayoutDirection,
  type LayoutEngine,
  separateOverlaps,
} from "@notorious/model/blocks";
import type { BoardOperation, ConnectorAnchor } from "@notorious/protocol";
import { heldBy, layoutUnits, movesFor, needUnits } from "./alignPlans.ts";

/**
 * The ways a layout runs and the ways it can be worked out, as the command takes them.
 */
export { LAYOUT_DIRECTIONS, LAYOUT_ENGINES };

/**
 * How a layout is worked out: by `engine` (layers unless given), running `direction`, or the
 * engine's own way when none is given; a force layout (#552), a mind map, a grid and a packing
 * (#1266) take no direction.
 */
export interface LayoutChoice {
  readonly engine?: LayoutEngine;
  readonly direction?: LayoutDirection;
  /**
   * How many columns a grid lays the units out in (#1266), or as many as make it nearest a
   * square when not given. Refused for any engine but the grid.
   */
  readonly columns?: number;
  /**
   * With true, after a flow is laid out each connector between two of the units takes the side
   * of each block that faces the other (#548). Refused for a force layout.
   */
  readonly sides?: boolean;
}

/**
 * What a layout reads from the board: blocks and frames as fitting reads them, and the
 * connectors whose blocks are all among a set.
 */
export interface LayoutSource extends FitSource {
  connectorsAmong(ids: ReadonlySet<string>): readonly {
    readonly id?: string;
    readonly from: ConnectorTarget;
    readonly to: ConnectorTarget;
    readonly fromAnchor?: ConnectorAnchor;
    readonly toAnchor?: ConnectorAnchor;
  }[];
}

/**
 * `board` as a layout reads it: as fitting reads it, and its connectors among a set of blocks
 * from the spatial index (#192), so only those are read.
 */
export function boardLayoutSource(board: Board): LayoutSource {
  return { ...boardFitSource(board), connectorsAmong: (ids) => board.connectorsAmong(ids) };
}

/**
 * The unit each block moves with: a unit's own id for itself and everything its frames hold.
 */
function unitsByBlock(
  units: readonly { readonly block: { readonly id: string } }[],
  source: FitSource,
) {
  const unitOf = new Map<string, string>();
  for (const { block } of units) {
    unitOf.set(block.id, block.id);
    for (const held of heldBy(block.id, source)) {
      if (!unitOf.has(held.id)) unitOf.set(held.id, block.id);
    }
  }
  return unitOf;
}

/**
 * Refuses what `engine` cannot take: a direction for an engine that runs no way, `sides` for one
 * that lays out no flow, and columns for any but the grid.
 */
function refuseChoice(engine: LayoutEngine, choice: LayoutChoice): void {
  if (LAYOUT_ENGINE_DIRECTION[engine] === null && choice.direction !== undefined) {
    throw new CommandError("invalid", `direction: a ${engine} layout runs no way, so takes none`);
  }
  if (!LAYOUT_ENGINE_SIDES[engine] && choice.sides === true) {
    throw new CommandError("invalid", `sides: a ${engine} layout has no flow to choose sides for`);
  }
  if (engine !== "grid" && choice.columns !== undefined) {
    throw new CommandError("invalid", `columns: only a grid layout takes columns, not ${engine}`);
  }
}

/**
 * The edits that lay the blocks `ids` out as `choice` says (#551, #552, #1264): refused `missing`
 * for a block that is not there and `invalid` for fewer than two units, a block that would pass
 * the board's edge, a direction given to an engine that runs no way, sides to an engine with no
 * flow or columns to any engine but the grid;
 * no edits when every unit is in place already.
 */
export function planLayout(
  ids: readonly string[],
  choice: LayoutChoice,
  source: LayoutSource,
): BoardOperation[] {
  const engine = choice.engine ?? "layers";
  refuseChoice(engine, choice);
  const units = layoutUnits(ids, source);
  needUnits(units, 2, "a layout");
  const unitOf = unitsByBlock(units, source);
  const edges: { from: string; to: string }[] = [];
  const among = source.connectorsAmong(new Set(unitOf.keys()));
  for (const connector of among) {
    // A free end joins nothing (ADR-0129), and an end inside a frame counts as the frame's.
    if (typeof connector.from !== "string" || typeof connector.to !== "string") continue;
    const from = unitOf.get(connector.from);
    const to = unitOf.get(connector.to);
    if (from !== undefined && to !== undefined) edges.push({ from, to });
  }
  const nodes = units.map(({ block }) => block);
  const laid = layOutBy(engine, nodes, edges, choice.direction, choice.columns);
  const places = new Map(laid.map((place) => [place.id, place]));
  const moves = movesFor(
    units.map(({ block }) => {
      const place = places.get(block.id);
      return { block, x: place?.x ?? block.x, y: place?.y ?? block.y };
    }),
    source,
  );
  if (choice.sides !== true) return moves;
  return [...moves, ...sideAnchorEdits(laid, nodes, among)];
}

/**
 * Whether two anchors name the same point on a block.
 */
function sameAnchor(first: ConnectorAnchor, second: ConnectorAnchor): boolean {
  if (typeof first === "string" || typeof second === "string") return first === second;
  return first.x === second.x && first.y === second.y;
}

/**
 * The `reconnect` edits that give each connector joining two laid out units the side of each
 * block that faces the other (#548), measured where the layout puts them. A connector whose end
 * is a block a frame holds, whose unit is not both of its ends, or that already has the anchor
 * is left as it is, and a board over the budget of `chooseConnectorSides` is left whole.
 */
function sideAnchorEdits(
  laid: readonly { readonly id: string; readonly x: number; readonly y: number }[],
  nodes: readonly { readonly id: string; readonly w: number; readonly h: number }[],
  among: ReturnType<LayoutSource["connectorsAmong"]>,
): BoardOperation[] {
  // The sides are chosen where the layout puts the blocks, not where they are now.
  const places = new Map(laid.map((place) => [place.id, place]));
  const placed = nodes.map((node) => ({
    id: node.id,
    w: node.w,
    h: node.h,
    x: places.get(node.id)?.x ?? 0,
    y: places.get(node.id)?.y ?? 0,
  }));
  const edges = among.flatMap((connector) =>
    typeof connector.from === "string" && typeof connector.to === "string"
      ? [{ from: connector.from, to: connector.to }]
      : []
  );
  // Connectors joining the same two blocks in the same direction share the answer for the pair.
  const chosen = new Map<string, { from: ConnectorAnchor; to: ConnectorAnchor }>();
  for (const choice of chooseConnectorSides(placed, edges).choices) {
    chosen.set(`${choice.from}\n${choice.to}`, { from: choice.fromAnchor, to: choice.toAnchor });
  }
  return among.flatMap((connector) => {
    const { from, to } = connector;
    if (typeof from !== "string" || typeof to !== "string") return [];
    return endEdits(connector, chosen.get(`${from}\n${to}`));
  });
}

/**
 * The `reconnect` edits for the ends of one connector whose anchor is not the one chosen; none
 * for a connector with no id, or with no choice made for it.
 */
function endEdits(
  connector: ReturnType<LayoutSource["connectorsAmong"]>[number],
  anchors: { from: ConnectorAnchor; to: ConnectorAnchor } | undefined,
): BoardOperation[] {
  const { id, from, to } = connector;
  if (id === undefined || anchors === undefined || typeof from !== "string") return [];
  if (typeof to !== "string") return [];
  const ends = [
    { end: "from" as const, block: from, anchor: anchors.from, now: connector.fromAnchor },
    { end: "to" as const, block: to, anchor: anchors.to, now: connector.toAnchor },
  ];
  return ends.flatMap(({ end, block, anchor, now }) =>
    now !== undefined && sameAnchor(now, anchor)
      ? []
      : [{ action: "reconnect" as const, id, end, block, anchor }]
  );
}

/**
 * The edits that move the blocks `ids` apart where they overlap (#554, ADR-0137), as units as a
 * layout takes them: a unit that overlaps no other stays, and each that does keeps its place when
 * it is free or moves to the nearest free place `OVERLAP_GAP` from the unit it met. Refused
 * `missing` for a block that is not there and `invalid` for fewer than two units or a block that
 * would pass the board's edge; no edits when nothing overlaps.
 */
export function planSeparate(ids: readonly string[], source: FitSource): BoardOperation[] {
  const units = layoutUnits(ids, source);
  needUnits(units, 2, "removing overlaps");
  const places = new Map(
    separateOverlaps(units.map(({ block }) => block)).map((place) => [place.id, place]),
  );
  return movesFor(
    units.map(({ block }) => {
      const place = places.get(block.id);
      return { block, x: place?.x ?? block.x, y: place?.y ?? block.y };
    }),
    source,
  );
}
