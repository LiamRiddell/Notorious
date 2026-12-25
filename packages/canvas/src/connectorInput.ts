/**
 * @module
 * Lines with the scene's input (`sceneInput.ts`): a connector drawn from a block, a connection dot
 * or the empty board with the line tool (#73, #113), a selected connector's end dragged to another
 * block or freed (#48, ADR-0089), and its bend handles dragged (#102, ADR-0198).
 */
import {
  type ConnectorAnchor,
  type ConnectorEnd,
  type ConnectorSide,
  type ConnectorTarget,
  type OutlinedBlock,
  type PathEnd,
  sameAnchor,
  sameTarget,
} from "@notorious/model/blocks";
import {
  entryPoint,
  exactEnd,
  freePoint,
  originOf,
  snapAngle,
  snapEnd,
  snapPoints,
} from "./connectorSnap.ts";
import type { Point } from "./camera.ts";
import { withoutWaypoint } from "./bendHandles.ts";
import { BendSnapper } from "./bendSnap.ts";
import {
  type BendGesture,
  bendOwnPoints,
  type BendTarget,
  dragBend,
  isDoublePress,
  startBend,
} from "./bendInput.ts";
import { DRAG_THRESHOLD } from "./inputPointer.ts";
import { NO_DECORATIONS } from "./inputDecorations.ts";
import type { ConnectorEnds } from "./inputHost.ts";
import { boardPoint, type InputContext } from "./inputContext.ts";
import {
  type ConnectGesture,
  type DraggedEnd,
  NOT_DRAGGED,
  type ReconnectGesture,
} from "./inputGestures.ts";

/**
 * How long a line a click of the line tool on the empty board draws, to the right, in board
 * units (#73).
 */
export const CLICK_LINE = 200;

/**
 * The block a connector end at `point` attaches to: the host's `connectTarget`, else `target`.
 */
export function endTarget(context: InputContext, point: Point): string | undefined {
  const host = context.host;
  return host.connectTarget === undefined ? host.target(point) : host.connectTarget(point);
}

/**
 * Starts a line with the line tool at board point `point` (#73): from the connection dot pressed,
 * attached to its side (ADR-0697), else from the block pressed, its start snapped as a dragged end
 * snaps (a side, the outline, or `auto` inside), or free on the empty board. A press that does not
 * travel DRAG_THRESHOLD pixels is a click.
 */
export function startLine(context: InputContext, point: Point, screen: Point): void {
  const host = context.host;
  const dot = host.dotAt(point);
  if (dot !== undefined) {
    startConnect(context, dot.block, dot.side, screen, DRAG_THRESHOLD, true);
    return;
  }
  const id = endTarget(context, point);
  const block = id === undefined ? undefined : host.outlined(id);
  if (id === undefined || block === undefined) {
    startConnect(context, freePoint(point), "auto", screen, DRAG_THRESHOLD, true);
    return;
  }
  const snapped = snapEnd(id, block, point, host.camera().zoom, context.state.modifiers.command);
  startConnect(context, id, snapped?.anchor ?? "auto", screen, DRAG_THRESHOLD, true);
}

/**
 * Starts drawing a connector from `from`, a block attached at `fromAnchor` or a free point.
 */
export function startConnect(
  context: InputContext,
  from: ConnectorTarget,
  fromAnchor: ConnectorAnchor,
  screen: Point,
  threshold: number,
  tool: boolean,
  dot: ConnectorSide | null = null,
): void {
  const moved = threshold === 0;
  context.set({
    kind: "connect",
    from,
    fromAnchor,
    start: screen,
    threshold,
    tool,
    dot,
    moved,
    ...NOT_DRAGGED,
  });
  context.setCursor("crosshair");
}

/**
 * Draws a connector being drawn towards the pointer: over a block other than the one it starts
 * from, its end snaps to that block's side, outline or middle and the block is outlined with
 * its snap points; over the empty board its end is free at the pointer (ADR-0089); over the
 * block it starts from, its end follows the pointer and a release draws nothing.
 */
export function updateConnect(context: InputContext, gesture: ConnectGesture, screen: Point): void {
  const distance = Math.abs(screen.x - gesture.start.x) + Math.abs(screen.y - gesture.start.y);
  if (!gesture.moved && distance < gesture.threshold) return;
  if (!gesture.moved) {
    gesture.moved = true;
    context.set(gesture);
  }
  const host = context.host;
  // Shift holds the line from its start: a free start's point, or the start block's anchor.
  const start = gesture.from;
  const block = typeof start === "string" ? host.outlined(start) : undefined;
  const origin = typeof start !== "string"
    ? start
    : block === undefined
    ? undefined
    : originOf({ block, anchor: gesture.fromAnchor });
  const exclude = typeof start === "string" ? start : undefined;
  const { point, block: over } = dragEnd(context, gesture, screen, exclude, origin);
  const { from, fromAnchor, target } = gesture;
  host.previewConnector({ from, fromAnchor, point, target });
  host.decorate({
    ...NO_DECORATIONS,
    dropTarget: target === null ? null : target.block,
    snapPoints: over === undefined || target === null ? [] : snapPoints(over),
  });
}

