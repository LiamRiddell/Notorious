/**
 * @module
 * Where other people's and agents' cursors are drawn (#147, #621, ADR-0144). A pointer arrives at
 * most every PEER_INTERVAL_MS, so drawn at each point it moves in steps. `PeerMotion` keeps each
 * session's last few points with the time they arrived and draws the cursor PEER_TRAIL_MS behind
 * them, along a Catmull-Rom curve through them, so it glides through the turns it was given and
 * never guesses ahead. A jump longer than PEER_SNAP_PIXELS on the watcher's screen moves there at
 * once, a cursor still for PEER_IDLE_MS is idle (drawn faint, without its name), and with reduced
 * motion the cursor is drawn at its last point. The scene's own markers and the card layer both
 * read it, so the two never show one cursor in two places.
 *
 * ```mermaid
 * flowchart LR
 *   PRESENCE["Presence, every 50 ms"] -->|"receive(points, now, zoom)"| MOTION["PeerMotion: each session's last points"]
 *   MOTION -->|"at(session, now)"| SCENE["Scene markers, below 35%"]
 *   MOTION -->|"at(session, now)"| CARDS["Card layer cursors, from 35%"]
 * ```
 */
import type { Point } from "./camera.ts";

/**
 * How often a person's pointer is sent, at most, in milliseconds: the page sends its own no
 * faster, and a cursor glides from one point to the next over about this long.
 */
export const PEER_INTERVAL_MS = 50;

/**
 * How far behind the points it received a cursor is drawn, in milliseconds: one interval and a
 * frame, so the next point has nearly always arrived before the cursor needs it.
 */
export const PEER_TRAIL_MS = 70;

/**
 * A jump longer than this on the watcher's screen, in pixels, moves the cursor there at once
 * rather than sliding it across the board.
 */
export const PEER_SNAP_PIXELS = 600;

/**
 * How long a cursor stays still before it is idle, in milliseconds.
 */
export const PEER_IDLE_MS = 10_000;

/**
 * The most points kept for one session: enough for the curve around the drawn time.
 */
const KEPT_POINTS = 6;

/**
 * A point of a cursor and when it arrived, by `performance.now()`.
 */
interface Sample {
  readonly x: number;
  readonly y: number;
  readonly at: number;
}

/**
 * One session's cursor: its points, oldest first, and when it last moved.
 */
interface Track {
  samples: Sample[];
  movedAt: number;
}

/**
 * A cursor as a presence update gives it.
 */
export interface PeerPoint {
  readonly session: string;
  readonly cursor: Point | null;
}

/**
 * A cursor as it is drawn now: where, and whether it is idle.
 */
export interface PeerPlace {
  readonly x: number;
  readonly y: number;
  readonly idle: boolean;
}

/**
 * Whether a point can be drawn: both values finite numbers.
 */
function drawable(point: Point | null): point is Point {
  return point !== null && Number.isFinite(point.x) && Number.isFinite(point.y);
}

/**
 * The value at `share` (0 to 1) of the way from `one` to `two` on the Catmull-Rom curve through
 * `before`, `one`, `two` and `after`.
 */
function catmullRom(
  before: number,
  one: number,
  two: number,
  after: number,
  share: number,
): number {
  const square = share * share;
  const cube = square * share;
  return 0.5 * (2 * one + (two - before) * share +
    (2 * before - 5 * one + 4 * two - after) * square +
    (3 * one - before - 3 * two + after) * cube);
}

/**
 * Each other session's cursor, smoothed between the points it arrives at.
 */
export class PeerMotion {
  readonly #tracks = new Map<string, Track>();

