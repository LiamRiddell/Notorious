/**
 * @module
 * Tests for the highlight of blocks a connector drag crosses (#519): the ids read safely from
 * anything the scene is handed, the cap, the change report that keeps a repeat from redrawing,
 * and the boxes cached so a frame in which nothing moved allocates nothing.
 */
import { assert, assertEquals, assertFalse, assertStrictEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
} from "#test-kit";
import type { Rect } from "../src/camera.ts";
import { MAX_CROSSED_BLOCKS } from "../src/connectorCrossings.ts";
import {
  CrossedHighlight,
  crossedIdsOf,
  MAX_CROSSED_ID_LENGTH,
  MAX_CROSSED_IDS_READ,
} from "../src/crossedHighlight.ts";

const BOXES = new Map<string, Rect>([
  ["a", { x: 0, y: 0, w: 10, h: 10 }],
  ["b", { x: 20, y: 0, w: 10, h: 10 }],
]);
const boxOf = (id: string) => BOXES.get(id);

Deno.test("crossed ids: a list of ids is kept in order, once each", () => {
  assertEquals(crossedIdsOf(["a", "b", "a", "c"]), ["a", "b", "c"]);
  assertEquals(crossedIdsOf([]), []);
});

Deno.test("crossed ids: only the first MAX_CROSSED_BLOCKS distinct ids are kept", () => {
  const many = Array.from({ length: 100 }, (_, position) => `id-${position}`);
  const kept = crossedIdsOf(many);
  assertEquals(kept.length, MAX_CROSSED_BLOCKS);
  assertEquals(kept[0], "id-0");
  assertEquals(crossedIdsOf([...many, ...many]).length, MAX_CROSSED_BLOCKS);
});

Deno.test("crossed ids: anything that is not a plain list of ids clears the highlight", () => {
  // A list with holes, a list-like object and values of the wrong type are each not a list of ids.
  const sparse = new Array<string>(3);
  const hostile: unknown[] = [
    undefined,
    null,
    0,
    NaN,
    "a",
    {},
    { length: 1, 0: "a" },
    [1],
    [null],
    [""],
    ["a", 2],
    [["a"]],
    sparse,
    Array.from({ length: MAX_CROSSED_IDS_READ + 1 }, (_, position) => `${position}`),
    ["x".repeat(MAX_CROSSED_ID_LENGTH + 1)],
  ];
  for (const value of hostile) assertEquals(crossedIdsOf(value), [], String(value));
  const trap = new Proxy(["a"], {
    get() {
      throw new TypeError("boom");
    },
  });
  assertEquals(crossedIdsOf(trap), []);
});

Deno.test("crossed ids: text shaped like markup, look-alikes and prototype words stay plain text", async () => {
  await expectPrototypeUntouched(() => {
    const words = [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES.filter((text) =>
        text.length > 0 && text.length <= MAX_CROSSED_ID_LENGTH && text !== "\uD800"
      ),
    ];
    const kept = crossedIdsOf(words);
    assertEquals(kept, [...new Set(words)].slice(0, MAX_CROSSED_BLOCKS));
    // A text too long to be an id, and a lone surrogate, each refuse their whole list.
    assertEquals(crossedIdsOf([...words, "\uD800"]), []);
    assertEquals(crossedIdsOf([...words, ...TEXT_EDGES.slice(-1)]), []);
    const highlight = new CrossedHighlight();
    assert(highlight.set(PROTOTYPE_WORDS));
    assertEquals(highlight.boxes(() => undefined), []);
  });
});

Deno.test("crossed highlight: a new list reports a change, the same list again does not", () => {
  const highlight = new CrossedHighlight();
  assertFalse(highlight.set([]));
  assertFalse(highlight.set(undefined));
  assert(highlight.set(["a", "b"]));
  assertFalse(highlight.set(["a", "b"]));
  assertFalse(highlight.set(["a", "b", "a"]));
  assert(highlight.set(["b", "a"]));
  assertEquals(highlight.ids, ["b", "a"]);
  assert(highlight.set(["b"]));
  assert(highlight.set([]));
  assertEquals(highlight.ids, []);
  assert(highlight.set(["a"]));
  assert(highlight.set("not a list"));
  assertEquals(highlight.ids, []);
});

Deno.test("crossed highlight: boxes follow the ids and skip a block with no box", () => {
  const highlight = new CrossedHighlight();
  assertEquals(highlight.boxes(boxOf), []);
  highlight.set(["a", "gone", "b"]);
  assertEquals(highlight.boxes(boxOf), [
    present(BOXES.get("a"), "box a"),
    present(BOXES.get("b"), "box b"),
  ]);
  highlight.set([]);
  assertEquals(highlight.boxes(boxOf), []);
});

Deno.test("crossed highlight: nothing is allocated while neither the ids nor a box changed", () => {
  const highlight = new CrossedHighlight();
  assertStrictEquals(highlight.boxes(boxOf), highlight.boxes(boxOf));
  highlight.set(["a", "b"]);
  const first = highlight.boxes(boxOf);
  for (let frame = 0; frame < 1_000; frame++) assertStrictEquals(highlight.boxes(boxOf), first);
  // A same list set again leaves the cache alone.
  highlight.set(["a", "b"]);
  assertStrictEquals(highlight.boxes(boxOf), first);
  // The empty highlight is one shared array.
  highlight.set([]);
  const empty = highlight.boxes(boxOf);
  highlight.set(["a"]);
  highlight.set([]);
  assertStrictEquals(highlight.boxes(boxOf), empty);
});

Deno.test("crossed highlight: a block that moved is drawn where it is now", () => {
  const moving = new Map(BOXES);
  const highlight = new CrossedHighlight();
  highlight.set(["a"]);
  assertEquals(highlight.boxes((id) => moving.get(id)), [{ x: 0, y: 0, w: 10, h: 10 }]);
  moving.set("a", { x: 500, y: 500, w: 10, h: 10 });
  assertEquals(highlight.boxes((id) => moving.get(id)), [{ x: 500, y: 500, w: 10, h: 10 }]);
  moving.delete("a");
  assertEquals(highlight.boxes((id) => moving.get(id)), []);
  moving.set("a", { x: 1, y: 1, w: 1, h: 1 });
  assertEquals(highlight.boxes((id) => moving.get(id)), [{ x: 1, y: 1, w: 1, h: 1 }]);
});

Deno.test("crossed highlight: boxes are read from a set at the cap within a frame's time", () => {
  const highlight = new CrossedHighlight();
  const ids = Array.from({ length: MAX_CROSSED_BLOCKS }, (_, position) => `b${position}`);
  const box = { x: 0, y: 0, w: 1, h: 1 };
  highlight.set(ids);
  highlight.boxes(() => box);
  const started = performance.now();
  for (let frame = 0; frame < 10_000; frame++) highlight.boxes(() => box);
  assertFasterThan(performance.now() - started, 200, "the time limit");
});
