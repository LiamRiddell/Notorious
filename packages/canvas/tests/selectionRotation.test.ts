/**
 * @module
 * Turning a selection of several blocks together (#103): each middle turns about the box's middle,
 * sizes stay, kinds that turn take the angle and the rest stay upright, at ordinary, boundary and
 * hostile values, and for 500 blocks at once.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES, present } from "#test-kit";
import {
  groupCommit,
  groupPreview,
  type RotateGroupGesture,
  turnAbout,
  type TurningBlock,
} from "../src/selectionRotation.ts";

/**
 * A block for the tests: 100 by 50 at `x`, `y`, straight, of a kind that turns unless told.
 */
function turning(
  id: string,
  x: number,
  y: number,
  extra: Partial<TurningBlock> = {},
): TurningBlock {
  return { id, x, y, w: 100, h: 50, rotation: 0, rotatable: true, ...extra };
}

Deno.test("selection rotation: a quarter turn carries each middle about the box's middle", () => {
  const blocks = [turning("left", 0, 0), turning("right", 200, 0, { rotatable: false })];
  // The box runs from 0 to 300 by 0 to 50, its middle at 150, 25.
  const [left, right] = turnAbout(blocks, { x: 150, y: 25 }, 90);
  const first = present(left, "the left block");
  const second = present(right, "the right block");
  // The left block's middle, 100 left of the box's middle, turns to 100 above it.
  assertAlmostEquals(first.x + 50, 150, 1e-9);
  assertAlmostEquals(first.y + 25, -75, 1e-9);
  assertEquals(first.rotation, 90);
  // The right block's middle, 100 right, turns to 100 below; its kind does not turn.
  assertAlmostEquals(second.x + 50, 150, 1e-9);
  assertAlmostEquals(second.y + 25, 125, 1e-9);
  assertEquals(second.rotation, null);
});

Deno.test("selection rotation: angles add and wrap into (-180, 180], a full turn changes nothing", () => {
  const blocks = [turning("a", 0, 0, { rotation: 170 }), turning("b", 300, 100, { rotation: -90 })];
  const turned = turnAbout(blocks, { x: 200, y: 75 }, 30);
  assertEquals(turned.map((place) => place.rotation), [-160, -60]);
  const whole = turnAbout(blocks, { x: 200, y: 75 }, 360);
  assertEquals(whole.map(({ x, y }) => ({ x, y })), [{ x: 0, y: 0 }, { x: 300, y: 100 }]);
  assertEquals(whole.map((place) => place.rotation), [170, -90]);
  // A half turn reads 180, never -180.
  assertEquals(turnAbout([turning("c", 0, 0)], { x: 0, y: 0 }, -180)[0]?.rotation, 180);
});

Deno.test("selection rotation: sizes stay and distances to the middle are kept", () => {
  const blocks = [turning("a", -40, 10), turning("b", 220, 300), turning("c", 90, -120)];
  const center = { x: 100, y: 90 };
  for (const degrees of [15, -45, 90, 135, 180, 222.5]) {
    const turned = turnAbout(blocks, center, degrees);
    blocks.forEach((block, index) => {
      const place = present(turned[index], block.id);
      const before = Math.hypot(block.x + 50 - center.x, block.y + 25 - center.y);
      const after = Math.hypot(place.x + 50 - center.x, place.y + 25 - center.y);
      assertAlmostEquals(after, before, 1e-9, `${block.id} at ${degrees}`);
    });
  }
});

Deno.test("selection rotation: no blocks, a block at the middle, and zero turn nothing", () => {
  assertEquals(turnAbout([], { x: 0, y: 0 }, 90), []);
  const middle = turnAbout([turning("m", -50, -25)], { x: 0, y: 0 }, 90)[0];
  assertAlmostEquals(present(middle).x, -50, 1e-9);
  assertAlmostEquals(present(middle).y, -25, 1e-9);
  assertEquals(turnAbout([turning("z", 7, 9)], { x: 0, y: 0 }, 0)[0], {
    id: "z",
    x: 7,
    y: 9,
    rotation: 0,
  });
});

