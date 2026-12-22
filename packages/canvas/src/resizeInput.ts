/**
 * @module
 * Resizing with the scene's input (`sceneInput.ts`): one block by a handle of the selection, a
 * turned one in its own frame (ADR-0104), a text block's type scaled by a corner (ADR-0079), a
 * kind that keeps its proportions (ADR-0086), and several blocks scaled together as one box
 * (ADR-0023, #473).
 */
import { type Size, turnedBounds, turnPoint } from "@notorious/model/blocks";
import { GROUP_MINIMUM, scalesType } from "./blocks/rules.ts";
import type { Point, Rect } from "./camera.ts";
import { boundsOf, cursorFor, type Handle, resizeRect, scaleRects } from "./selectionGeometry.ts";
import type { SizeGuide } from "./sizeGuides.ts";
import { type SnapEdges, type SnapGuide, snapResize } from "./snapping.ts";

/**
 * A resize's box with the guides and same-size marks that hold at it.
 */
export interface ResizeMarks {
  readonly rect: Rect;
  readonly guides: readonly SnapGuide[];
  readonly sizes: readonly SizeGuide[];
}
import { readoutOf } from "./sizeReadout.ts";
import { keptRatio, scaleBox, scaledTypeSize } from "./resizeScaling.ts";
import { NO_DECORATIONS } from "./inputDecorations.ts";
import type { PreviewPlace, Reshape, TypeScale } from "./inputHost.ts";
import {
  boardPoint,
  freeToChange,
  gestureEnd,
  type InputContext,
  LABEL_OFFSET,
  snapReach,
} from "./inputContext.ts";
import type { ResizeGesture } from "./inputGestures.ts";

/**
 * The edges of a box a handle drags.
 */
export function edgesOf(handle: Handle): SnapEdges {
  return {
    left: handle.includes("w"),
    right: handle.includes("e"),
    top: handle.startsWith("n"),
    bottom: handle.startsWith("s"),
  };
}

/**
 * The smallest a block may be resized to: its kind's minimum, or its own size when it is
 * already smaller, so a resize never makes a small block grow.
 */
function floorOf(
  minimum: { readonly w: number; readonly h: number },
  origin: Rect | undefined,
): { w: number; h: number } {
  if (origin === undefined) return { w: minimum.w, h: minimum.h };
  const below = (limit: number, size: number) =>
    Number.isFinite(size) && size > 0 ? Math.min(limit, size) : limit;
  return { w: below(minimum.w, origin.w), h: below(minimum.h, origin.h) };
}
/**
 * The smallest a handle may make a block: its kind's smallest size, and for a kind whose
 * stored height is a minimum, no shorter than its content.
 */
export function minimumOf(context: InputContext, id: string): Size {
  const host = context.host;
  const rules = host.rules(id);
  const minimum = rules?.minimumSize ?? GROUP_MINIMUM;
  if (rules?.resize !== "grows-with-content") return minimum;
  // A block whose height is a minimum is never made shorter than its content (ADR-0087).
  const content = host.contentHeight?.(id);
  return content !== undefined && Number.isFinite(content) && content > minimum.h
    ? { w: minimum.w, h: content }
    : minimum;
}

/**
 * How far below its top the first baseline of the one text block `only` sits, as a gesture's
 * field, or nothing for a group, a turned block or a block that draws no text (#1877).
 */
function firstBaseline(
  host: InputContext["host"],
  only: string | undefined,
): { readonly baseline?: number } {
  const offset = only === undefined ? undefined : host.baselineOffsetOf?.(only);
  return offset === undefined ? {} : { baseline: offset };
}

/**
 * Starts resizing the selection by a handle; false when there is nothing to resize.
 */
