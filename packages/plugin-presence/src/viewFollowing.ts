/**
 * @module
 * Following a collaborator's view (#153, ADR-0151): while the person follows someone, their
 * camera takes the leader's view each time it changes, centered and as wide as the window, in a
 * 120 ms ease (a jump with reduced motion). An agent sends no view, so following one follows the
 * area it works on: its selection, kept whole on screen, else its pointer. Following stops on the
 * person's own pan, zoom, wheel or press on the board, Escape, Stop, or the leader leaving; a
 * pointer that only moves does not stop it.
 *
 * ```mermaid
 * flowchart LR
 *   PRESENCE["Presence: the others"] -->|"peers"| FOLLOWER["ViewFollower"]
 *   FOLLOWER -->|"the leader's area"| TARGET["followTarget"]
 *   TARGET -->|"glide, 120 ms"| CAMERA["The person's camera"]
 *   INPUT["Own pan, zoom, wheel, press, Escape, Stop"] -->|"stop"| FOLLOWER
 *   FOLLOWER -->|"following"| STORE["Board store: frame and pill"]
 * ```
 */
import {
  type Camera,
  clampZoom,
  type PresenceEntry,
  type Rect,
  type Viewport,
} from "@notorious/app/plugin";
import { DURATION } from "@notorious/ui/motion";

/**
 * How long the camera eases to each new view of the leader's, in milliseconds: `duration-fast`.
 */
export const FOLLOW_GLIDE_MS: number = DURATION["duration-fast"];

/**
 * The share of the window an agent's selection may take when it is fitted on screen.
 */
export const AGENT_AREA_SHARE = 0.8;

/**
 * The camera that shows `view` in `viewport`: the view's middle in the window's middle, the
 * view's width across the whole window, the zoom kept within its limits. Null for a view or a
 * window that is not finite or has no size.
 */
export function followCamera(view: Rect, viewport: Viewport): Camera | null {
  if (![view.x, view.y, view.w, view.h].every(Number.isFinite)) return null;
  if (!(view.w > 0) || !(view.h > 0)) return null;
  if (!(viewport.width > 0) || !(viewport.height > 0)) return null;
  const zoom = clampZoom(viewport.width / view.w);
  return centeredAt({ x: view.x + view.w / 2, y: view.y + view.h / 2 }, zoom, viewport);
}

/**
 * The camera at `zoom` with board point `middle` in the middle of `viewport`.
 */
function centeredAt(
  middle: { readonly x: number; readonly y: number },
  zoom: number,
  viewport: Viewport,
): Camera | null {
  const camera = {
    x: middle.x - viewport.width / 2 / zoom,
    y: middle.y - viewport.height / 2 / zoom,
    zoom,
  };
  return Number.isFinite(camera.x) && Number.isFinite(camera.y) ? camera : null;
}

/**
 * The smallest rectangle round `rects`, leaving out any that is not finite; null when none is
 * left.
 */
export function boundsOf(rects: readonly Rect[]): Rect | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const rect of rects) {
    if (![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) continue;
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
  }
  if (!Number.isFinite(left) || !Number.isFinite(right - left)) return null;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Where following `leader` takes a camera now at `camera` in `viewport`. A view the leader sends
 * is matched as `followCamera` says. Without one (an agent): its selected blocks, read through
 * `blockRect`, are centered and kept whole on screen, zoomed out only as far as that needs; else
 * its pointer is centered at the zoom the person has. Null when the leader shows no place.
 */
export function followTarget(
  leader: PresenceEntry,
  camera: Camera,
  viewport: Viewport,
  blockRect: (id: string) => Rect | undefined,
): Camera | null {
  if (leader.view !== undefined) return followCamera(leader.view, viewport);
  if (!(viewport.width > 0) || !(viewport.height > 0)) return null;
  const area = boundsOf(leader.selection.flatMap((id) => blockRect(id) ?? []));
  if (area !== null) {
    const fits = Math.min(
      (viewport.width * AGENT_AREA_SHARE) / Math.max(area.w, 1e-9),
      (viewport.height * AGENT_AREA_SHARE) / Math.max(area.h, 1e-9),
    );
    const zoom = clampZoom(Math.min(camera.zoom, fits));
    return centeredAt({ x: area.x + area.w / 2, y: area.y + area.h / 2 }, zoom, viewport);
  }
  const cursor = leader.cursor;
  if (cursor === null || !Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return null;
  return centeredAt(cursor, clampZoom(camera.zoom), viewport);
}

/**
 * Whether two cameras differ by more than one screen pixel or a hundredth of a zoom step.
 */
export function cameraMoved(last: Camera | null, next: Camera): boolean {
  if (last === null) return true;
  const zoom = next.zoom > 0 ? next.zoom : 1;
  return Math.abs(next.x - last.x) * zoom > 1 || Math.abs(next.y - last.y) * zoom > 1 ||
    Math.abs(next.zoom / last.zoom - 1) > 0.001;
}
