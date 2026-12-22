/**
 * @module
 * The padlock badges of locked groups (#2473). A group draws nothing and is never in the index of
 * blocks on screen, so the walk over the visible blocks never reaches it; its badge hangs from the
 * box round its members instead. The groups are the blocks that gather members, so the walk is
 * over the fewer of the locked blocks and the blocks that hold members, as `takeOnScreen` walks
 * the fewer of a mark and the blocks on screen.
 *
 * ```mermaid
 * flowchart LR
 *   LOCKED["Locked blocks"] --> FEWER{"Which set is smaller?"}
 *   PARENTS["Blocks that hold members"] --> FEWER
 *   FEWER -->|"each in both"| BOX["The box round its members"]
 *   BOX -->|"wide enough on screen"| BADGE["Padlock badge"]
 * ```
 */
import { type Camera, type Rect, visibleRect } from "./camera.ts";
import { type LinePath, lockedLineBadges } from "./lockedLines.ts";
import { LOCK_BADGE_MIN_WIDTH, MAX_LOCK_BADGES } from "./overlayBadges.ts";

/**
 * The boxes the padlock badges of locked groups hang from: for each block in both `locked` and
 * `parents` (the blocks that hold members), the box `take` gives, or none for a block that is no
 * group, has no box or is too small on screen. The smaller set is walked, and the walk stops at
 * `most` badges, rounded down; a cap that is no number above 0 takes nothing.
 */
export function lockedGroupBadges(
  locked: ReadonlySet<string>,
  parents: ReadonlyMap<string, unknown>,
  take: (id: string) => Rect | undefined,
  most: number,
): Rect[] {
  const badges: Rect[] = [];
  const limit = Math.floor(most);
  if (!(limit > 0) || locked.size === 0 || parents.size === 0) return badges;
  const ids = locked.size <= parents.size ? locked : parents.keys();
  const other = locked.size <= parents.size ? parents : locked;
  for (const id of ids) {
    if (!other.has(id)) continue;
    const rect = take(id);
    if (rect === undefined) continue;
    badges.push(rect);
    if (badges.length >= limit) break;
  }
  return badges;
}

/**
 * What the badges that are not of blocks on screen are drawn from: the locked blocks, the blocks
 * that hold members and the box a group covers, and the locked lines with their drawn paths.
 */
export interface ExtraLockedBadges {
  readonly groups: {
    readonly locked: ReadonlySet<string>;
    readonly parents: ReadonlyMap<string, unknown>;
    readonly rectOf: (id: string) => Rect | undefined;
  };
  readonly lines: {
    readonly locked: ReadonlySet<string>;
    readonly paths: ReadonlyMap<string, LinePath>;
  };
  readonly camera: Camera;
  readonly screen: { readonly width: number; readonly height: number };
}

/**
 * `taken`, the badges of locked blocks, then the padlock badges of the locked groups and the
 * locked lines in view, so that all of them are at most MAX_LOCK_BADGES. A group is on screen when
 * its box meets what the camera shows and is at least LOCK_BADGE_MIN_WIDTH pixels wide at its zoom.
 */
export function lockedExtraBadges(taken: readonly Rect[], extras: ExtraLockedBadges): Rect[] {
  const { groups, lines, camera, screen } = extras;
  const zoom = camera.zoom;
  const view = visibleRect(camera, screen.width, screen.height);
  const wide = zoom > 0 && Number.isFinite(zoom);
  const drawn = wide
    ? lockedGroupBadges(groups.locked, groups.parents, (id) => {
      const rect = groups.rectOf(id);
      return rect !== undefined && rect.w * zoom >= LOCK_BADGE_MIN_WIDTH && meets(rect, view)
        ? rect
        : undefined;
    }, MAX_LOCK_BADGES - taken.length)
    : [];
  const room = MAX_LOCK_BADGES - taken.length - drawn.length;
  const onScreen = (path: LinePath) => meets(path.bounds, view);
  return [...taken, ...drawn, ...lockedLineBadges(lines.locked, lines.paths, zoom, onScreen, room)];
}

/**
 * Whether two boxes touch or overlap.
 */
function meets(box: Rect, view: Rect): boolean {
  return box.x <= view.x + view.w && box.x + box.w >= view.x &&
    box.y <= view.y + view.h && box.y + box.h >= view.y;
}
