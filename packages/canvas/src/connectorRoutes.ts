/**
 * @module
 * Where every connector runs, kept as the board changes (#52): the connectors by id, which
 * connectors end on each block, and each connector's path. A board change routes every
 * connector again; a gesture routes again only the connectors that end on the blocks it moves,
 * so dragging 200 blocks among 10,000 costs the connectors of those 200, and a block at the hub
 * of 10,000 connectors costs those 10,000 and no more. Pure, so tests and the benchmark route
 * without a renderer.
 *
 * Each connector also keeps the ends it worked out with what they came from (#159): the
 * connector and each end's block as the board holds them (both immutable, compared by identity)
 * and the size the card layer measured each block at. Working out an end walks the block's
 * outline, which over 5,000 connectors costs more than a frame has; so a connector whose inputs
 * did not change keeps its ends, and a new width only puts new caps on them. A connector whose end
 * is dragged, or whose block a gesture moves, has no source and is worked out fresh. Each
 * connector is drawn at its own width with its own caps (ADR-0100), which the scene gives as its
 * look.
 *
 * ```mermaid
 * flowchart LR
 *   BOARD["Board change"] -->|"routeAll"| PATHS["A path per connector"]
 *   GESTURE["Blocks a gesture moves"] -->|"touching"| LIVE["Their connectors"]
 *   LIVE -->|"route"| PATHS
 * ```
 */
import {
  avoidThrough,
  type ConnectorEnds,
  connectorEnds,
  type ConnectorPath,
  type ConnectorTarget,
  DEFAULT_CAPS,
  type LineShape,
  pathBetween,
  type PathCaps,
  type PathEnd,
  type PathPoint,
  type RouteBox,
  turnedBounds,
} from "@notorious/model/blocks";

/**
 * How one connector's path is worked out: the width it is drawn at, in board units, its caps, and
 * how it runs, straight when left out.
 */
export interface PathLook extends PathCaps {
  readonly width: number;
  readonly shape?: LineShape;
  /**
   * Whether an elbowed line goes around the blocks in its way, each stretch between its waypoints
   * too (#522).
   */
  readonly avoid?: boolean;
}

/**
 * The blocks near an area that a line avoids, other than `skip`, its own two blocks: their boxes
 * as drawn, those hidden, folded away or frames left out.
 */
export type ObstaclesNear = (area: RouteBox, skip: readonly string[]) => readonly RouteBox[];

/**
 * How far past the box of a line's two ends the blocks it may go around are looked for: a
 * fraction of the box's longer side, at least the floor and at most the ceiling, in board units.
 */
const REACH_FRACTION = 0.5;
const REACH_FLOOR = 256;
const REACH_CEILING = 4096;

/**
 * The longest a line is, along either axis, and the most corners it has for blocks to be looked
 * for around it, in board units.
 */
export const MAX_AVOID_SPAN = 16_384;
const MAX_AVOID_CORNERS = 8;

/**
 * The most avoiding connectors worked out again while a gesture moves other blocks: of those whose
 * search area holds a moved block, this many; the rest are worked out when it ends.
 */
export const MAX_LIVE_AVOIDERS = 512;

/**
 * Each connector's look, or one width every connector is drawn at with the default caps.
 */
export type LookOf<Connector> = number | ((connector: Connector) => PathLook);

/**
 * No waypoints: a line that bends nowhere.
 */
const NO_WAYPOINTS: readonly PathPoint[] = Object.freeze([]);

/**
 * The look of a connector drawn as the defaults draw it, two units wide.
 */
const DEFAULT_LOOK: PathLook = Object.freeze({ ...DEFAULT_CAPS, width: 2 });

/**
 * Whether two looks work out the same path.
 */
function sameLook(one: PathLook, other: PathLook): boolean {
  return one.width === other.width && one.startCap === other.startCap &&
    one.endCap === other.endCap && (one.stroke ?? "solid") === (other.stroke ?? "solid") &&
    sameShape(one, other) && (one.avoid ?? false) === (other.avoid ?? false);
}

/**
 * Whether two looks run the same way, so their ends and corners are the same.
 */
function sameShape(one: PathLook, other: PathLook): boolean {
  return (one.shape ?? "straight") === (other.shape ?? "straight") &&
    (one.avoid ?? false) === (other.avoid ?? false);
}

