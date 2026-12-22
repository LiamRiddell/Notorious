import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { nextTimerTurn } from "@notorious/common";
import { afterWork, inSlices, SLICE_MS } from "../src/slices.ts";

/**
 * A clock that moves `step` milliseconds each time it is read.
 */
function ticking(step: number): () => number {
  let now = 0;
  return () => (now += step);
}

Deno.test("slices: work that fits in the first slice is done before the call returns", () => {
  const seen: number[] = [];
  const work = inSlices([1, 2, 3], (item) => seen.push(item), SLICE_MS, () => 0);
  assertEquals(work, null);
  assertEquals(seen, [1, 2, 3]);
  assertEquals(inSlices([], () => seen.push(0)), null);
  assertEquals(seen, [1, 2, 3]);
});

Deno.test("slices: longer work goes on in later slices, in order, after the queue's turn", async () => {
  const seen: number[] = [];
  const items = Array.from({ length: 100 }, (_unused, index) => index);
  // Each look at the clock moves it past the slice: one look per 16 items ends each slice.
  const work = inSlices(items, (item) => seen.push(item), SLICE_MS, ticking(SLICE_MS));
  assert(work !== null);
  assertEquals(seen.length, 16);
  let turned = false;
  queueMicrotask(() => turned = true);
  await work;
  assert(turned);
  assertEquals(seen, items);
});

Deno.test("slices: a slice runs at least one item, however slow the clock says it is", async () => {
  const seen: string[] = [];
  const work = inSlices(["a", "b", "c"], (item) => seen.push(item), 0, ticking(1_000));
  assertEquals(seen.length >= 1, true);
  await work;
  assertEquals(seen, ["a", "b", "c"]);
});

Deno.test("slices: a throw in the first slice throws, in a later one rejects, and stops there", async () => {
  assertThrows(
    () =>
      inSlices([1], () => {
        throw new Error("first");
      }),
    Error,
    "first",
  );
  const seen: number[] = [];
  const items = Array.from({ length: 40 }, (_unused, index) => index);
  const work = inSlices(
    items,
    (item) => {
      if (item === 20) throw new Error("later");
      seen.push(item);
    },
    SLICE_MS,
    ticking(SLICE_MS),
  );
  assert(work !== null);
  await assertRejects(() => work, Error, "later");
  assertEquals(seen, items.slice(0, 20));
});

Deno.test("slices: what follows work runs at once with none, and after it with some", async () => {
  const order: string[] = [];
  assertEquals(afterWork(null, () => order.push("now")), null);
  assertEquals(order, ["now"]);
  const later = afterWork(
    nextTimerTurn().then(() => {
      order.push("work");
    }),
    () => order.push("then"),
  );
  assertEquals(order, ["now"]);
  await later;
  assertEquals(order, ["now", "work", "then"]);
});
