/**
 * @module
 * Where other people's cursors are drawn (#147, #621, ADR-0144): a cursor glides through the
 * points it receives, PEER_TRAIL_MS behind them and never ahead, sets off after a pause over one
 * interval, jumps at once past PEER_SNAP_PIXELS on screen, turns idle after PEER_IDLE_MS, and is
 * drawn at its last point with reduced motion. Boundary: one point, the same point again, a
 * session gone or without a cursor. Hostile: values that cannot be measured, prototype words as
 * sessions, and 50 people moving at once within a frame.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
} from "#test-kit";
import {
  PEER_IDLE_MS,
  PEER_INTERVAL_MS,
  PEER_SNAP_PIXELS,
  PEER_TRAIL_MS,
  PeerMotion,
  type PeerPlace,
} from "../src/peerMotion.ts";

/**
 * Where `session` is drawn at `now`, failing the test when it is not drawn.
 */
function placeOf(motion: PeerMotion, session: string, now: number, still = false): PeerPlace {
  const place = motion.at(session, now, still);
  if (place === undefined) throw new Error(`${session} should be drawn`);
  return place;
}

/**
 * A motion that received `points` for "ayo", one every PEER_INTERVAL_MS from time 0.
 */
function moved(points: readonly { x: number; y: number }[], zoom = 1): PeerMotion {
  const motion = new PeerMotion();
  points.forEach((cursor, index) => {
    motion.receive([{ session: "ayo", cursor }], index * PEER_INTERVAL_MS, zoom);
  });
  return motion;
}

Deno.test("peer motion: a cursor glides between its points, trailing them", () => {
  const motion = moved([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }]);
  const last = 2 * PEER_INTERVAL_MS;
  // Drawn PEER_TRAIL_MS behind: halfway between the first two points at their middle time.
  const middle = placeOf(motion, "ayo", PEER_INTERVAL_MS / 2 + PEER_TRAIL_MS);
  assertAlmostEquals(middle.x, 50, 8);
  assertEquals(middle.y, 0);
  // Never past the last point it was given, however late.
  assertEquals(placeOf(motion, "ayo", last + PEER_TRAIL_MS + 1_000).x, 200);
  assert(motion.moving(last), "still on its way to the last point");
  assertEquals(motion.moving(last + PEER_TRAIL_MS), false, "arrived");
});

Deno.test("peer motion: a cursor turns through its points on a curve, not straight lines", () => {
  // Right, then down: the curve rounds the corner, so between the corner's neighbors it leaves
  // the straight line from one to the next.
  const motion = moved([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 200 }]);
  const between = placeOf(motion, "ayo", PEER_INTERVAL_MS * 1.5 + PEER_TRAIL_MS);
  assert(between.x > 100, `the curve swings past the corner, at x ${between.x}`);
  // It passes through each point it was given.
  const atCorner = placeOf(motion, "ayo", PEER_INTERVAL_MS + PEER_TRAIL_MS);
  assertAlmostEquals(atCorner.x, 100, 1e-9);
  assertAlmostEquals(atCorner.y, 0, 1e-9);
});

Deno.test("peer motion: after a pause a cursor sets off over one interval, not the pause", () => {
  const motion = new PeerMotion();
  motion.receive([{ session: "ayo", cursor: { x: 0, y: 0 } }], 0, 1);
  motion.receive([{ session: "ayo", cursor: { x: 100, y: 0 } }], 5_000, 1);
  // Just after the point arrives the cursor is still at rest, then reaches it one interval on.
  assertEquals(placeOf(motion, "ayo", 5_000).x, 0);
  assertEquals(placeOf(motion, "ayo", 5_000 + PEER_TRAIL_MS).x, 100);
  const halfway = placeOf(motion, "ayo", 5_000 - PEER_INTERVAL_MS / 2 + PEER_TRAIL_MS);
  assertAlmostEquals(halfway.x, 50, 8);
});

Deno.test("peer motion: a jump longer than PEER_SNAP_PIXELS on screen moves there at once", () => {
  // 2,000 board units at 100% is far past the snap; the cursor is there at once.
  const motion = moved([{ x: 0, y: 0 }, { x: 2_000, y: 0 }]);
  assertEquals(placeOf(motion, "ayo", PEER_INTERVAL_MS).x, 2_000);
  assertEquals(motion.moving(PEER_INTERVAL_MS), false);
  // The same jump at 10% is 200 pixels on screen, so it glides.
  const far = moved([{ x: 0, y: 0 }, { x: 2_000, y: 0 }], 0.1);
  assert(placeOf(far, "ayo", PEER_INTERVAL_MS).x < 2_000);
  // Just under the snap glides, just over jumps.
  const under = moved([{ x: 0, y: 0 }, { x: PEER_SNAP_PIXELS, y: 0 }]);
  assertEquals(placeOf(under, "ayo", PEER_INTERVAL_MS).x, 0);
  const over = moved([{ x: 0, y: 0 }, { x: PEER_SNAP_PIXELS + 1, y: 0 }]);
  assertEquals(placeOf(over, "ayo", PEER_INTERVAL_MS).x, PEER_SNAP_PIXELS + 1);
});