/**
 * What one end of a connector is worked out from: its block as the board holds it (or a free
 * end's point), and the width and height the card layer measured it at, if it did.
 */
export interface EndSource {
  readonly block: object;
  readonly w: number | undefined;
  readonly h: number | undefined;
}

/**
 * What a connector's path is worked out from: the connector as the board holds it (its anchors
 * with it), and each end's source. It may be one object the caller fills again for each
 * connector: a route keeps a copy.
 */
export interface RouteSource {
  readonly connector: object;
  readonly from: EndSource;
  readonly to: EndSource;
}

/**
 * Whether two end sources are the same block at the same measured size.
 */
function sameEnd(one: EndSource, other: EndSource): boolean {
  return one.block === other.block && one.w === other.w && one.h === other.h;
}

/**
 * Whether a connector's ends can be kept: the same connector between the same ends.
 */
export function sameSource(one: RouteSource, other: RouteSource): boolean {
  return one.connector === other.connector && sameEnd(one.from, other.from) &&
    sameEnd(one.to, other.to);
}

/**
 * A copy of a route's source, so a source the caller fills again can be kept.
 */
function copyOf(source: RouteSource): RouteSource {
  return {
    connector: source.connector,
    from: { block: source.from.block, w: source.from.w, h: source.from.h },
    to: { block: source.to.block, w: source.to.w, h: source.to.h },
  };
}

/**
 * A connector's ends as last worked out, and what from.
 */
interface KeptEnds {
  readonly source: RouteSource;
  ends: ConnectorEnds | null;
  look: PathLook;
  path: ConnectorPath | null;
}

/**
 * What a connector's path comes from, or null while it is moving.
 */
export type SourceOf<Connector extends RoutedConnector> = (
  connector: Connector,
) => RouteSource | null;

/**
 * A connector as the routes read it: its two ends, each a block or a free end's point (ADR-0089).
 */
export interface RoutedConnector {
  readonly id: string;
  readonly from: ConnectorTarget;
  readonly to: ConnectorTarget;
  /**
   * The points its line bends through (ADR-0198); left out for a line that bends nowhere.
   */
  readonly waypoints?: readonly PathPoint[];
  /**
   * Whether it is locked in place (#1099); left out when it is not.
   */
  readonly locked?: true;
}

/**
 * The blocks a connector ends on: none, one or two, a free end ending on none.
 */
function blocksOf(connector: RoutedConnector): string[] {
  return [connector.from, connector.to].filter((end) => typeof end === "string");
}

/**
 * The two ends of a connector as drawn now, or undefined when either block is not there.
 */
export type EndsOf<Connector extends RoutedConnector> = (
  connector: Connector,
) => readonly [PathEnd, PathEnd] | undefined;

/**
 * Cuts a connector's path to what the clipping frames around its ends show (#1102): the path
 * whole, a cut path, or null when none of it shows.
 */
export type ClipPath<Connector extends RoutedConnector> = (
  connector: Connector,
  path: ConnectorPath,
) => ConnectorPath | null;

/**
 * The connectors of one board and the path each runs along.
 */
export class ConnectorRoutes<Connector extends RoutedConnector> {
  readonly #connectors = new Map<string, Connector>();
  /**
   * The connectors locked in place (#1099), kept as connectors come and go, so the badges and the
   * gestures ask a set rather than read every connector.
   */
  readonly #locked = new Set<string>();
  readonly #byBlock = new Map<string, Set<string>>();
  readonly #paths = new Map<string, ConnectorPath>();
  /**
   * The paths a clipping frame cut (#1102), as they ran before.
   */
  readonly #whole = new Map<string, ConnectorPath>();
  readonly #kept = new Map<string, KeptEnds>();
  /**
   * The waypoints a drag shows ahead of the board's, by connector (ADR-0198).
   */
  readonly #bent = new Map<string, readonly PathPoint[]>();
  /**
   * The connectors last routed to avoid blocks, and what each avoiding route was worked out from
   * (#522), so the same ends among the same blocks are not searched again.
   */
  readonly #avoiding = new Set<string>();
  readonly #around = new Map<string, AroundKept>();
  /**
   * The area each avoiding connector last looked for blocks in, so a gesture works out again only
   * the lines a moved block can matter to.
   */
  readonly #reaches = new Map<string, RouteBox>();
  #obstacles: ObstaclesNear | null = null;
  /**
   * How a path is cut by the clipping frames its ends sit in (#1102), or null for none.
   */
  #clip: ClipPath<Connector> | null = null;
  /**
   * Whether the route now being worked out is one in which no block has moved since the last (a
   * zoom step), so an avoiding line keeps what it was searched from without asking for blocks.
   */
  #still = false;
  /**
   * How many connectors walked their outlines so far, for tests.
   */
  #worked = 0;