Deno.test("hostile: angles, centers and boxes that are no finite number turn or move nothing", () => {
  const block = turning("a", 10, 20, { rotation: 30 });
  for (const degrees of [NaN, Infinity, -Infinity]) {
    assertEquals(turnAbout([block], { x: 0, y: 0 }, degrees), [{
      id: "a",
      x: 10,
      y: 20,
      rotation: 30,
    }]);
  }
  for (const center of [{ x: NaN, y: 0 }, { x: 0, y: Infinity }]) {
    assertEquals(turnAbout([block], center, 90)[0]?.rotation, 30);
    assertEquals(turnAbout([block], center, 90)[0]?.x, 10);
  }
  // A box that is no number keeps its place; an angle that is none reads as straight.
  const broken = turning("b", NaN, 5, { rotation: NaN });
  assertEquals(turnAbout([broken], { x: 0, y: 0 }, 90)[0], { id: "b", x: NaN, y: 5, rotation: 90 });
  // Every numeric edge gives an answer with no NaN where the input had none.
  for (const value of NUMERIC_EDGES) {
    const [place] = turnAbout([turning("e", value, value)], { x: 0, y: 0 }, value);
    const answer = present(place, `the place for ${value}`);
    if (Number.isFinite(value)) assert(Number.isFinite(answer.rotation ?? 0), `${value}`);
  }
});

Deno.test("hostile: ids shaped like prototype names are carried as they are", () => {
  const ids = ["__proto__", "constructor", "toString"];
  const turned = turnAbout(ids.map((id, index) => turning(id, index * 120, 0)), { x: 0, y: 0 }, 45);
  assertEquals(turned.map((place) => place.id), ids);
});

Deno.test("selection rotation: 500 blocks, mixed kinds that turn and do not, in one pass", () => {
  const blocks = Array.from(
    { length: 500 },
    (_, index) =>
      turning(`b${index}`, (index % 25) * 130, Math.floor(index / 25) * 80, {
        rotatable: index % 3 !== 0,
        rotation: (index * 7) % 360 - 179,
      }),
  );
  const center = { x: 1600, y: 800 };
  const started = performance.now();
  const turned = turnAbout(blocks, center, 90);
  const took = performance.now() - started;
  assertEquals(turned.length, 500);
  assertFasterThan(took, 50, `500 blocks took ${took} ms`);
  turned.forEach((place, index) => {
    const block = present(blocks[index]);
    assertEquals(place.id, block.id);
    // A quarter turn clockwise takes an offset (dx, dy) to (-dy, dx).
    const dx = block.x + 50 - center.x;
    const dy = block.y + 25 - center.y;
    assertAlmostEquals(place.x + 50 - center.x, -dy, 1e-6);
    assertAlmostEquals(place.y + 25 - center.y, dx, 1e-6);
    if (!block.rotatable) assertEquals(place.rotation, null);
    else assert(place.rotation !== null && place.rotation > -180 && place.rotation <= 180);
  });
});

/**
 * A selection turn of `angle` degrees about 200, 25: a shape at the origin and a frame at 300, 0
 * holding a card at 320, 10.
 */
function gestureAt(angle: number): RotateGroupGesture {
  return {
    kind: "rotateGroup",
    center: { x: 200, y: 25 },
    blocks: [turning("shape", 0, 0), turning("frame", 300, 0, { rotatable: false })],
    followers: [{ id: "card", root: "frame", x: 320, y: 10, w: 20, h: 20 }],
    start: 0,
    angle,
  };
}

Deno.test("group preview: followers move as far as their holder and do not turn", () => {
  const { places, rotations } = groupPreview(gestureAt(180));
  const frame = present(places.get("frame"), "the frame");
  const card = present(places.get("card"), "the card");
  assertAlmostEquals(frame.x, 0, 1e-9);
  assertAlmostEquals(card.x - frame.x, 20, 1e-9);
  assertAlmostEquals(card.y - frame.y, 10, 1e-9);
  assertEquals([...rotations], [["shape", 180]]);
  // A follower whose holder is not among the blocks stays where it is shown now.
  const orphan = {
    ...gestureAt(90),
    followers: [{ id: "x", root: "gone", x: 0, y: 0, w: 1, h: 1 }],
  };
  assertEquals(groupPreview(orphan).places.has("x"), false);
});

Deno.test("group commit: whole places for what moved, the new angles, and nothing for no turn", () => {
  const turn = present(groupCommit(gestureAt(180), () => true), "a change");
  assertEquals(turn.moves, [
    { id: "shape", x: 300, y: 0 },
    { id: "frame", x: 0, y: 0 },
    { id: "card", x: 20, y: 10 },
  ]);
  assertEquals(turn.turns, [{ id: "shape", rotation: 180 }]);
  for (const angle of [0, 360, -720, NaN, Infinity]) {
    assertEquals(groupCommit(gestureAt(angle), () => true), null, `${angle}`);
  }
  // Blocks someone removed meanwhile are left out; with none left there is no change.
  const left = present(groupCommit(gestureAt(90), (id) => id !== "shape"));
  assertEquals(left.turns, []);
  assertEquals(left.moves.map((move) => move.id), ["frame", "card"]);
  assertEquals(groupCommit(gestureAt(90), () => false), null);
});
