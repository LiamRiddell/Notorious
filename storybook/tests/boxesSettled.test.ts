/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import type { ChromeBox } from "../harness/chromeOverlap.ts";
import {
  boxesKey,
  boxesSettled,
  MAX_BOXES_WAIT_MS,
  STILL_FRAMES,
} from "../harness/boxesSettled.ts";

/**
 * A box at `left` with fixed other edges.
 */
function box(path: string, left: number): ChromeBox {
  return {
    path,
    kind: "region",
    left,
    right: left + 100,
    top: 0,
    bottom: 40,
    insideOf: [],
    declared: null,
  };
}

/**
 * A reader that answers each list in turn and then the last one for ever, counting its reads.
 */
function steps(lists: readonly (readonly ChromeBox[])[]): {
  read: () => readonly ChromeBox[];
  reads: () => number;
} {
  let count = 0;
  return {
    read: () => lists[Math.min(count++, lists.length - 1)] ?? [],
    reads: () => count,
  };
}

Deno.test("boxes settled: boxes that never move are still after two frames", async () => {
  const still = steps([[box("a", 0)]]);
  assertEquals(await boxesSettled(still.read, 1000, () => 0, () => Promise.resolve()), true);
  // One read to start with and one for each still frame.
  assertEquals(still.reads(), 1 + STILL_FRAMES);
});

Deno.test("boxes settled: boxes on their way are waited for until they stop", async () => {
  const moving = steps([
    [box("a", 0)],
    [box("a", 10)],
    [box("a", 20)],
    [box("a", 30)],
    [box("a", 30)],
    [box("a", 30)],
  ]);
  assertEquals(await boxesSettled(moving.read, 1000, () => 0, () => Promise.resolve()), true);
  assertEquals(moving.reads(), 6);
});

Deno.test("boxes settled: one still frame between two moves is not enough", async () => {
  const flicker = steps([
    [box("a", 0)],
    [box("a", 0)],
    [box("a", 5)],
    [box("a", 5)],
    [box("a", 9)],
    [box("a", 9)],
    [box("a", 9)],
  ]);
  assertEquals(await boxesSettled(flicker.read, 1000, () => 0, () => Promise.resolve()), true);
  assertEquals(flicker.reads(), 7);
});

Deno.test("boxes settled: boxes that never stop end at the limit, never hang", async () => {
  let clock = 0;
  let left = 0;
  const result = await boxesSettled(
    () => [box("a", left++)],
    200,
    () => clock,
    () => {
      clock += 16;
      return Promise.resolve();
    },
  );
  assertEquals(result, false);
  assert(clock <= 200 + 16);
});

Deno.test("boxes settled: a hostile limit is kept inside its range", async () => {
  for (const limit of [Number.NaN, Number.POSITIVE_INFINITY, -5, Number.MAX_VALUE]) {
    let clock = 0;
    let left = 0;
    const result = await boxesSettled(
      () => [box("a", left++)],
      limit,
      () => clock,
      () => {
        clock += 1000;
        return Promise.resolve();
      },
    );
    assertEquals(result, false, String(limit));
    assert(clock <= MAX_BOXES_WAIT_MS + 1000, String(limit));
  }
});

Deno.test("boxes key: a moved edge, a new box and a new path each change the key", () => {
  const base = boxesKey([box("a", 0)]);
  assert(boxesKey([box("a", 1)]) !== base);
  assert(boxesKey([box("a", 0), box("b", 0)]) !== base);
  assert(boxesKey([box("b", 0)]) !== base);
  assertEquals(boxesKey([]), "");
  assertEquals(boxesKey([box("a", 0)]), base);
});
