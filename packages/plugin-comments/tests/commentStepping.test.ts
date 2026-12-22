/**
 * @module
 * Stepping between comment threads by keyboard (#1907): reading order is top to bottom and then
 * start to end, a step reaches the next or previous reachable thread and wraps at either end,
 * and a step from a thread just read, from none or from a draft still works. Hostile: pins with
 * no place, prototype-named ids, thousands of pins, and nothing reachable.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { readingOrder, stepThread } from "../src/commentStepping.ts";

const at = (id: string, x: number, y: number) => ({ id, point: { x, y } });

Deno.test("reading order: top to bottom, then start to end, then by id", () => {
  const order = readingOrder([at("d", 5, 50), at("b", 50, 10), at("a", 5, 10), at("c", 5, 10)]);
  assertEquals(order.map((one) => one.id), ["a", "c", "b", "d"]);
  assertEquals(readingOrder([]), []);
});

Deno.test("reading order: a pin with no place goes last and never throws", () => {
  const order = readingOrder([at("x", NaN, NaN), at("a", 1, 1), at("y", 0, Infinity)]);
  assertEquals(order[0]?.id, "a");
  assertEquals(order.slice(1).map((one) => one.id), ["y", "x"]);
  assertEquals(order.length, 3);
});

Deno.test("step: next and previous walk the reachable threads", () => {
  const order = readingOrder([at("a", 0, 0), at("b", 0, 10), at("c", 0, 20), at("d", 0, 30)]);
  const unread = new Set(["a", "c", "d"]);
  assertEquals(stepThread(order, unread, null, 1), { id: "a", index: 0, count: 4, wrap: "none" });
  assertEquals(stepThread(order, unread, "a", 1).id, "c");
  // b is read, so the step from it still reaches the next unread one.
  assertEquals(stepThread(order, unread, "b", 1).id, "c");
  assertEquals(stepThread(order, unread, "b", -1).id, "a");
  assertEquals(stepThread(order, unread, null, -1), {
    id: "d",
    index: 3,
    count: 4,
    wrap: "none",
  });
});

Deno.test("step: three presses from the start open the third unread thread", () => {
  const order = readingOrder([at("a", 0, 0), at("b", 0, 10), at("c", 0, 20), at("d", 0, 30)]);
  const unread = new Set(["a", "b", "d"]);
  let current: string | null = null;
  const seen: string[] = [];
  for (let press = 0; press < 3; press++) {
    const step = stepThread(order, unread, current, 1);
    current = step.id;
    seen.push(step.id ?? "");
    // Opening a thread reads it.
    unread.delete(step.id ?? "");
  }
  assertEquals(seen, ["a", "b", "d"]);
});

Deno.test("step: past the last it wraps to the first, and says so", () => {
  const order = readingOrder([at("a", 0, 0), at("b", 0, 10)]);
  const all = new Set(["a", "b"]);
  assertEquals(stepThread(order, all, "b", 1), { id: "a", index: 0, count: 2, wrap: "start" });
  assertEquals(stepThread(order, all, "a", -1), { id: "b", index: 1, count: 2, wrap: "end" });
});

Deno.test("step: the only reachable thread is its own neighbor, and nothing reachable is none", () => {
  const order = readingOrder([at("a", 0, 0), at("b", 0, 10)]);
  assertEquals(stepThread(order, new Set(["a"]), "a", 1).id, "a");
  assertEquals(stepThread(order, new Set(["a"]), "a", 1).wrap, "start");
  assertEquals(stepThread(order, new Set(), "a", 1), {
    id: null,
    index: -1,
    count: 2,
    wrap: "none",
  });
  assertEquals(stepThread([], new Set(), null, 1).id, null);
  // A draft or a thread that is gone as the current one steps from the near end.
  assertEquals(stepThread(order, new Set(["a", "b"]), "draft-1", 1).id, "a");
  assertEquals(stepThread(order, new Set(["a", "b"]), "draft-1", -1).id, "b");
});

Deno.test("step: hostile ids are only ids, and a long board steps in order", () => {
  for (const word of PROTOTYPE_WORDS) {
    const order = readingOrder([at(word, 0, 0), at("z", 0, 1)]);
    assertEquals(stepThread(order, new Set([word, "z"]), word, 1).id, "z");
    assertEquals(stepThread(order, new Set(["z"]), "toString", 1).id, "z");
  }
  const many = Array.from({ length: 5000 }, (_, index) => at(`t${index}`, index % 50, index / 50));
  const order = readingOrder(many);
  const all = new Set(many.map((one) => one.id));
  assertEquals(stepThread(order, all, order[4999]?.id ?? null, 1).wrap, "start");
});
