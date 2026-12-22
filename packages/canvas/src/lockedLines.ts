/**
 * @module
 * Where the padlock of a connector locked in place sits (#1099, ADR-0300): at the middle of its
 * drawn line, as a block's sits at its corner, and only on a line long enough on screen to carry
 * one. The scene keeps the set of locked lines as connectors arrive, so a board with none costs
 * a test of an empty set each frame, and a board locked whole draws at most a screenful of
 * badges.
 *
 * ```mermaid
 * flowchart LR
 *   SET["Locked lines"] --> LONG{"Long enough on screen?"}
 *   LONG -->|"yes"| MID["Middle of the drawn line"] --> BADGE["Padlock badge"]
 *   LONG -->|"no"| NONE["No badge"]
 * ```
 */
import type { PathPoint } from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";
import { LOCK_BADGE_MIN_WIDTH, MAX_LOCK_BADGES } from "./overlayBadges.ts";

/**
 * What a padlock reads of a connector's path: the points of its drawn line and their box.
 */
export interface LinePath {
  readonly line: readonly PathPoint[];
  readonly bounds: Rect;
}

/**
 * The point half way along a drawn line, by its length; undefined for a line of no points. A line
 * of one point is that point, and a line whose points coincide is its first.
 */
export function lineMiddle(line: readonly PathPoint[]): PathPoint | undefined {
  const first = line[0];
  if (first === undefined) return undefined;
  // The whole length first, to know where half of it is.
  const lengths = stretches(line);
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (!(total > 0)) return { x: first.x, y: first.y };
  // Then walk the stretches, taking away what is passed, until half is left inside one.
  let left = total / 2;
  for (const [at, length] of lengths.entries()) {
    const from = line[at];
    const to = line[at + 1];
    if (from !== undefined && to !== undefined && left <= length && length > 0) {
      const share = left / length;
      return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
    }
    left -= length;
  }
  // Rounding left a hair over: the end is the middle.
  const last = line[line.length - 1] ?? first;
  return { x: last.x, y: last.y };
}

/**
 * The length of each stretch of a line between two points, in order.
 */
function stretches(line: readonly PathPoint[]): number[] {
  const lengths: number[] = [];
  for (let at = 1; at < line.length; at++) {
    const from = line[at - 1];
    const to = line[at];
    lengths.push(
      from === undefined || to === undefined ? 0 : Math.hypot(to.x - from.x, to.y - from.y),
    );
  }
  return lengths;
}

/**
 * The rectangles the padlock badges of locked lines hang from, in board units: a rectangle of no
 * size at the middle of each locked line that has a drawn path, is `visible` and is at least
 * LOCK_BADGE_MIN_WIDTH pixels long at `zoom`, at most `room` of them (MAX_LOCK_BADGES with none
 * given), in the order of `locked`.
 */
export function lockedLineBadges(
  locked: ReadonlySet<string>,
  paths: ReadonlyMap<string, LinePath>,
  zoom: number,
  visible: (path: LinePath) => boolean,
  room = MAX_LOCK_BADGES,
): readonly Rect[] {
  if (locked.size === 0 || !(zoom > 0) || !Number.isFinite(zoom)) return [];
  const badges: Rect[] = [];
  for (const id of locked) {
    if (badges.length >= room) break;
    const path = paths.get(id);
    if (path === undefined || !visible(path)) continue;
    const reach = Math.max(path.bounds.w, path.bounds.h);
    if (!(reach * zoom >= LOCK_BADGE_MIN_WIDTH)) continue;
    const middle = lineMiddle(path.line);
    if (middle !== undefined) {
      badges.push({ x: middle.x, y: middle.y, w: 0, h: 0 });
    }
  }
  return badges;
}