  /**
   * Takes a presence update at `now`, the watcher's camera at `zoom`: a cursor that moved adds a
   * point, one that jumped further than PEER_SNAP_PIXELS on screen starts again there, and a
   * session with no cursor, or missing from `peers`, is forgotten. A point that is not a pair of
   * finite numbers leaves the cursor where it was.
   */
  receive(peers: readonly PeerPoint[], now: number, zoom: number): void {
    const present = new Set<string>();
    for (const peer of peers) {
      if (peer.cursor === null) continue;
      present.add(peer.session);
      if (drawable(peer.cursor)) this.#add(peer.session, peer.cursor, now, zoom);
    }
    for (const session of [...this.#tracks.keys()]) {
      if (!present.has(session)) this.#tracks.delete(session);
    }
  }

  /**
   * Adds `point` to the session's cursor, unless it is where the cursor already is.
   */
  #add(session: string, point: Point, now: number, zoom: number): void {
    const track = this.#tracks.get(session);
    const last = track?.samples.at(-1);
    if (track === undefined || last === undefined) {
      this.#tracks.set(session, { samples: [{ ...point, at: now }], movedAt: now });
      return;
    }
    if (last.x === point.x && last.y === point.y) return;
    track.movedAt = now;
    const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    if (Math.hypot(point.x - last.x, point.y - last.y) * scale > PEER_SNAP_PIXELS) {
      track.samples = [{ x: point.x, y: point.y, at: now }];
      return;
    }
    // After a pause the cursor sets off from where it rested one interval before this point,
    // so it glides there over an interval rather than across the whole pause.
    if (now - last.at > 2 * PEER_INTERVAL_MS) {
      track.samples.push({ x: last.x, y: last.y, at: now - PEER_INTERVAL_MS });
    }
    track.samples.push({ x: point.x, y: point.y, at: Math.max(now, last.at + 1) });
    if (track.samples.length > KEPT_POINTS) {
      track.samples.splice(0, track.samples.length - KEPT_POINTS);
    }
  }

  /**
   * Where the session's cursor is drawn at `now`, or undefined when it has none: on the curve
   * PEER_TRAIL_MS behind its points, or at its last point when `still` (reduced motion).
   */
  at(session: string, now: number, still = false): PeerPlace | undefined {
    const track = this.#tracks.get(session);
    const last = track?.samples.at(-1);
    if (track === undefined || last === undefined) return undefined;
    const idle = now - track.movedAt >= PEER_IDLE_MS;
    if (still) return { x: last.x, y: last.y, idle };
    const point = pointAt(track.samples, now - PEER_TRAIL_MS);
    return { x: point.x, y: point.y, idle };
  }

  /**
   * The sessions with a cursor, in the order they first arrived.
   */
  sessions(): IterableIterator<string> {
    return this.#tracks.keys();
  }

  /**
   * Whether any cursor is still on its way to its last point at `now`, so another frame is
   * needed.
   */
  moving(now: number): boolean {
    for (const track of this.#tracks.values()) {
      const last = track.samples.at(-1);
      if (track.samples.length > 1 && last !== undefined && now - PEER_TRAIL_MS < last.at) {
        return true;
      }
    }
    return false;
  }

  /**
   * When the next cursor turns idle, after `now`, or undefined when none will.
   */
  nextIdle(now: number): number | undefined {
    let next: number | undefined;
    for (const track of this.#tracks.values()) {
      const idleAt = track.movedAt + PEER_IDLE_MS;
      if (idleAt > now && (next === undefined || idleAt < next)) next = idleAt;
    }
    return next;
  }

  /**
   * Forgets every cursor.
   */
  clear(): void {
    this.#tracks.clear();
  }
}

/**
 * The point on the curve through `samples` (oldest first, at least one) at `time`: the first
 * point before them, the last after them, and between two the Catmull-Rom curve through them
 * and their neighbors.
 */
function pointAt(samples: readonly Sample[], time: number): Point {
  const first = samples[0];
  const last = samples.at(-1);
  if (first === undefined || last === undefined) return { x: 0, y: 0 };
  if (time <= first.at) return first;
  if (time >= last.at) return last;
  let index = 0;
  while (index < samples.length - 2 && (samples[index + 1]?.at ?? last.at) <= time) index++;
  const one = samples[index] ?? first;
  const two = samples[index + 1] ?? last;
  // A cursor at rest stays put, rather than drifting along the curve toward where it goes next.
  if (one.x === two.x && one.y === two.y) return one;
  const before = samples[index - 1] ?? one;
  const after = samples[index + 2] ?? two;
  const share = (time - one.at) / (two.at - one.at);
  return {
    x: catmullRom(before.x, one.x, two.x, after.x, share),
    y: catmullRom(before.y, one.y, two.y, after.y, share),
  };
}
