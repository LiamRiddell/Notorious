/**
 * @module
 * Where the padlock of a connector locked in place sits (#1099, ADR-0300): at the middle of the
 * drawn line, only on a line long enough on screen, only for a line on screen, at most the room
 * given, and never for a zoom or a line that is no number or has no points.
 */
import { assert, assertEquals } from "@std/assert";
import type { PathPoint } from "@notorious/model/blocks";
import { lineMiddle, type LinePath, lockedLineBadges } from "../src/lockedLines.ts";
import { LOCK_BADGE_MIN_WIDTH } from "../src/overlayBadges.ts";

/**
 * A path of the points given, with the fields the badges read.
 */
function pathOf(...points: readonly PathPoint[]): LinePath {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {
    line: points,
    bounds: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y },
  };
}

const SHOWN = () => true;

Deno.test("lineMiddle: the point half way along a straight line", () => {
  assertEquals(lineMiddle([{ x: 0, y: 0 }, { x: 100, y: 0 }]), { x: 50, y: 0 });
  assertEquals(lineMiddle([{ x: 0, y: 0 }, { x: 0, y: -80 }]), { x: 0, y: -40 });
});

Deno.test("lineMiddle: half way by length along a bent line, not by points", () => {
  // 100 across then 300 down: half of 400 is 200, which is 100 down the second stretch.
  const bent = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 300 }];
  assertEquals(lineMiddle(bent), { x: 100, y: 100 });
});

Deno.test("lineMiddle: boundary: no points, one point and coincident points", () => {
  assertEquals(lineMiddle([]), undefined);
  assertEquals(lineMiddle([{ x: 7, y: 9 }]), { x: 7, y: 9 });
  assertEquals(lineMiddle([{ x: 7, y: 9 }, { x: 7, y: 9 }]), { x: 7, y: 9 });
});

Deno.test("lineMiddle: hostile: points that are not numbers never throw", () => {
  const nan = lineMiddle([{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }]);
  assert(nan !== undefined);
  assertEquals(lineMiddle([{ x: 0, y: 0 }, { x: Infinity, y: 0 }]) !== undefined, true);
});

Deno.test("lockedLineBadges: one badge, a point at the middle of each locked line on screen", () => {
  const paths = new Map([
    ["a", pathOf({ x: 0, y: 0 }, { x: 400, y: 0 })],
    ["b", pathOf({ x: 0, y: 100 }, { x: 0, y: 300 })],
  ]);
  const badges = lockedLineBadges(new Set(["a", "b"]), paths, 1, SHOWN);
  assertEquals(badges, [{ x: 200, y: 0, w: 0, h: 0 }, { x: 0, y: 200, w: 0, h: 0 }]);
});

Deno.test("lockedLineBadges: a line too short on screen, off screen or not drawn has none", () => {
  const paths = new Map([
    ["short", pathOf({ x: 0, y: 0 }, { x: LOCK_BADGE_MIN_WIDTH - 1, y: 0 })],
    ["off", pathOf({ x: 0, y: 0 }, { x: 400, y: 0 })],
    ["fits", pathOf({ x: 0, y: 0 }, { x: LOCK_BADGE_MIN_WIDTH, y: 0 })],
  ]);
  const badges = lockedLineBadges(
    new Set(["short", "off", "fits", "gone"]),
    paths,
    1,
    (path) => path !== paths.get("off"),
  );
  assertEquals(badges.length, 1);
  assertEquals(badges[0]?.x, LOCK_BADGE_MIN_WIDTH / 2);
});

Deno.test("lockedLineBadges: zooming out drops the badge of a line that shrinks below the minimum", () => {
  const paths = new Map([["a", pathOf({ x: 0, y: 0 }, { x: 400, y: 0 })]]);
  const locked = new Set(["a"]);
  assertEquals(lockedLineBadges(locked, paths, 0.1, SHOWN).length, 1);
  assertEquals(lockedLineBadges(locked, paths, 0.01, SHOWN).length, 0);
});

Deno.test("lockedLineBadges: at most the room given, in the order of the set", () => {
  const paths = new Map<string, LinePath>();
  const locked = new Set<string>();
  for (let at = 0; at < 50; at++) {
    paths.set(`c${at}`, pathOf({ x: 0, y: at * 10 }, { x: 400, y: at * 10 }));
    locked.add(`c${at}`);
  }
  const badges = lockedLineBadges(locked, paths, 1, SHOWN, 3);
  assertEquals(badges.map((badge) => badge.y), [0, 10, 20]);
  assertEquals(lockedLineBadges(locked, paths, 1, SHOWN, 0), []);
  assertEquals(lockedLineBadges(locked, paths, 1, SHOWN).length, 50);
});

Deno.test("lockedLineBadges: hostile: a zoom that is no number, none locked or an empty path", () => {
  const paths = new Map([["a", pathOf({ x: 0, y: 0 }, { x: 400, y: 0 })]]);
  const locked = new Set(["a"]);
  for (const zoom of [Number.NaN, 0, -1, Infinity, -Infinity]) {
    assertEquals(lockedLineBadges(locked, paths, zoom, SHOWN), [], String(zoom));
  }
  assertEquals(lockedLineBadges(new Set(), paths, 1, SHOWN), []);
  const empty = new Map<string, LinePath>([["a", {
    line: [],
    bounds: { x: 0, y: 0, w: 400, h: 0 },
  }]]);
  assertEquals(lockedLineBadges(locked, empty, 1, SHOWN), []);
  // A line id that is a prototype name reads nothing.
  assertEquals(lockedLineBadges(new Set(["__proto__", "constructor"]), paths, 1, SHOWN), []);
});
