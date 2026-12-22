/**
 * @module
 * Turning a selection of several blocks together (#103, ADR-0231): every block's middle turns
 * about the middle of the selection's box by the same angle, its size unchanged, and a block whose
 * kind turns (a shape, a text block) turns by that angle too. A sticky, a note or a frame only
 * moves, as the reference whiteboard keeps stickies upright. Pure, so the gesture, its tests and
 * the stories share one geometry.
 *
 * ```mermaid
 * flowchart LR
 *   BOX["Selection box middle"] --> TURN["turnPoint: each block's middle"]
 *   ANGLE["Angle turned"] --> TURN
 *   TURN --> PLACE["New top left: middle less half the size"]
 *   ANGLE -->|"kind turns"| ROTATION["normalizeRotation(own angle + angle)"]
 * ```
 */
import { normalizeRotation, type TurnPoint, turnPoint } from "@notorious/model/blocks";

/**
 * One block a selection turn moves: its stored box, how far it is turned now, and whether its kind
 * turns at all.
 */
export interface TurningBlock {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /**
   * How far the block is turned now, in degrees clockwise about its middle (ADR-0104).
   */
  readonly rotation: number;
  /**
   * Whether the block's kind turns; one that does not only moves.
   */
  readonly rotatable: boolean;
}

/**
 * Where a selection turn puts one block: its new top left corner, and its new angle in
 * (-180, 180], or null for a block whose kind does not turn and keeps the angle it has.
 */
export interface TurnedPlace {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly rotation: number | null;
}

/**
 * Where each of `blocks` lands when the selection turns `degrees` clockwise about `center`: its
 * middle turned about `center`, its size unchanged, and its own angle plus `degrees` when its kind
 * turns. An angle or a center that is no finite number turns nothing, and a block whose box is no
 * finite number keeps its place.
 */
export function turnAbout(
  blocks: readonly TurningBlock[],
  center: TurnPoint,
  degrees: number,
): TurnedPlace[] {
  const usable = Number.isFinite(degrees) && Number.isFinite(center.x) &&
    Number.isFinite(center.y);
  const angle = usable ? normalizeRotation(degrees) : 0;
  return blocks.map((block) => turnedPlace(block, center, angle));
}

/**
 * Where one block lands for a turn of `angle` degrees about `center`.
 */
function turnedPlace(block: TurningBlock, center: TurnPoint, angle: number): TurnedPlace {
  const rotation = block.rotatable
    ? normalizeRotation(normalizeRotation(block.rotation) + angle)
    : null;
  const finite = [block.x, block.y, block.w, block.h].every(Number.isFinite);
  if (!finite || angle === 0) return { id: block.id, x: block.x, y: block.y, rotation };
  const middle = turnPoint(
    { x: block.x + block.w / 2, y: block.y + block.h / 2 },
    center,
    angle,
  );
  return { id: block.id, x: middle.x - block.w / 2, y: middle.y - block.h / 2, rotation };
}

/**
 * A block that moves with a turned block of the selection without turning itself: a block inside
 * a selected frame or group, which keeps its place in its holder.
 */
export interface FollowingBlock {
  readonly id: string;
  /**
   * The selected block it follows, which holds it at some depth.
   */
  readonly root: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * What a press on the rotate handle of a selection of several blocks turns (#103): the outermost
 * selected blocks (none inside another selected one) and the middle of the selection's box.
 */
export interface GroupTurnTarget {
  readonly ids: readonly string[];
  readonly center: { readonly x: number; readonly y: number };
}

/**
 * A selection turn released, as one change: the blocks whose place changed, at whole board units,
 * and the blocks whose angle changed, each with its new angle.
 */
export interface GroupTurn {
  readonly moves: readonly { readonly id: string; readonly x: number; readonly y: number }[];
  readonly turns: readonly { readonly id: string; readonly rotation: number }[];
}

/**
 * A selection being turned by its rotate handle: the middle it turns about, the outermost blocks
 * and the blocks that follow them, the pointer's direction at the press, and the angle turned so
 * far, in (-180, 180].
 */
export interface RotateGroupGesture {
  readonly kind: "rotateGroup";
  readonly center: TurnPoint;
  readonly blocks: readonly TurningBlock[];
  readonly followers: readonly FollowingBlock[];
  start: number | null;
  angle: number;
}

/**
 * What a selection turn shows for `gesture` now: each block's box, the outermost ones turned
 * about the middle and the followers moved with them, and the new angle of each block that turns.
 */
export function groupPreview(gesture: RotateGroupGesture): {
  readonly places: Map<string, { x: number; y: number; w: number; h: number }>;
  readonly rotations: Map<string, number>;
} {
  const places = new Map<string, { x: number; y: number; w: number; h: number }>();
  const rotations = new Map<string, number>();
  const offsets = new Map<string, TurnPoint>();
  const turned = turnAbout(gesture.blocks, gesture.center, gesture.angle);
  gesture.blocks.forEach((block, index) => {
    const place = turned[index];
    if (place === undefined) return;
    places.set(block.id, { x: place.x, y: place.y, w: block.w, h: block.h });
    offsets.set(block.id, { x: place.x - block.x, y: place.y - block.y });
    if (place.rotation !== null) rotations.set(block.id, place.rotation);
  });
  // A block inside a selected frame or group moves as far as its holder, and does not turn.
  for (const follower of gesture.followers) {
    const offset = offsets.get(follower.root);
    if (offset === undefined || places.has(follower.id)) continue;
    const { w, h } = follower;
    places.set(follower.id, { x: follower.x + offset.x, y: follower.y + offset.y, w, h });
  }
  return { places, rotations };
}

/**
 * The change a selection turn released at `gesture`'s angle makes, leaving out the blocks
 * `present` no longer finds: every block whose whole place changed, and every block that turns;
 * null when it changes nothing (a turn of no angle, or nothing left to change).
 */
export function groupCommit(
  gesture: RotateGroupGesture,
  present: (id: string) => boolean,
): GroupTurn | null {
  if (!Number.isFinite(gesture.angle) || normalizeRotation(gesture.angle) === 0) return null;
  const { places, rotations } = groupPreview(gesture);
  const before = new Map<string, TurnPoint>();
  for (const block of [...gesture.blocks, ...gesture.followers]) before.set(block.id, block);
  const moves: { id: string; x: number; y: number }[] = [];
  for (const [id, place] of places) {
    const from = before.get(id);
    const x = Math.round(place.x);
    const y = Math.round(place.y);
    const finite = Number.isFinite(x) && Number.isFinite(y);
    if (from === undefined || !finite || !present(id) || (x === from.x && y === from.y)) continue;
    moves.push({ id, x, y });
  }
  const turns = [...rotations]
    .filter(([id]) => present(id))
    .map(([id, rotation]) => ({ id, rotation }));
  return moves.length === 0 && turns.length === 0 ? null : { moves, turns };
}