export function startResize(context: InputContext, handle: Handle, point: Point): boolean {
  const host = context.host;
  const selection = host.selection();
  // Several selected blocks scale as the one box drawn round them all, with its handles, a
  // turned block by the box it covers; a locked block keeps its place in it (#473). A group
  // scales as the blocks it holds do, as several (ADR-0126).
  const parts = selection.flatMap((id) => {
    const members = host.membersOf?.(id) ?? [];
    return members.length === 0 || !freeToChange(context, id) ? [id] : members;
  });
  const group = parts.length > 1;
  const origins = new Map<string, Rect>();
  const boxes: Rect[] = [];
  for (const id of parts) {
    const rect = host.rect(id);
    if (rect === undefined) continue;
    boxes.push(group ? turnedBounds(rect, host.rotationOf?.(id) ?? 0) : rect);
    if (freeToChange(context, id)) origins.set(id, rect);
  }
  const bounds = boundsOf(boxes);
  if (bounds === undefined || origins.size === 0) return false;
  // The minimums come from the blocks that take part, once: locked ones stay out of it.
  const minimums = new Map<string, Size>();
  for (const [id, origin] of origins) {
    minimums.set(id, floorOf(minimumOf(context, id), origin));
  }
  const [only] = origins.keys();
  const single = !group && only !== undefined ? minimums.get(only) : undefined;
  // One text block: a corner scales it and its type, a side fixes its width (ADR-0079).
  const rule = single === undefined || only === undefined ? undefined : host.rules(only)?.resize;
  const scaling = only !== undefined && scalesType(rule, handle) ? host.typeScale(only) : null;
  const ratioKept = new Set<string>();
  for (const id of origins.keys()) {
    if (host.rules(id)?.resize === "keep-ratio") ratioKept.add(id);
  }
  const degrees = single === undefined || only === undefined ? 0 : host.rotationOf?.(only) ?? 0;
  const turn = degrees === 0
    ? null
    : { center: { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 }, degrees };
  context.set({
    kind: "resize",
    handle,
    anchor: point,
    origins,
    bounds,
    group,
    targets: host.snapTargets(new Set(host.moving(selection))),
    ...firstBaseline(host, group || scaling !== null ? undefined : only),
    minimum: single ?? GROUP_MINIMUM,
    minimums,
    scaling: scaling ?? null,
    widthOnly: rule === "width-or-scale" && handle.length === 1,
    ratioKept,
    turn,
    result: origins,
  });
  context.setCursor(cursorFor(handle));
  return true;
}

/**
 * The box `next` with its dragged edges snapped to the lines of other blocks and, for a text
 * block's top edge, its first baseline to a neighbor's (#1877); `next` itself, with no guides,
 * when the snap would take the block below its minimum.
 */
function edgeSnap(
  context: InputContext,
  gesture: ResizeGesture,
  next: Rect,
): ResizeMarks {
  const snapped = snapResize(
    gesture.targets,
    next,
    edgesOf(gesture.handle),
    snapReach(context),
    gesture.baseline,
  );
  const small = snapped.rect.w < gesture.minimum.w || snapped.rect.h < gesture.minimum.h;
  return small ? { rect: next, guides: [], sizes: [] } : snapped;
}

/**
 * Sizes the selection for the pointer at `screen`. One block follows its handle (Shift keeps
 * its proportions, Alt resizes about its center), and one whose kind keeps its proportions (a
 * sticky, ADR-0086) keeps them whatever is held; several blocks scale together from a corner,
 * always keeping their proportions, as the reference whiteboard scales a group (ADR-0023). Edges
 * snap unless Ctrl is held; a box that keeps its proportions snaps its dragged corner on one axis
 * and follows on the other.
 */