/**
 * Drags a connector's end: over a block other than the one at the other end, it snaps to
 * that block's side, outline or middle, and the block is outlined with its snap points; over
 * the empty board the end is free at the pointer (ADR-0089); over the block at the other end
 * it follows the pointer and a release puts the line back.
 */
export function updateReconnect(
  context: InputContext,
  gesture: ReconnectGesture,
  screen: Point,
): void {
  const distance = Math.abs(screen.x - gesture.start.x) + Math.abs(screen.y - gesture.start.y);
  if (!gesture.moved && distance < DRAG_THRESHOLD) return;
  if (!gesture.moved) {
    gesture.moved = true;
    context.set(gesture);
  }
  const host = context.host;
  // The other end is what Shift holds the line from, and its block is no target for this one.
  const ends = host.connectorEnds(gesture.connector);
  const other = ends === undefined ? undefined : otherEnd(context, ends, gesture.end);
  const exclude = ends === undefined ? undefined : gesture.end === "from" ? ends.to : ends.from;
  const { point, block } = dragEnd(
    context,
    gesture,
    screen,
    typeof exclude === "string" ? exclude : undefined,
    other === undefined ? undefined : originOf(other),
  );
  // The line is drawn to where the end would go, and the block it would attach to outlined.
  const { connector, end, target } = gesture;
  host.previewReconnect({ connector, end, point, target });
  host.decorate({
    ...NO_DECORATIONS,
    dropTarget: target === null ? null : target.block,
    snapPoints: block === undefined || target === null ? [] : snapPoints(block),
    gesture: null,
  });
}

/**
 * The other end of a connector whose `end` is dragged, as a path reads it: on its block as
 * drawn, or free at its point; undefined when its block is not on the board.
 */
export function otherEnd(
  context: InputContext,
  ends: ConnectorEnds,
  end: ConnectorEnd,
): PathEnd | undefined {
  const target = end === "from" ? ends.to : ends.from;
  if (typeof target !== "string") return { point: target };
  const block = context.host.outlined(target);
  const anchor = (end === "from" ? ends.toAnchor : ends.fromAnchor) ?? "auto";
  return block === undefined ? undefined : { block, anchor };
}

/**
 * Works out where a dragged end goes with the pointer at `screen`, and keeps it on `dragged`:
 * Shift holds the line from `origin` (the other end) to a 45 degree step; then over a block
 * other than `exclude`, the end attaches as `snapEnd` says, or with Shift where the held line
 * enters the block; over the empty board it is free; over `exclude` it is put back. Answers
 * where the end is drawn and the block it is over.
 */
export function dragEnd(
  context: InputContext,
  dragged: DraggedEnd,
  screen: Point,
  exclude: string | undefined,
  origin: Point | undefined,
): { point: Point; block: OutlinedBlock | undefined } {
  const host = context.host;
  const pointer = boardPoint(context, screen);
  const held = context.state.modifiers.shift && origin !== undefined;
  const point = held
    ? freePoint(snapAngle(origin, pointer, context.state.lineSnap))
    : freePoint(pointer);
  const id = endTarget(context, point);
  const block = id === undefined || id === exclude ? undefined : host.outlined(id);
  dragged.point = id === undefined ? point : null;
  if (id === undefined || block === undefined) {
    dragged.target = null;
    return { point, block };
  }
  const entry = held ? entryPoint(block, origin, point) : null;
  dragged.target = entry !== null
    ? exactEnd(id, block, entry)
    : snapEnd(id, block, point, host.camera().zoom, context.state.modifiers.command);
  return { point, block };
}

/**
 * Draws the connector a connect gesture dropped: to the block and anchor its end snapped to;
 * on the empty board, from a block the host offers the blocks the line can end on (#118), and
 * from a free start the line is drawn with both ends free (#73, ADR-0089). A line tool click on
 * the empty board draws a line CLICK_LINE units long to the right. A drop that never traveled
 * otherwise, over the block it starts from, or on its own free start draws nothing. The line
 * tool goes back to Select once it has drawn a line, as the reference whiteboard's one-time tools
 * do, unless it is locked (#175).
 */
export function commitConnect(context: InputContext, gesture: ConnectGesture, screen: Point): void {
  const host = context.host;
  const { from, fromAnchor } = gesture;
  let drawn = true;
  if (!gesture.moved) {
    if (gesture.tool && typeof from !== "string") {
      host.connect(from, { x: from.x + CLICK_LINE, y: from.y }, { fromAnchor, toAnchor: "auto" });
    } else if (gesture.dot !== null && typeof from === "string") {
      // A click on a connection dot adds a connected copy that way (#79).
      host.quickCreate(from, gesture.dot);
    } else drawn = false;
  } else if (gesture.target !== null) {
    const { block, anchor } = gesture.target;
    host.connect(from, block, { fromAnchor, toAnchor: anchor });
  } else if (gesture.point === null) {
    drawn = false;
  } else if (typeof from === "string") {
    host.dropLine(from, fromAnchor, gesture.point, screen);
  } else if (from.x !== gesture.point.x || from.y !== gesture.point.y) {
    host.connect(from, gesture.point, { fromAnchor, toAnchor: "auto" });
  } else drawn = false;
  if (drawn && gesture.tool) host.placed();
}

