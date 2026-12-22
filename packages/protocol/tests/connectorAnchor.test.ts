/**
 * @module
 * Connector anchors on the wire (ADR-0083): what `CONNECTOR_ANCHOR` takes and refuses, how a
 * stored anchor is read whatever it holds, and the `connect` and `reconnect` edits carrying them.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { check, ValidationError } from "@notorious/validation";
import {
  type BoardOperation,
  CONNECTOR_ANCHOR,
  NAMED_ANCHORS,
  readAnchor,
  readBoardOperation,
  sameAnchor,
  storedAnchor,
} from "../module.ts";

/**
 * Values no anchor is: prototype words, look-alikes, padded and capitalized names, points off
 * the block, points missing a field or holding one more, and values of every other type.
 */
const NOT_ANCHORS: readonly unknown[] = [
  ...PROTOTYPE_WORDS,
  ...TEXT_EDGES,
  "Auto",
  " left",
  "тop",
  "middle",
  { x: 0.5 },
  { y: 0.5 },
  { x: 0.5, y: 0.5, z: 0 },
  { x: "0", y: "0" },
  ...NUMERIC_EDGES.filter((value) => !(value >= 0 && value <= 1)).map((x) => ({ x, y: 0 })),
  ...VALUE_EDGES.filter((value) => typeof value !== "string"),
];

Deno.test("connector anchor: a name, or a point inside the block, and nothing else", async () => {
  for (const name of NAMED_ANCHORS) assert(check(CONNECTOR_ANCHOR, name).ok, name);
  for (const point of [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.25, y: 0.75 }]) {
    assertEquals(check(CONNECTOR_ANCHOR, point), { ok: true, value: point });
  }
  const zero = check(CONNECTOR_ANCHOR, { x: -0, y: 0.5 });
  assert(zero.ok && typeof zero.value === "object" && Object.is(zero.value.x, 0), "minus zero");
  await expectPrototypeUntouched(() => {
    for (const value of NOT_ANCHORS) {
      assertEquals(check(CONNECTOR_ANCHOR, value).ok, false, typeof value);
    }
  });
});

Deno.test("connector anchor: a stored value reads as its anchor, or auto, and never throws", () => {
  assertEquals(readAnchor("left"), "left");
  assertEquals(readAnchor({ x: 1, y: 0.5 }), { x: 1, y: 0.5 });
  assert(Object.isFrozen(readAnchor({ x: 1, y: 0.5 })), "a read point is frozen");
  const zero = readAnchor({ x: -0, y: 0 });
  assert(typeof zero === "object" && Object.is(zero.x, 0), "minus zero reads as 0");
  // A point a newer build gave another field keeps its point.
  assertEquals(readAnchor({ x: 0.5, y: 1, z: 0 }), { x: 0.5, y: 1 });
  for (const value of NOT_ANCHORS) {
    const kept = typeof value === "object" && value !== null && Object.hasOwn(value, "z");
    if (!kept) assertEquals(readAnchor(value), "auto", typeof value);
  }
  assertEquals(readAnchor(undefined), "auto");
});

Deno.test("connector anchor: two anchors compare by name or by point", () => {
  assert(sameAnchor("top", "top"));
  assert(!sameAnchor("top", "auto"));
  assert(sameAnchor({ x: 0.5, y: 1 }, { x: 0.5, y: 1 }));
  assert(!sameAnchor({ x: 0.5, y: 1 }, { x: 0.5, y: 0 }));
  assert(!sameAnchor({ x: 0, y: 0 }, "left"));
  assertEquals(storedAnchor("right"), "right");
  const point = { x: 0.5, y: 0 };
  const stored = storedAnchor(point);
  assertEquals(stored, point);
  assert(stored !== point, "a point is stored as a plain copy");
});

Deno.test("connector anchor: connect and reconnect carry anchors, and refuse what is none", () => {
  const connect: BoardOperation = {
    action: "connect",
    id: "c1",
    from: "a",
    to: "b",
    fromAnchor: "right",
    toAnchor: { x: 0, y: 0.5 },
  };
  assertEquals(readBoardOperation(connect), connect);
  const reconnect: BoardOperation = {
    action: "reconnect",
    id: "c1",
    end: "to",
    block: "c",
    anchor: "auto",
  };
  assertEquals(readBoardOperation(reconnect), reconnect);
  for (const anchor of NOT_ANCHORS.filter((value) => value !== undefined)) {
    assertThrows(() => readBoardOperation({ ...connect, toAnchor: anchor }), ValidationError);
    assertThrows(() => readBoardOperation({ ...reconnect, anchor }), ValidationError);
  }
  // A reconnect names its end, always; an anchor left out is `auto`, and whether it gives a block
  // or a free end's point is the board's to check (ADR-0089).
  for (const end of [...PROTOTYPE_WORDS, "From", "both", "", 1]) {
    assertThrows(() => readBoardOperation({ ...reconnect, end }), ValidationError);
  }
  const { anchor: _anchor, ...noAnchor } = reconnect;
  assertEquals(readBoardOperation(noAnchor), noAnchor);
  assertThrows(() => readBoardOperation({ ...reconnect, block: "__proto__!" }), ValidationError);
});
