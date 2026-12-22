/**
 * @module
 * Moving blocks with the scene's input (`sceneInput.ts`): a drag of the selection, its snapping to
 * other blocks, equal gaps and the grid (#986), the frame a drop joins (#110, #144), copies dragged
 * out with Alt, and the places a held arrow nudge starts from (#1398).
 */
import type { Point, Rect } from "./camera.ts";
import { boundsOf } from "./selectionGeometry.ts";
import { type SnapGuide, snapMove } from "./snapping.ts";
import type { SpacingGuide } from "./spacingGuides.ts";
import { NO_DECORATIONS } from "./inputDecorations.ts";
import { boardPoint, gestureEnd, type InputContext, snapReach } from "./inputContext.ts";
import type { MoveGesture } from "./inputGestures.ts";

/**
 * The nearest multiple of `grid` to `value`; `value` itself when either is not usable.
 */
export function toGrid(value: number, grid: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(grid) || grid <= 0) return value;
  const snapped = Math.round(value / grid) * grid;
  return Number.isFinite(snapped) ? snapped : value;
}

/**
 * A move's offset after snapping, and the alignments and equal gaps it holds (#986).
 */
interface SnappedMove {
  readonly dx: number;
  readonly dy: number;
  readonly guides: readonly SnapGuide[];
  readonly spacing: readonly SpacingGuide[];
}
/**
 * The first baseline of the one text block `roots` holds, as a gesture's field, or nothing when
 * the drag holds more than one block or its block draws no text (#1877).
 */
function baselineOf(
  host: InputContext["host"],
  roots: readonly string[],
): { readonly baseline?: number } {
  const only = roots.length === 1 ? roots[0] : undefined;
  const baseline = only === undefined ? undefined : host.baselineOf?.(only);
  return baseline === undefined ? {} : { baseline };
}

/**
 * Starts dragging `id` with the rest of the selection. Dragging an unselected card selects
 * it first (Shift or Ctrl adds it), as every desktop canvas does. A selected card someone
 * else holds stays where it is while the rest moves; an unselected one is not taken.
 */
export function startMove(context: InputContext, id: string, anchor: Point): boolean {
  const host = context.host;
  const selected = host.selected(id);
  const held = host.lockedBy(id) !== undefined;
  if ((held && !selected) || host.locked(id) || host.rect(id) === undefined) return false;
  if (!selected) {
    const additive = context.state.modifiers.shift || context.state.modifiers.command;
    host.select(additive ? [...host.selection(), id] : [id]);
  }
  // A locked block of the selection stays where it is; one inside a moving frame goes with it.
  const ids = host.moving(host.selection().filter((selected) => !host.locked(selected)));
  const origins = new Map<string, Rect>();
  for (const moving of ids) {
    const rect = host.rect(moving);
    // Someone else's lock keeps a block where it is; the rest of the selection still moves.
    if (rect !== undefined && host.lockedBy(moving) === undefined) origins.set(moving, rect);
  }
  const bounds = boundsOf([...origins.values()]);
  if (bounds === undefined) return false;
  // Cards dropped into a frame join it; a frame being moved never joins another.
  const frameable = [...origins.keys()].every((moving) =>
    host.rules(moving)?.joinsFrames !== false
  );
  const roots = host.selection().filter((selected) => origins.has(selected));
  // Frames dropped wholly inside a frame nest in it (#144), so a drag of frames shows it too.
  const nestable = roots.length > 0 &&
    roots.every((root) => host.rules(root)?.canContain === true);
  context.set({
    kind: "move",
    anchor,
    roots,
    origins,
    bounds,
    targets: host.snapTargets(new Set(origins.keys())),
    ...baselineOf(host, roots),
    frameable,
    nestable,
    offset: { x: 0, y: 0 },
  });
  context.setCursor("default");
  return true;
}

/**
 * Places the dragged blocks: Shift keeps the drag on one axis, the blocks snap to the lines
 * of the others unless Ctrl is held, and a card over a frame shows that frame.
 */
export function updateMove(context: InputContext, gesture: MoveGesture, screen: Point): void {
  const host = context.host;
  const point = boardPoint(context, screen);
  let dx = point.x - gesture.anchor.x;
  let dy = point.y - gesture.anchor.y;
  const lockX = context.state.modifiers.shift && Math.abs(dy) > Math.abs(dx);
  const lockY = context.state.modifiers.shift && !lockX;
  if (lockX) dx = 0;
  if (lockY) dy = 0;
  const snapped = snappedMove(context, gesture, dx, dy, lockX, lockY);
  ({ dx, dy } = snapped);
  const { guides, spacing } = snapped;
  gesture.offset = { x: dx, y: dy };
  const positions = new Map<string, Rect>();
  for (const [id, origin] of gesture.origins) {
    positions.set(id, { ...origin, x: origin.x + dx, y: origin.y + dy });
  }
  // Alt held drags out copies and leaves the originals; let go, the same blocks move again,
  // from the same place, so switching never jumps.
  if (context.state.modifiers.alt) {
    host.preview(null);
    host.previewCopies(positions);
    context.setCursor("copy");
  } else {
    host.previewCopies(null);
    host.preview(positions);
    context.setCursor("default");
  }
  const center = {
    x: gesture.bounds.x + dx + gesture.bounds.w / 2,
    y: gesture.bounds.y + dy + gesture.bounds.h / 2,
  };
  const dropTarget = gesture.nestable
    ? frameNestTarget(context, gesture, dx, dy)
    : frameDropTarget(context, gesture, center);
  // The target's name turns the selection blue with its outline (#110).
  host.decorate({
    ...NO_DECORATIONS,
    guides,
    spacing,
    dropTarget,
    inside: dropTarget,
    gesture: "move",
  });
}

