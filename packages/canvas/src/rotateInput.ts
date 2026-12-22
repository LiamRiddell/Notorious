/**
 * @module
 * Turning with the scene's input (`sceneInput.ts`): one block by its rotate handle or just outside
 * a corner (#97, ADR-0104), and several selected blocks turned together about their box's middle
 * (#103), each snapped by `snappedAngle` and shown with its angle beside the pointer.
 */
import type { Point } from "./camera.ts";
import {
  angleLabel,
  DEAD_ZONE,
  pointerAngle,
  ROTATE_CURSOR,
  snappedAngle,
} from "./rotateHandle.ts";
import {
  type FollowingBlock,
  groupCommit,
  groupPreview,
  type GroupTurnTarget,
  type RotateGroupGesture,
  type TurningBlock,
} from "./selectionRotation.ts";
import { NO_DECORATIONS } from "./inputDecorations.ts";
import {
  boardPoint,
  freeToChange,
  gestureEnd,
  type InputContext,
  LABEL_OFFSET,
} from "./inputContext.ts";
import type { RotateGesture } from "./inputGestures.ts";
/**
 * Starts a turn when board point `point` is on a rotate handle or just outside a corner: of a
 * block that turns, selected alone (#97), or of the box of several selected blocks, which turn
 * together (#103). True when the press was taken.
 */
export function pressRotate(context: InputContext, point: Point): boolean {
  const host = context.host;
  const turning = host.rotateTarget?.(point);
  if (turning !== undefined) {
    startRotate(context, turning, point);
    return true;
  }
  const group = host.rotateGroupTarget?.(point);
  if (group === undefined) return false;
  startRotateGroup(context, group, point);
  return true;
}

/**
 * Starts turning block `id` from board point `point`, its middle where it is drawn; a block
 * someone else holds, or one locked in place, does not turn and shows `not-allowed`.
 */
export function startRotate(context: InputContext, id: string, point: Point): void {
  const host = context.host;
  const rect = host.rect(id);
  if (rect === undefined || !freeToChange(context, id)) {
    context.setCursor("not-allowed");
    return;
  }
  const center = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const from = host.rotationOf?.(id) ?? 0;
  const start = pointerAngle(center, point, deadZone(context));
  context.set({ kind: "rotate", id, center, from, start, angle: from });
  context.setCursor(ROTATE_CURSOR);
}

/**
 * Turns the block for the pointer at `screen`: by how far the pointer's direction about its
 * middle has turned since the press, snapped by snappedAngle (Shift to every 15 degrees). Near
 * the middle the pointer gives no direction and the angle stays.
 */
export function updateRotate(context: InputContext, gesture: RotateGesture, screen: Point): void {
  const host = context.host;
  const pointer = boardPoint(context, screen);
  const direction = pointerAngle(gesture.center, pointer, deadZone(context));
  if (direction !== null) {
    // A press at the middle itself takes its direction from the first move out of it.
    if (gesture.start === null) gesture.start = direction;
    gesture.angle = snappedAngle(
      gesture.from + direction - gesture.start,
      context.state.modifiers.shift,
    );
  }
  host.previewRotation?.(gesture.id, gesture.angle);
  showAngle(context, pointer, gesture.angle);
}

/**
 * Shows a turn's angle in a pill beside the pointer at board point `pointer`.
 */
export function showAngle(context: InputContext, pointer: Point, angle: number): void {
  const host = context.host;
  const zoom = host.camera().zoom;
  const offset = LABEL_OFFSET / (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);
  const label = {
    text: angleLabel(angle),
    at: { x: pointer.x + offset, y: pointer.y + offset },
  };
  host.decorate({ ...NO_DECORATIONS, gesture: "rotate", label });
}

/**
 * Starts turning the selection's outermost blocks `target.ids` together about the middle of its
 * box (#103), from board point `point`. A block someone else holds, or one locked in place,
 * among them, or one someone else holds inside a selected frame, turns none of them and shows
 * `not-allowed`.
 */
