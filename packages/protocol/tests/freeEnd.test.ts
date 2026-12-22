/**
 * @module
 * Free connector ends on the wire (ADR-0089): what `FREE_END` takes and refuses, how a stored end
 * is read whatever it holds, comparing and storing ends, and the `connect` and `reconnect` edits
 * carrying a point.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { check, ValidationError } from "@notorious/validation";
import {
  type BoardOperation,
  FREE_END,
  MAX_COORDINATE,
  readBoardOperation,
  readTarget,
  sameTarget,
  storedTarget,
  targetBlock,
} from "../module.ts";

/**
 * Values no free end is: points past the board's edge or not numbers, points missing a field or
 * holding one more, and values of every other type.
 */
const NOT_POINTS: readonly unknown[] = [
  ...NUMERIC_EDGES.filter((value) => !(Math.abs(value) <= MAX_COORDINATE)).map((x) => ({
    x,
    y: 0,
  })),
  { x: MAX_COORDINATE * 2, y: 0 },
  { x: 0 },
  { y: 0 },
  { x: "1", y: 1 },
  { x: 1, y: 1, z: 1 },
  [1, 1],
  ...PROTOTYPE_WORDS,
  ...VALUE_EDGES.filter((value) => typeof value !== "object" || value === null),
];

Deno.test("free end: a point within the board is a free end, minus zero read as zero", () => {
  for (
    const point of [{ x: 0, y: 0 }, { x: -MAX_COORDINATE, y: MAX_COORDINATE }, { x: 1.5, y: -2 }]
  ) {
    const read = check(FREE_END, point);
    assert(read.ok, JSON.stringify(point));
    assertEquals(read.value, point);
  }
  const zero = check(FREE_END, { x: -0, y: -0 });
  assert(zero.ok && Object.is(zero.value.x, 0) && Object.is(zero.value.y, 0));
});

Deno.test("hostile: a value that is no point is refused, and the prototype is untouched", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of NOT_POINTS) assertEquals(check(FREE_END, value).ok, false, typeof value);
    const polluted = JSON.parse('{"x":1,"y":1,"__proto__":{"polluted":true}}');
    assertEquals(check(FREE_END, polluted).ok, false);
  });
});

Deno.test("free end: a stored end reads as a block, a fresh frozen point, or nothing", () => {
  assertEquals(readTarget("a"), "a");
  const stored = { x: -0, y: 2 };
  const read = readTarget(stored);
  assertEquals(read, { x: 0, y: 2 });
  assert(typeof read === "object" && Object.isFrozen(read) && read !== stored);
  // A field a newer build adds is not read; the point is kept.
  assertEquals(readTarget({ x: 1, y: 2, z: 3 }), { x: 1, y: 2 });
  for (
    const value of [{ x: Number.NaN, y: 0 }, { x: 2e9, y: 0 }, { x: "1", y: 1 }, null, 7, true]
  ) {
    assertEquals(readTarget(value), undefined, JSON.stringify(value));
  }
});

Deno.test("free end: ends compare by block or by point, and store as plain values", () => {
  assert(sameTarget("a", "a"));
  assert(!sameTarget("a", "b"));
  assert(sameTarget({ x: 1, y: 2 }, { x: 1, y: 2 }));
  assert(!sameTarget({ x: 1, y: 2 }, { x: 1, y: 3 }));
  assert(!sameTarget("a", { x: 1, y: 2 }));
  assertEquals(targetBlock("a"), "a");
  assertEquals(targetBlock({ x: 1, y: 2 }), null);
  const frozen = Object.freeze({ x: 1, y: 2 });
  const plain = storedTarget(frozen);
  assertEquals(plain, { x: 1, y: 2 });
  assert(typeof plain === "object" && !Object.isFrozen(plain), "a fresh plain object");
});

Deno.test("free end: connect and reconnect carry points, and refuse what is none", () => {
  const connect: BoardOperation = {
    action: "connect",
    id: "c1",
    from: "a",
    to: { x: 10, y: -20.5 },
  };
  assertEquals(readBoardOperation(connect), connect);
  const both: BoardOperation = {
    action: "connect",
    id: "c2",
    from: { x: 0, y: 0 },
    to: { x: 1, y: 0 },
  };
  assertEquals(readBoardOperation(both), both);
  const reconnect: BoardOperation = {
    action: "reconnect",
    id: "c1",
    end: "to",
    point: { x: 3, y: 4 },
  };
  assertEquals(readBoardOperation(reconnect), reconnect);
  for (const point of NOT_POINTS.filter((value) => typeof value !== "string")) {
    assertThrows(() => readBoardOperation({ ...connect, to: point }), ValidationError);
    assertThrows(() => readBoardOperation({ ...reconnect, point }), ValidationError);
  }
  // A block id still has to be an id.
  assertThrows(() => readBoardOperation({ ...connect, from: "not an id!" }), ValidationError);
});