/**
 * A move's offset snapped unless Ctrl is held: to other blocks' lines or to equal gaps between
 * neighbors (#986), whichever is nearer, then to the grid on an axis neither caught; a locked
 * axis stays put and draws no guide.
 */
export function snappedMove(
  context: InputContext,
  gesture: MoveGesture,
  dx: number,
  dy: number,
  lockX: boolean,
  lockY: boolean,
): SnappedMove {
  if (context.state.modifiers.command) return { dx, dy, guides: [], spacing: [] };
  const snapped = snapMove(
    gesture.targets,
    gesture.bounds,
    dx,
    dy,
    snapReach(context),
    gesture.baseline,
  );
  const free = (guide: { readonly axis: "x" | "y" }) =>
    (guide.axis === "x" && !lockX) || (guide.axis === "y" && !lockY);
  const guides = snapped.guides.filter(free);
  const spacing = snapped.spacing.filter(free);
  let x = lockX ? 0 : snapped.dx;
  let y = lockY ? 0 : snapped.dy;
  // The grid catches an axis no block's line or gap caught; a guide to a block wins.
  const grid = context.host.gridSize();
  const caught = (axis: "x" | "y") =>
    guides.some((guide) => guide.axis === axis) || spacing.some((guide) => guide.axis === axis);
  if (grid > 0 && !lockX && !caught("x")) {
    x = toGrid(gesture.bounds.x + x, grid) - gesture.bounds.x;
  }
  if (grid > 0 && !lockY && !caught("y")) {
    y = toGrid(gesture.bounds.y + y, grid) - gesture.bounds.y;
  }
  return { dx: x, dy: y, guides, spacing };
}

/**
 * The frame a drop at `center` changes a dragged card's frame to, or null (#110): none while
 * Ctrl or Cmd is held, which keeps every card's frame, and none when every card the drag moves
 * on its own is already in it.
 */
export function frameDropTarget(
  context: InputContext,
  gesture: MoveGesture,
  center: Point,
): string | null {
  const host = context.host;
  if (!gesture.frameable || context.state.modifiers.command) return null;
  const target = host.frameAt(center, new Set(gesture.origins.keys())) ?? null;
  if (target === null || host.parentOf === undefined) return target;
  const changes = gesture.roots.some((id) => host.parentOf?.(id) !== target);
  return changes ? target : null;
}

/**
 * The frame dragged frames nest in when dropped `dx`, `dy` from where they started, or null
 * (#144): the innermost frame holding all of each, the same for every one, shown only when it
 * changes one's frame, and never while Ctrl or Cmd is held.
 */
export function frameNestTarget(
  context: InputContext,
  gesture: MoveGesture,
  dx: number,
  dy: number,
): string | null {
  const host = context.host;
  if (host.frameHolding === undefined || context.state.modifiers.command) return null;
  const except = new Set(gesture.origins.keys());
  let target: string | null | undefined;
  for (const root of gesture.roots) {
    const from = gesture.origins.get(root);
    if (from === undefined) return null;
    const rect = { x: from.x + dx, y: from.y + dy, w: from.w, h: from.h };
    const holding = host.frameHolding(rect, except) ?? null;
    if (target !== undefined && holding !== target) return null;
    target = holding;
  }
  if (target === undefined || target === null) return null;
  const changes = gesture.roots.some((id) => host.parentOf?.(id) !== target);
  return changes ? target : null;
}

/**
 * Commits a move at whole board units, only if something moved.
 */
export function commitMove(context: InputContext, gesture: MoveGesture): void {
  const host = context.host;
  host.preview(null);
  host.previewCopies(null);
  const { x: dx, y: dy } = gesture.offset;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  // Alt held at the release drops copies; the blocks someone removed meanwhile are not copied.
  if (context.state.modifiers.alt) {
    const roots = gesture.roots.filter((id) => host.rect(id) !== undefined);
    const offset = { x: Math.round(dx), y: Math.round(dy) };
    if (roots.length > 0 && (offset.x !== 0 || offset.y !== 0)) {
      host.commitDuplicate(roots, offset);
    }
    return;
  }
  // A block someone else removed during the drag is left out, so the rest still lands.
  // Each block lands at a whole place, the one its preview snapped to.
  const moves = [...gesture.origins]
    .filter(([id]) => host.rect(id) !== undefined)
    .map(([id, origin]) => ({
      id,
      x: Math.round(origin.x + dx),
      y: Math.round(origin.y + dy),
      moved: Math.round(origin.x + dx) !== origin.x || Math.round(origin.y + dy) !== origin.y,
    }));
  if (!moves.some((move) => move.moved)) return;
  host.commitMove(moves.map(({ id, x, y }) => ({ id, x, y })), gestureEnd(context));
}

/**
 * The places of the blocks a nudge starts with: a block someone else holds stays where it is,
 * as in a drag, and one the board no longer has is left out.
 */
export function nudgeOrigins(context: InputContext, ids: readonly string[]): Map<string, Rect> {
  const host = context.host;
  const origins = new Map<string, Rect>();
  for (const id of ids) {
    const rect = host.rect(id);
    if (rect !== undefined && host.lockedBy(id) === undefined) origins.set(id, rect);
  }
  return origins;
}