/**
 * Drops a dragged connector end: on a block, the end moves there; on the empty board, it is
 * freed where it fell (ADR-0089); either is drawn where it fell until the board answers. Over
 * the block at the other end, where it already was, or on the other end's free point, the line
 * goes back as it was. Released on the empty board holding Alt, the connector is removed
 * instead (#517), so one undo step brings it back as it was.
 */
export function commitReconnect(context: InputContext, gesture: ReconnectGesture): void {
  const host = context.host;
  if (
    gesture.moved && gesture.target === null && gesture.point !== null &&
    context.state.modifiers.alt
  ) {
    if (host.removeConnector !== undefined) {
      host.previewReconnect(null);
      host.removeConnector(gesture.connector);
      return;
    }
  }
  const ends = host.connectorEnds(gesture.connector);
  const goes = !gesture.moved || ends === undefined
    ? null
    : gesture.target !== null
    ? { target: gesture.target.block, anchor: gesture.target.anchor }
    : gesture.point === null
    ? null
    : { target: gesture.point, anchor: "auto" as const };
  const now = ends === undefined
    ? undefined
    : gesture.end === "from"
    ? { target: ends.from, anchor: ends.fromAnchor ?? "auto", other: ends.to }
    : { target: ends.to, anchor: ends.toAnchor ?? "auto", other: ends.from };
  const unchanged = goes !== null && now !== undefined && sameTarget(goes.target, now.target) &&
    sameAnchor(goes.anchor, now.anchor);
  // Two free ends at one point would draw nothing, and the board refuses them.
  const onOther = goes !== null && now !== undefined && typeof goes.target !== "string" &&
    sameTarget(goes.target, now.other);
  if (goes === null || unchanged || onOther) {
    host.previewReconnect(null);
    return;
  }
  host.reconnect(gesture.connector, gesture.end, goes.target, goes.anchor);
}

/**
 * Grabs a bend handle (#102, ADR-0198). A second press on a waypoint's handle soon after a
 * click on it removes the waypoint: the double press the dblclick event cannot tell apart from
 * the clicks of a block, kept here so a handle never edits a block.
 */
export function pressBend(context: InputContext, target: BendTarget, screen: Point): void {
  const now = performance.now();
  if (isDoublePress(context.state.lastBend, target, now)) {
    context.state.lastBend = null;
    context.host.bend?.(target.connector, withoutWaypoint(target.waypoints, target.handle.index));
    context.set({ kind: "refused" });
    return;
  }
  const targets = context.host.bendSnapTargets?.(boardPoint(context, screen)) ?? null;
  const snapper = targets === null ? null : new BendSnapper(targets, bendOwnPoints(target));
  context.set(startBend(target, screen, snapper));
}

/**
 * Drags a bend handle: past the drag threshold the line is drawn through the waypoints the
 * pointer makes, snapped to the level and upright lines through its neighbors, and a waypoint
 * dropped on a neighbor is shown merged away.
 */
export function updateBend(context: InputContext, gesture: BendGesture, screen: Point): void {
  const host = context.host;
  const began = gesture.moved;
  if (!dragBend(gesture, screen, boardPoint(context, screen), host.camera().zoom, DRAG_THRESHOLD)) {
    return;
  }
  if (!began) context.set(gesture);
  if (gesture.points === null) return;
  host.previewBend?.({ connector: gesture.target.connector, points: gesture.points });
  // The guides of what the drag holds, drawn over the board until it ends.
  host.decorate({
    ...NO_DECORATIONS,
    guides: gesture.snapper?.guides ?? NO_DECORATIONS.guides,
    gesture: "move",
  });
}

/**
 * Drops a bend: one waypoints edit, the line shown through them until the board answers. A
 * press that did not travel is a click, remembered for a double press; a drag that changed
 * nothing puts the line back.
 */
export function commitBend(context: InputContext, gesture: BendGesture): void {
  const host = context.host;
  const { target, points } = gesture;
  gesture.snapper?.clear();
  host.decorate(NO_DECORATIONS);
  if (!gesture.moved || points === null) {
    const waypoint = target.handle.kind === "waypoint";
    context.state.lastBend = waypoint
      ? { connector: target.connector, index: target.handle.index, time: performance.now() }
      : null;
    host.previewBend?.(null);
    return;
  }
  context.state.lastBend = null;
  const same = points.length === target.waypoints.length &&
    points.every((point, at) =>
      point.x === target.waypoints[at]?.x && point.y === target.waypoints[at]?.y
    );
  if (same) host.previewBend?.(null);
  else host.bend?.(target.connector, points);
}