export function startRotateGroup(
  context: InputContext,
  target: GroupTurnTarget,
  point: Point,
): void {
  const host = context.host;
  const roots = new Set(target.ids);
  const blocks: TurningBlock[] = [];
  for (const id of roots) {
    const rect = host.rect(id);
    if (rect === undefined || !freeToChange(context, id)) return context.setCursor("not-allowed");
    const rotatable = host.rules(id)?.rotatable === true;
    blocks.push({ id, ...rect, rotation: host.rotationOf?.(id) ?? 0, rotatable });
  }
  const followers = followersOf(context, blocks, roots);
  if (followers === null) return context.setCursor("not-allowed");
  const start = pointerAngle(target.center, point, deadZone(context));
  context.set({ kind: "rotateGroup", center: target.center, blocks, followers, start, angle: 0 });
  context.setCursor(ROTATE_CURSOR);
}

/**
 * The blocks inside the selected frames and groups of `blocks`, which move with their holder;
 * null when someone else holds one of them, which keeps the whole selection still.
 */
export function followersOf(
  context: InputContext,
  blocks: readonly TurningBlock[],
  roots: ReadonlySet<string>,
): FollowingBlock[] | null {
  const host = context.host;
  const followers: FollowingBlock[] = [];
  for (const block of blocks) {
    // Only a block that holds others has any to carry, which spares a walk of the board for each.
    const rules = host.rules(block.id);
    if (rules?.canContain !== true && rules?.gathers !== true) continue;
    for (const id of host.moving([block.id])) {
      const rect = host.rect(id);
      if (roots.has(id) || rect === undefined) continue;
      if (host.lockedBy(id) !== undefined) return null;
      followers.push({ id, root: block.id, ...rect });
    }
  }
  return followers;
}

/**
 * Turns the selection for the pointer at `screen` (#103): by how far the pointer's direction
 * about the box's middle has turned since the press, snapped as a single turn is (Shift to every
 * 15 degrees). Each block is shown at its new place, and each that turns at its new angle.
 */
export function updateRotateGroup(
  context: InputContext,
  gesture: RotateGroupGesture,
  screen: Point,
): void {
  const host = context.host;
  const pointer = boardPoint(context, screen);
  const direction = pointerAngle(gesture.center, pointer, deadZone(context));
  if (direction !== null) {
    // A press at the middle itself takes its direction from the first move out of it.
    if (gesture.start === null) gesture.start = direction;
    gesture.angle = snappedAngle(direction - gesture.start, context.state.modifiers.shift);
  }
  const { places, rotations } = groupPreview(gesture);
  host.preview(places);
  for (const [id, rotation] of rotations) host.previewRotation?.(id, rotation);
  showAngle(context, pointer, gesture.angle);
}

/**
 * Puts every block of a selection turn back as it is stored.
 */
export function unturnGroup(context: InputContext, gesture: RotateGroupGesture): void {
  const host = context.host;
  host.preview(null);
  for (const block of gesture.blocks) {
    if (block.rotatable) host.previewRotation?.(block.id, null);
  }
}

/**
 * A selection turn released (#103): its moves and turns as one change, leaving out the blocks
 * someone removed meanwhile; nothing for a turn of no angle, which shows every block back.
 */
export function commitRotateGroup(context: InputContext, gesture: RotateGroupGesture): void {
  const host = context.host;
  const turn = groupCommit(gesture, (id) => host.rect(id) !== undefined);
  if (turn === null || host.commitRotateGroup === undefined) {
    unturnGroup(context, gesture);
    return;
  }
  // The places stay shown as pending and the angles as turning until the core's blocks arrive.
  host.preview(null);
  host.commitRotateGroup(turn, gestureEnd(context));
}

/**
 * How near the middle of a turned block, in board units, the pointer gives no direction.
 */
export function deadZone(context: InputContext): number {
  const zoom = context.host.camera().zoom;
  return DEAD_ZONE / (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);
}

/**
 * A turn released: the block keeps the angle shown, as one change, unless it is the angle it
 * had.
 */
export function commitRotate(context: InputContext, gesture: RotateGesture): void {
  const host = context.host;
  if (gesture.angle === gesture.from) {
    host.previewRotation?.(gesture.id, null);
    return;
  }
  host.commitRotate?.(gesture.id, gesture.angle);
}