export function updateResize(context: InputContext, gesture: ResizeGesture, screen: Point): void {
  // The box the handle asks for, held to the minimum size and the proportions asked for. A turned
  // block is resized in its own frame, the pointer turned back about its middle.
  const turn = gesture.turn;
  const board = boardPoint(context, screen);
  const point = turn === null ? board : turnPoint(board, turn.center, -turn.degrees);
  const anchor = turn === null
    ? gesture.anchor
    : turnPoint(gesture.anchor, turn.center, -turn.degrees);
  const single = !gesture.group;
  const scaling = gesture.scaling;
  const [only] = gesture.origins.keys();
  const kept = single && only !== undefined && gesture.ratioKept.has(only);
  const keepRatio = scaling !== null || kept || (single ? context.state.modifiers.shift : true);
  const minimum = scaling === null ? gesture.minimum : scaledMinimum(gesture, scaling);
  let next = resizeRect(
    gesture.bounds,
    gesture.handle,
    point.x - anchor.x,
    point.y - anchor.y,
    {
      keepRatio,
      fromCenter: context.state.modifiers.alt,
      minWidth: minimum.w,
      minHeight: minimum.h,
    },
  );
  // A corner stops where the type would pass its largest size.
  if (scaling !== null && gesture.bounds.w > 0) {
    const largest = scaling.largest / scaling.size;
    if (next.w / gesture.bounds.w > largest) {
      next = scaleBox(gesture.bounds, largest, gesture.handle, context.state.modifiers.alt);
    }
  }
  const placed = snapBox(context, gesture, next, { keepRatio, kept });
  next = placed.rect;
  // One block takes the box; several scale from the old box to the new one.
  gesture.result = single && only !== undefined
    ? new Map([[only, placeOf(gesture, next)]])
    : scaleGroup(gesture.bounds, next, gesture);
  context.host.preview(gesture.result);
  const label = resizeLabel(context, gesture, next, screen);
  const size = readoutOf(next, turn?.degrees, board);
  const handle = gesture.handle;
  const { guides, sizes } = placed;
  context.host.decorate({
    ...NO_DECORATIONS,
    guides,
    sizes,
    gesture: "resize",
    label,
    size,
    handle,
  });
}

/**
 * The box `next` as a resize leaves it, with the guides and same-size marks that hold at it. A
 * turned block snaps to nothing: its edges do not run along the board's lines. Ctrl turns every
 * snap off, and Alt resizes about the center, which a box that keeps its proportions does not
 * snap.
 */
function snapBox(
  context: InputContext,
  gesture: ResizeGesture,
  next: Rect,
  how: { readonly keepRatio: boolean; readonly kept: boolean },
): ResizeMarks {
  const { modifiers } = context.state;
  if (gesture.turn !== null) {
    return { rect: turnedPlace(next, gesture.turn), guides: [], sizes: [] };
  }
  if (!modifiers.command && !how.keepRatio) return edgeSnap(context, gesture, next);
  if (!modifiers.command && !modifiers.alt && how.kept) {
    return snapKeepingRatio(context, gesture, next);
  }
  return { rect: next, guides: [], sizes: [] };
}

/**
 * A box that keeps its proportions, its dragged corner snapped (ADR-0086): the edge that snaps
 * is taken on its axis, and the other axis follows at the same scale, so the box never
 * distorts; only that axis's guides are drawn. Nothing snaps when no edge is near a line, or
 * when taking it would go below the block's smallest size.
 */
export function snapKeepingRatio(
  context: InputContext,
  gesture: ResizeGesture,
  next: Rect,
): ResizeMarks {
  const bounds = gesture.bounds;
  const none = { rect: next, guides: [], sizes: [] };
  if (!(bounds.w > 0 && bounds.h > 0)) return none;
  const snapped = snapResize(gesture.targets, next, edgesOf(gesture.handle), snapReach(context));
  const changedX = snapped.rect.w !== next.w;
  const changedY = snapped.rect.h !== next.h;
  if (!changedX && !changedY) return none;
  // The axis that moved least for its snap leads, so the corner jumps as little as it can.
  const shiftX = Math.abs(snapped.rect.w - next.w) / bounds.w;
  const shiftY = Math.abs(snapped.rect.h - next.h) / bounds.h;
  const alongX = changedX && (!changedY || shiftX <= shiftY);
  const factor = alongX ? snapped.rect.w / bounds.w : snapped.rect.h / bounds.h;
  const rect = scaleBox(bounds, factor, gesture.handle, false);
  if (rect.w < gesture.minimum.w || rect.h < gesture.minimum.h) return none;
  const axis = alongX ? "x" : "y";
  return {
    rect,
    guides: snapped.guides.filter((guide) => guide.axis === axis),
    sizes: snapped.sizes.filter((guide) => guide.axis === axis),
  };
}

/**
 * One block's box as the preview shows it: scaled whole by a text block's corner, its width
 * fixed by its side, or only the box.
 */
function placeOf(gesture: ResizeGesture, next: Rect): PreviewPlace {
  if (gesture.scaling !== null && gesture.bounds.w > 0) {
    return { ...next, scale: next.w / gesture.bounds.w };
  }
  return gesture.widthOnly ? { ...next, fixesWidth: true } : next;
}

