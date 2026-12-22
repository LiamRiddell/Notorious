/**
 * @module
 * The add tools of the scene's input (`sceneInput.ts`): a click that adds a kind at once, a text
 * box's width drawn (#171), a shape's or a frame's box drawn and snapped (#58), and the outline a
 * preset's size shows at the pointer before the click (#86, #150).
 */
import type { BlockKind } from "@notorious/model/blocks";
import type { Point } from "./camera.ts";
import { isAddTool } from "./addTools.ts";
import { drawBox, placedRatio } from "./drawnRect.ts";
import { marqueeRect } from "./selectionGeometry.ts";
import { readoutOf } from "./sizeReadout.ts";
import type { Tool } from "./inputTools.ts";
import { DRAG_THRESHOLD, finite } from "./inputPointer.ts";
import { NO_DECORATIONS } from "./inputDecorations.ts";
import {
  boardPoint,
  clickEdits,
  gestureEnd,
  type InputContext,
  snapReach,
} from "./inputContext.ts";
import type { DraftGesture, DrawGesture } from "./inputGestures.ts";
import { startInk } from "./inkInput.ts";
import { toGrid } from "./moveInput.ts";

/**
 * How far a press must travel, in screen pixels, before an add tool draws a box instead of
 * adding at the point pressed (#171).
 */
export const DRAFT_THRESHOLD = 4;

/**
 * The narrowest box an add tool that draws a width makes, in board units.
 */
export const MIN_DRAFT_WIDTH = 40;

/**
 * A press with an add tool: a kind added where the board is clicked is added at once; one
 * whose tool draws a width (a text block, #171) waits for the release, a click adding it at the
 * point and a drag at the width drawn. A press with the text tool on a block a click edits (a
 * text block, a sticky, a note) edits that block instead, as in the reference whiteboard. One whose
 * tool draws a box (a shape or a frame, #58) draws one wherever it is pressed, over blocks too.
 */
export function startAdd(
  context: InputContext,
  tool: BlockKind,
  screen: Point,
  point: Point,
): void {
  const host = context.host;
  // The outline shown before the press gives way to what the press draws.
  context.state.ghost = null;
  const drag = host.kindRules(tool).addDrag;
  if (drag === null) {
    host.create(tool, point);
    host.placed();
    return;
  }
  if (drag === "box" || drag === "box-ratio") {
    startDraw(context, tool, screen, point);
    return;
  }
  if (drag === "ink") {
    startInk(context, tool, point);
    return;
  }
  const id = host.target(point);
  if (id !== undefined && clickEdits(context, id)) {
    host.placed();
    host.select([id]);
    host.edit(id, point);
    return;
  }
  context.set({ kind: "draft", tool, start: screen, anchor: point, drawn: null });
}

/**
 * Draws the box an add tool's drag makes, once the pointer has traveled far enough.
 */
export function updateDraft(context: InputContext, gesture: DraftGesture, screen: Point): void {
  const distance = Math.abs(screen.x - gesture.start.x) + Math.abs(screen.y - gesture.start.y);
  if (gesture.drawn === null && distance < DRAFT_THRESHOLD) return;
  const board = boardPoint(context, screen);
  gesture.drawn = marqueeRect(gesture.anchor, board);
  const size = readoutOf(gesture.drawn, undefined, board);
  context.host.decorate({ ...NO_DECORATIONS, draft: gesture.drawn, size, gesture: "marquee" });
}

/**
 * Adds what an add tool's press made: at the point for a click, at the width drawn (never
 * under MIN_DRAFT_WIDTH) for a drag, the box's left edge and top where it was drawn.
 */
export function commitDraft(context: InputContext, gesture: DraftGesture): void {
  const host = context.host;
  const drawn = gesture.drawn;
  host.placed();
  if (drawn === null) {
    host.create(gesture.tool, gesture.anchor);
    return;
  }
  const width = Math.max(MIN_DRAFT_WIDTH, Math.round(drawn.w));
  if (!Number.isFinite(width)) return;
  host.create(gesture.tool, { x: Math.round(drawn.x), y: Math.round(drawn.y) }, width);
}

/**
 * Starts a box-drawing add tool's press (#58). The press lands on the grid when the grid is on
 * and Ctrl is not held, as a moved block's corner does.
 */
