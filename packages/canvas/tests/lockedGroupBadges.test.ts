/**
 * @module
 * The padlock badges of locked groups (#2473): a locked group on screen draws one at the box round
 * its members, a group too small or off screen draws none, a block that holds members but is no
 * group draws none here, the cap holds, whichever set is smaller is walked, and hostile ids, sizes
 * and zooms give an honest answer and never throw.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { lockedExtraBadges, lockedGroupBadges } from "../src/lockedGroupBadges.ts";
import { LOCK_BADGE_MIN_WIDTH, MAX_LOCK_BADGES } from "../src/overlayBadges.ts";
import type { Rect } from "../src/camera.ts";

const BOX: Rect = { x: 10, y: 20, w: 200, h: 100 };
const SCREEN = { width: 1000, height: 800 };
const CAMERA = { x: 0, y: 0, zoom: 1 };

/**
 * `count` badges of locked blocks already taken.
 */
function takenOf(count: number): Rect[] {
  return Array.from({ length: count }, () => BOX);
}

/**
 * The extras for the groups given, each drawn at `BOX` unless `boxes` says otherwise.
 */
function extrasOf(
  locked: readonly string[],
  parents: readonly string[],
  boxes: ReadonlyMap<string, Rect> = new Map(),
  camera = CAMERA,
) {
  return {
    groups: {
      locked: new Set(locked),
      parents: new Map(parents.map((id) => [id, new Set<string>()])),
      rectOf: (id: string) => boxes.get(id) ?? BOX,
    },
    lines: { locked: new Set<string>(), paths: new Map() },
    camera,
    screen: SCREEN,
  };
}

Deno.test("lockedGroupBadges: a locked group that holds members has a badge at its box", () => {
  const taken = lockedGroupBadges(new Set(["g"]), new Map([["g", 1]]), () => BOX, 10);
  assertEquals(taken, [BOX]);
});

Deno.test("lockedGroupBadges: a locked block that holds nothing, or a holder not locked, has none", () => {
  const holders = new Map([["held", 1]]);
  assertEquals(lockedGroupBadges(new Set(["empty"]), holders, () => BOX, 10), []);
  assertEquals(lockedGroupBadges(new Set(["other"]), holders, () => BOX, 10), []);
});

Deno.test("lockedGroupBadges: the cap holds and a cap that is no number above 0 takes nothing", () => {
  const ids = Array.from({ length: 30 }, (_, at) => `g${at}`);
  const locked = new Set(ids);
  const parents = new Map(ids.map((id) => [id, 1]));
  assertEquals(lockedGroupBadges(locked, parents, () => BOX, 7).length, 7);
  assertEquals(lockedGroupBadges(locked, parents, () => BOX, 7.9).length, 7);
  for (const most of [0, -1, Number.NaN, -Infinity]) {
    assertEquals(lockedGroupBadges(locked, parents, () => BOX, most), [], String(most));
  }
});

Deno.test("lockedGroupBadges: walks the smaller set and asks the other", () => {
  const asked: string[] = [];
  const locked = new Set(["g1"]);
  const parents = new Map(Array.from({ length: 500 }, (_, at) => [`g${at}`, 1] as const));
  const taken = lockedGroupBadges(locked, parents, (id) => {
    asked.push(id);
    return BOX;
  }, 10);
  assertEquals(taken.length, 1);
  assertEquals(asked, ["g1"]);
  // The other way round: many locked, one holder.
  asked.length = 0;
  lockedGroupBadges(
    parents.size > 1 ? new Set(parents.keys()) : locked,
    new Map([["g499", 1]]),
    (id) => {
      asked.push(id);
      return BOX;
    },
    10,
  );
  assertEquals(asked, ["g499"]);
});

Deno.test("lockedGroupBadges: hostile: prototype words as ids touch nothing", () => {
  const ids = [...PROTOTYPE_WORDS];
  expectPrototypeUntouched(() => {
    const taken = lockedGroupBadges(
      new Set(ids),
      new Map(ids.map((id) => [id, 1])),
      () => BOX,
      100,
    );
    assertEquals(taken.length, ids.length);
  });
});

Deno.test("lockedExtraBadges: a locked group on screen carries a badge, a small or distant one does not", () => {
  const small: Rect = { x: 0, y: 0, w: LOCK_BADGE_MIN_WIDTH - 1, h: 500 };
  const far: Rect = { x: 5_000, y: 0, w: 200, h: 100 };
  const boxes = new Map([["small", small], ["far", far]]);
  const badges = lockedExtraBadges(
    [],
    extrasOf(["on", "small", "far"], ["on", "small", "far"], boxes),
  );
  assertEquals(badges, [BOX]);
});

Deno.test("lockedExtraBadges: zooming out drops the badge of a group that shrinks below the minimum", () => {
  const near = lockedExtraBadges([], extrasOf(["g"], ["g"], new Map(), { x: 0, y: 0, zoom: 1 }));
  assertEquals(near.length, 1);
  const out = lockedExtraBadges([], extrasOf(["g"], ["g"], new Map(), { x: 0, y: 0, zoom: 0.05 }));
  assertEquals(out, []);
});

Deno.test("lockedExtraBadges: a group with no box draws none", () => {
  const extras = extrasOf(["g"], ["g"]);
  assertEquals(
    lockedExtraBadges([], { ...extras, groups: { ...extras.groups, rectOf: () => undefined } }),
    [],
  );
});

Deno.test("lockedExtraBadges: the badges after those taken stay under the cap", () => {
  const ids = Array.from({ length: MAX_LOCK_BADGES + 50 }, (_, at) => `g${at}`);
  assertEquals(lockedExtraBadges([], extrasOf(ids, ids)).length, MAX_LOCK_BADGES);
  assertEquals(
    lockedExtraBadges(takenOf(MAX_LOCK_BADGES - 3), extrasOf(ids, ids)).length,
    MAX_LOCK_BADGES,
  );
  assertEquals(
    lockedExtraBadges(takenOf(MAX_LOCK_BADGES), extrasOf(ids, ids)).length,
    MAX_LOCK_BADGES,
  );
});

Deno.test("lockedExtraBadges: hostile: a zoom or a taken count that is no number gives none, never a throw", () => {
  for (const zoom of NUMERIC_EDGES) {
    const camera = { x: 0, y: 0, zoom };
    const badges = lockedExtraBadges([], extrasOf(["g"], ["g"], new Map(), camera));
    assertEquals(Array.isArray(badges), true, String(zoom));
  }
  for (const zoom of [0, -1, Number.NaN, Infinity]) {
    assertEquals(
      lockedExtraBadges([], extrasOf(["g"], ["g"], new Map(), { x: 0, y: 0, zoom })),
      [],
      String(zoom),
    );
  }
  assertEquals(lockedExtraBadges([BOX], extrasOf(["g"], ["g"])), [BOX, BOX]);
});