Deno.test("peer motion: a still cursor turns idle, and moving wakes it", () => {
  const motion = moved([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  assertEquals(placeOf(motion, "ayo", PEER_IDLE_MS).idle, false);
  assertEquals(motion.nextIdle(1_000), PEER_INTERVAL_MS + PEER_IDLE_MS);
  assertEquals(placeOf(motion, "ayo", PEER_INTERVAL_MS + PEER_IDLE_MS).idle, true);
  assertEquals(motion.nextIdle(PEER_INTERVAL_MS + PEER_IDLE_MS), undefined, "nothing left to turn");
  // The same point again is no move.
  motion.receive([{ session: "ayo", cursor: { x: 10, y: 0 } }], 20_000, 1);
  assertEquals(placeOf(motion, "ayo", 20_000).idle, true);
  motion.receive([{ session: "ayo", cursor: { x: 20, y: 0 } }], 20_000, 1);
  assertEquals(placeOf(motion, "ayo", 20_000).idle, false);
});

Deno.test("peer motion: with reduced motion a cursor is drawn at its last point", () => {
  const motion = moved([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  assertEquals(placeOf(motion, "ayo", PEER_INTERVAL_MS, true).x, 100);
});

Deno.test("peer motion: boundary: one point, no cursor, and someone gone", () => {
  const motion = moved([{ x: 5, y: 6 }]);
  assertEquals(placeOf(motion, "ayo", 0), { x: 5, y: 6, idle: false });
  assertEquals(motion.moving(0), false, "one point has nowhere to go");
  motion.receive([{ session: "ayo", cursor: null }], 10, 1);
  assertEquals(motion.at("ayo", 10), undefined, "a cursor taken off the board hides at once");
  motion.receive([{ session: "ayo", cursor: { x: 1, y: 1 } }], 20, 1);
  motion.receive([], 30, 1);
  assertEquals(motion.at("ayo", 30), undefined, "someone who left is forgotten");
  assertEquals(motion.at("nobody", 30), undefined);
  assertEquals(motion.nextIdle(30), undefined);
  motion.receive([{ session: "ayo", cursor: { x: 1, y: 1 } }], 40, 1);
  motion.clear();
  assertEquals(motion.at("ayo", 40), undefined);
});

Deno.test("peer motion: hostile: values that cannot be measured leave the cursor where it was", () => {
  for (const value of NUMERIC_EDGES) {
    const motion = moved([{ x: 10, y: 20 }]);
    motion.receive([{ session: "ayo", cursor: { x: value, y: value } }], PEER_INTERVAL_MS, value);
    const place = placeOf(motion, "ayo", 5_000);
    assert(Number.isFinite(place.x) && Number.isFinite(place.y), `${value} drew ${place.x}`);
    // A finite value is a real point, which the cursor may move to; anything else is ignored.
    if (!Number.isFinite(value)) assertEquals(place, { x: 10, y: 20, idle: false });
  }
  // A cursor that never had a finite point is not drawn, yet stays known.
  const unknown = new PeerMotion();
  unknown.receive([{ session: "x", cursor: { x: Number.NaN, y: 0 } }], 0, 1);
  assertEquals(unknown.at("x", 0), undefined);
});

Deno.test("peer motion: hostile: prototype words are ordinary sessions", async () => {
  await expectPrototypeUntouched(() => {
    const motion = new PeerMotion();
    const peers = PROTOTYPE_WORDS.map((session, index) => ({
      session,
      cursor: { x: index, y: index },
    }));
    motion.receive(peers, 0, 1);
    for (const [index, session] of PROTOTYPE_WORDS.entries()) {
      assertEquals(placeOf(motion, session, 0).x, index);
    }
    assertEquals(motion.at("hasOwnProperty", 0)?.x, PROTOTYPE_WORDS.indexOf("hasOwnProperty"));
  });
});

Deno.test("peer motion: hostile: 50 people moving at once cost well under a frame", () => {
  const motion = new PeerMotion();
  const sessions = Array.from({ length: 50 }, (_, index) => `peer-${index}`);
  for (let step = 0; step < 20; step++) {
    motion.receive(
      sessions.map((session, index) => ({
        session,
        cursor: { x: step * 10 + index, y: Math.sin(step) * 50 },
      })),
      step * PEER_INTERVAL_MS,
      1,
    );
  }
  const now = 19 * PEER_INTERVAL_MS;
  // Warmed, then 1,000 frames of every cursor; each frame must be well inside 0.5 ms.
  for (const session of sessions) motion.at(session, now);
  const started = performance.now();
  for (let frame = 0; frame < 1_000; frame++) {
    for (const session of sessions) motion.at(session, now + frame / 10);
    motion.moving(now);
  }
  const perFrame = (performance.now() - started) / 1_000;
  assertFasterThan(perFrame, 0.5, `a frame of 50 cursors took ${perFrame} ms`);
});