export function startDraw(
  context: InputContext,
  tool: BlockKind,
  screen: Point,
  point: Point,
): void {
  const host = context.host;
  const grid = context.state.modifiers.command ? 0 : host.gridSize();
  context.set({
    kind: "draw",
    tool,
    start: screen,
    anchor: { x: toGrid(point.x, grid), y: toGrid(point.y, grid) },
    minimum: host.kindRules(tool).minimumSize,
    targets: host.snapTargets(new Set()),
    rect: null,
  });
}

/**
 * Draws a box-drawing add tool's box and its real block for the pointer at `screen`, once the
 * press has traveled DRAG_THRESHOLD pixels: Shift squares it (frees a sticky's proportions, which
 * are the ratio of the size a click places, a rectangle sticky's 1.5 to 1, #1800), Alt grows it
 * about the press, and its edges snap to other blocks and the grid unless Ctrl is held.
 */
export function updateDraw(context: InputContext, gesture: DrawGesture, screen: Point): void {
  if (gesture.rect === null) {
    const distance = Math.abs(screen.x - gesture.start.x) + Math.abs(screen.y - gesture.start.y);
    if (distance < DRAG_THRESHOLD) return;
  }
  const held = context.host.kindRules(gesture.tool).addDrag === "box-ratio";
  const board = boardPoint(context, screen);
  const box = drawBox(gesture.anchor, board, {
    square: context.state.modifiers.shift !== held,
    ratio: held ? placedRatio(context.host.placeSize?.(gesture.tool) ?? null) : 1,
    fromCenter: context.state.modifiers.alt,
    minimum: gesture.minimum,
    snap: !context.state.modifiers.command,
    targets: gesture.targets,
    reach: snapReach(context),
    grid: context.host.gridSize(),
  });
  const first = gesture.rect === null;
  gesture.rect = box.rect;
  // The first box drawn makes the press a gesture the app hears of.
  if (first) context.set(gesture);
  context.host.decorate({
    ...NO_DECORATIONS,
    guides: box.guides,
    draft: box.rect,
    draftKind: gesture.tool,
    size: readoutOf(box.rect, undefined, board),
    gesture: "draw",
  });
}

/**
 * Adds a box-drawing add tool's block: at the box drawn, in whole board units, or at the kind's
 * own size centered on the press after a click; then the tool goes back to Select, unless it is
 * locked (#175). A box that is not finite adds nothing.
 */
export function commitDraw(context: InputContext, gesture: DrawGesture): void {
  const host = context.host;
  const rect = gesture.rect;
  host.placed();
  if (rect === null) {
    host.create(gesture.tool, gesture.anchor, undefined, undefined, gestureEnd(context));
    return;
  }
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  const w = Math.max(gesture.minimum.w, Math.round(rect.w));
  const h = Math.max(gesture.minimum.h, Math.round(rect.h));
  if (![x, y, w, h].every(Number.isFinite)) return;
  host.create(gesture.tool, { x, y }, w, h, gestureEnd(context));
}

/**
 * Shows where a click with an add tool that places a preset's size (a frame's A4, #86) puts
 * it: an outline of that size with its top left corner at the pointer, on the grid as a press
 * lands; takes away the one shown when the tool places no preset.
 */
export function showGhost(context: InputContext, tool: Tool, point: Point): void {
  const host = context.host;
  const size = isAddTool(tool) ? host.placeSize?.(tool) ?? null : null;
  if (size === null || !finite(point)) {
    if (context.state.ghost === null) return;
    context.state.ghost = null;
    host.decorate({
      ...NO_DECORATIONS,
      hover: context.hover.block,
      inside: context.hover.inside,
      hoverConnector: context.hover.line,
    });
    return;
  }
  const grid = context.state.modifiers.command ? 0 : host.gridSize();
  // A preset's top left corner, or a sticky's middle, on the grid as a press lands (#150).
  const at = { x: toGrid(point.x, grid), y: toGrid(point.y, grid) };
  const ghost = size.centered === true
    ? { x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h }
    : { ...at, w: size.w, h: size.h };
  const last = context.state.ghost;
  if (
    last !== null && last.x === ghost.x && last.y === ghost.y && last.w === ghost.w &&
    last.h === ghost.h
  ) return;
  context.state.ghost = ghost;
  host.decorate({
    ...NO_DECORATIONS,
    draft: ghost,
    ...(size.fill === undefined ? {} : { draftFill: size.fill }),
  });
}