/**
 * The label beside the pointer while a text block's handle is dragged: its type size for a
 * corner, its width for a side; null for any other resize.
 */
export function resizeLabel(
  context: InputContext,
  gesture: ResizeGesture,
  next: Rect,
  screen: Point,
): { readonly text: string; readonly at: Point } | null {
  const zoom = context.host.camera().zoom;
  const offset = LABEL_OFFSET / (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);
  const pointer = boardPoint(context, screen);
  const at = { x: pointer.x + offset, y: pointer.y + offset };
  const scaling = gesture.scaling;
  if (scaling !== null && gesture.bounds.w > 0) {
    const size = scaledTypeSize(scaling, next.w / gesture.bounds.w);
    return { text: `${size} px`, at };
  }
  return gesture.widthOnly ? { text: String(Math.round(next.w)), at } : null;
}

/**
 * Scales several blocks from the old box to the new one, each held to its own kind's minimum
 * size where it is.
 */
function scaleGroup(from: Rect, to: Rect, gesture: ResizeGesture): Map<string, PreviewPlace> {
  const scaled = scaleRects(from, to, gesture.origins, GROUP_MINIMUM);
  for (const [id, rect] of scaled) {
    const minimum = gesture.minimums.get(id) ?? GROUP_MINIMUM;
    const origin = gesture.origins.get(id);
    if (gesture.ratioKept.has(id) && origin !== undefined) {
      scaled.set(id, keptRatio(rect, origin, from, to, minimum));
    } else if (rect.w < minimum.w || rect.h < minimum.h) {
      scaled.set(id, { ...rect, w: Math.max(rect.w, minimum.w), h: Math.max(rect.h, minimum.h) });
    }
  }
  return scaled;
}

/**
 * Commits a resize at whole board units, for the blocks whose place or size changed.
 */
export function commitResize(context: InputContext, gesture: ResizeGesture): void {
  const host = context.host;
  // Alt at the release says whether a text block's scale kept its center.
  const fromCenter = context.state.modifiers.alt;
  host.preview(null);
  const changes: Reshape[] = [];
  for (const [id, rect] of gesture.result) {
    const origin = gesture.origins.get(id);
    const next = {
      id,
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      w: Math.round(rect.w),
      h: Math.round(rect.h),
    };
    const round = Math.round;
    const changed = origin === undefined || next.x !== round(origin.x) ||
      next.y !== round(origin.y) || next.w !== round(origin.w) || next.h !== round(origin.h);
    const usable = [next.x, next.y, next.w, next.h].every(Number.isFinite);
    if (!changed || !usable || host.rect(id) === undefined) continue;
    if (gesture.scaling !== null && origin !== undefined && origin.w > 0) {
      const scale = { factor: rect.w / origin.w, handle: gesture.handle, fromCenter };
      changes.push({ ...next, scale });
    } else {
      changes.push(gesture.widthOnly ? { ...next, fixesWidth: true } : next);
    }
  }
  if (changes.length > 0) host.commitReshape(changes, gestureEnd(context));
}

/**
 * The smallest box a text block's corner may scale it to: its own box times the share its type
 * may shrink to, and never below the kind's smallest size.
 */
function scaledMinimum(
  gesture: { readonly bounds: Rect; readonly minimum: Size },
  scaling: TypeScale,
): Size {
  const share = scaling.size > 0 ? scaling.smallest / scaling.size : 1;
  return {
    w: Math.max(gesture.minimum.w, gesture.bounds.w * share),
    h: Math.max(gesture.minimum.h, gesture.bounds.h * share),
  };
}

/**
 * The box a turned block takes for `local`, a box worked out in its own frame about its middle at
 * the start (`turn`): the same size, its middle turned onto the board, so the side opposite the
 * dragged handle stays where it was drawn.
 */
function turnedPlace(
  local: Rect,
  turn: { readonly center: Point; readonly degrees: number },
): Rect {
  const middle = turnPoint(
    { x: local.x + local.w / 2, y: local.y + local.h / 2 },
    turn.center,
    turn.degrees,
  );
  return { x: middle.x - local.w / 2, y: middle.y - local.h / 2, w: local.w, h: local.h };
}