  /**
   * How many connectors walked their outlines so far.
   */
  get worked(): number {
    return this.#worked;
  }

  /**
   * Every connector, by id.
   */
  get connectors(): ReadonlyMap<string, Connector> {
    return this.#connectors;
  }

  /**
   * The ids of the connectors locked in place (#1099).
   */
  get locked(): ReadonlySet<string> {
    return this.#locked;
  }

  /**
   * Each connector's path as last routed, by id; none for one with no length or a block gone.
   */
  get paths(): ReadonlyMap<string, ConnectorPath> {
    return this.#paths;
  }

  /**
   * A connector's path before any clipping frame cut it (#1102), or as it runs when none did.
   */
  wholePath(id: string): ConnectorPath | undefined {
    return this.#whole.get(id) ?? this.#paths.get(id);
  }

  /**
   * Gives the routes the blocks a line may avoid (#522); none, as at the start, leaves every line
   * as the elbow router chose.
   */
  avoidWith(obstacles: ObstaclesNear | null): void {
    this.#obstacles = obstacles;
    this.#around.clear();
    for (const id of this.#avoiding) this.#kept.delete(id);
  }

  /**
   * Gives the routes the cut a clipping frame makes of a connector's path (#1102): after a
   * connector is routed its path is passed through `clip`, which answers the path, a cut one or
   * null for none showing. None, as at the start, leaves every path whole.
   */
  clipWith(clip: ClipPath<Connector> | null): void {
    this.#clip = clip;
  }

  /**
   * The connectors last routed to avoid blocks, at most `limit` of them, in the order they were
   * added: the ones to work out again when other blocks move.
   */
  avoiders(limit: number): string[] {
    return [...this.#avoiding].slice(0, limit);
  }

  /**
   * The connectors last routed to avoid blocks whose search area meets one of `areas`, at most
   * `limit` of them, in the order they were added: the lines a block moved to an area can change.
   * A line not yet searched has no area and is always included.
   */
  avoidersNear(areas: readonly RouteBox[], limit: number): string[] {
    const found: string[] = [];
    if (areas.length === 0) return found;
    for (const id of this.#avoiding) {
      const reach = this.#reaches.get(id);
      if (reach === undefined || areas.some((area) => meets(reach, area))) {
        found.push(id);
        if (found.length >= limit) break;
      }
    }
    return found;
  }

  /**
   * Draws connector `id` along `path` in place of the one it worked out (line jumps, #165), which
   * its next route replaces. A connector with no path stays without one.
   */
  draw(id: string, path: ConnectorPath): void {
    if (this.#paths.has(id)) this.#paths.set(id, path);
  }

  /**
   * Replaces every connector.
   */
  load(connectors: Iterable<Connector>): void {
    this.#connectors.clear();
    this.#locked.clear();
    this.#byBlock.clear();
    this.#paths.clear();
    this.#whole.clear();
    this.#kept.clear();
    this.#avoiding.clear();
    this.#around.clear();
    this.#reaches.clear();
    for (const connector of connectors) this.put(connector);
  }

  /**
   * Adds a connector, or replaces it with its new ends.
   */
  put(connector: Connector): void {
    this.remove(connector.id);
    this.#connectors.set(connector.id, connector);
    if (connector.locked === true) this.#locked.add(connector.id);
    for (const block of blocksOf(connector)) {
      const ends = this.#byBlock.get(block);
      if (ends === undefined) this.#byBlock.set(block, new Set([connector.id]));
      else ends.add(connector.id);
    }
  }

  /**
   * Draws connector `id` through `waypoints` ahead of the board's own, or with null as the board
   * has it. The connector is worked out afresh until it is shown as the board has it, which the
   * caller does by giving it no route source meanwhile.
   */
  bend(id: string, waypoints: readonly PathPoint[] | null): void {
    if (waypoints === null) this.#bent.delete(id);
    else this.#bent.set(id, waypoints);
    this.#kept.delete(id);
  }

  /**
   * The waypoints connector `id` is drawn through now: those a drag shows, else the board's.
   */
  waypointsOf(id: string): readonly PathPoint[] {
    return this.#bent.get(id) ?? this.#connectors.get(id)?.waypoints ?? NO_WAYPOINTS;
  }

  /**
   * Takes a connector away.
   */
  remove(id: string): void {
    const connector = this.#connectors.get(id);
    if (connector === undefined) return;
    this.#connectors.delete(id);
    this.#locked.delete(id);
    this.#paths.delete(id);
    this.#whole.delete(id);
    this.#kept.delete(id);
    this.#bent.delete(id);
    this.#avoiding.delete(id);
    this.#around.delete(id);
    this.#reaches.delete(id);
    for (const block of blocksOf(connector)) {
      const ends = this.#byBlock.get(block);
      ends?.delete(id);
      if (ends?.size === 0) this.#byBlock.delete(block);
    }
  }

  /**
   * The connectors that end on any of `blocks`.
   */
  touching(blocks: Iterable<string>): Set<string> {
    const found = new Set<string>();
    for (const block of blocks) {
      for (const id of this.#byBlock.get(block) ?? []) found.add(id);
    }
    return found;
  }

  /**
   * Routes every connector again, each in its look. `still` says no block has moved, appeared or
   * gone since the last route (a zoom step changes only the width), so a line that goes around
   * blocks keeps its route.
   */
  routeAll(
    endsOf: EndsOf<Connector>,
    look: LookOf<Connector>,
    sourceOf?: SourceOf<Connector>,
    still = false,
  ): void {
    this.#paths.clear();
    this.#whole.clear();
    this.route(this.#connectors.keys(), endsOf, look, sourceOf, still);
  }

  /**
   * Routes connectors `ids` again, each in its look; `still` as for `routeAll`.
   */
  route(
    ids: Iterable<string>,
    endsOf: EndsOf<Connector>,
    look: LookOf<Connector>,
    sourceOf?: SourceOf<Connector>,
    still = false,
  ): void {
    this.#still = still;
    try {
      this.#routeEach(ids, endsOf, look, sourceOf);
    } finally {
      this.#still = false;
    }
  }

  /**
   * Routes connectors `ids` again, each in its look.
   */
  #routeEach(
    ids: Iterable<string>,
    endsOf: EndsOf<Connector>,
    look: LookOf<Connector>,
    sourceOf?: SourceOf<Connector>,
  ): void {
    const fixed = typeof look === "number" ? { ...DEFAULT_CAPS, width: look } : DEFAULT_LOOK;
    const lookOf = typeof look === "number" ? () => fixed : look;
    for (const id of ids) {
      const connector = this.#connectors.get(id);
      const path = connector === undefined
        ? null
        : this.#pathOf(id, connector, endsOf, lookOf(connector), sourceOf?.(connector) ?? null);
      const shown = path === null || connector === undefined || this.#clip === null
        ? path
        : this.#clip(connector, path);
      // A path a clipping frame cut is kept whole too, for the picture of a selection (#1102).
      if (path !== null && shown !== path) this.#whole.set(id, path);
      else this.#whole.delete(id);
      if (shown === null) this.#paths.delete(id);
      else this.#paths.set(id, shown);
    }
  }

  /**
   * One connector's path in `look`: its kept ends when its source is the one they were worked
   * out from (the same path again in the same look), else ends worked out afresh, kept when it
   * has a source.
   */
  #pathOf(
    id: string,
    connector: Connector,
    endsOf: EndsOf<Connector>,
    look: PathLook,
    source: RouteSource | null,
  ): ConnectorPath | null {
    const kept = this.#kept.get(id);
    const avoids = look.avoid === true && look.shape === "elbowed";
    if (avoids) this.#avoiding.add(id);
    else this.#avoiding.delete(id);
    // A line that avoids blocks is worked out again, as the blocks near it may have moved, unless
    // none has.
    const reusable = !avoids || this.#still;
    if (reusable && source !== null && kept !== undefined && sameSource(kept.source, source)) {
      if (!sameLook(kept.look, look)) {
        // Another shape runs another way: its ends and corners are worked out again.
        if (!sameShape(kept.look, look)) kept.ends = this.#endsOf(connector, endsOf, look);
        kept.look = look;
        kept.path = kept.ends === null ? null : pathOn(kept.ends, look);
      }
      return kept.path;
    }
    const ends = this.#endsOf(connector, endsOf, look);
    const path = ends === null ? null : pathOn(ends, look);
    if (source === null) this.#kept.delete(id);
    else this.#kept.set(id, { source: copyOf(source), ends, look, path });
    return path;
  }

  /**
   * A connector's ends and corners worked out afresh in `look`'s shape.
   */
  #endsOf(
    connector: Connector,
    endsOf: EndsOf<Connector>,
    look: PathLook,
  ): ConnectorEnds | null {
    this.#worked++;
    const given = endsOf(connector);
    if (given === undefined) return null;
    const waypoints = this.waypointsOf(connector.id);
    const ends = connectorEnds(given[0], given[1], look.shape, waypoints);
    if (ends === null || look.avoid !== true || look.shape !== "elbowed") return ends;
    return this.#avoidBlocks(connector, given, ends, waypoints);
  }

  /**
   * An elbowed connector's ends with its corners moved off the blocks near it (#522), kept for the
   * same ends among the same blocks.
   */
  #avoidBlocks(
    connector: Connector,
    given: readonly [PathEnd, PathEnd],
    ends: ConnectorEnds,
    waypoints: readonly PathPoint[],
  ): ConnectorEnds {
    const obstacles = this.#obstacles;
    if (obstacles === null || !withinReach(ends)) return ends;
    const own = given.flatMap((end) =>
      "block" in end ? [turnedBounds(end.block, end.block.rotation)] : []
    );
    // The area looked in is kept, so a gesture can tell which lines a moved block matters to.
    const reach = reachOf(ends);
    this.#reaches.set(connector.id, reach);
    const boxes = [...own, ...obstacles(reach, blocksOf(connector))];
    // What the route is worked out from: the waypoints, the elbow route and the blocks near it.
    const key = `${
      waypoints.map((point) => `${point.x},${point.y}`).join(";")
    }|${ends.start.x},${ends.start.y},${ends.end.x},${ends.end.y},${
      ends.via.map((point) => `${point.x},${point.y}`).join(";")
    }|${boxes.map((box) => `${box.x},${box.y},${box.w},${box.h}`).join(";")}`;
    const kept = this.#around.get(connector.id);
    if (kept?.key === key) return { ...ends, via: kept.via };
    const via = avoidThrough({
      start: ends.start,
      end: ends.end,
      via: ends.via,
      obstacles: boxes,
      waypoints,
    });
    this.#around.set(connector.id, { key, via });
    return { ...ends, via };
  }
}

/**
 * A connector's path between its ends and through its corners, in a look.
 */
function pathOn(ends: ConnectorEnds, look: PathLook): ConnectorPath | null {
  return pathBetween(
    ends.start,
    ends.end,
    look.width,
    look,
    ends.via,
    ends.controls,
    ends.sharp === true,
  );
}

/**
 * What an avoiding route was worked out from, and the corners it came to.
 */
interface AroundKept {
  readonly key: string;
  readonly via: readonly PathPoint[];
}

/**
 * Whether a line is short enough to look for blocks around: past `MAX_AVOID_SPAN` units the
 * search area would hold too much of the board, and the line is left as the elbow router chose.
 */
function withinReach(ends: ConnectorEnds): boolean {
  return Math.abs(ends.end.x - ends.start.x) <= MAX_AVOID_SPAN &&
    Math.abs(ends.end.y - ends.start.y) <= MAX_AVOID_SPAN &&
    ends.via.length <= MAX_AVOID_CORNERS;
}

/**
 * Whether two boxes overlap with some area.
 */
function meets(one: RouteBox, other: RouteBox): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h &&
    other.y < one.y + one.h;
}

/**
 * The area to look in for blocks to go around: the box of a line's ends and corners, grown by
 * half its longer side, at least the floor and at most the ceiling.
 */
function reachOf(ends: ConnectorEnds): RouteBox {
  const points = [ends.start, ends.end, ...ends.via];
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const width = Math.max(...xs) - left;
  const height = Math.max(...ys) - top;
  const longer = Math.max(width, height);
  const reach = Math.min(REACH_CEILING, Math.max(REACH_FLOOR, REACH_FRACTION * longer));
  return { x: left - reach, y: top - reach, w: width + 2 * reach, h: height + 2 * reach };
}
