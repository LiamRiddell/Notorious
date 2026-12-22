/**
 * @module
 * The connectors a zoom step leaves to work out later (#1103): everything not near the screen is
 * owed, those that come near are taken first, the rest a batch at a time while a frame's slice
 * lasts, a step replaces what was owed, and nothing owed is lost or taken twice, however many
 * connectors there are and whatever their ids are named.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { FrameSlice } from "../src/frameSlice.ts";
import { OwedLines } from "../src/owedLines.ts";

Deno.test("owed lines: a step owes everything that is not near the screen", () => {
  const owed = new OwedLines();
  owed.step(["a", "b", "c", "d"], new Set(["b", "d"]));
  assertEquals(owed.size, 2);
  assert(owed.has("a") && owed.has("c"));
  assertFalse(owed.has("b"));
  // The next step owes what it leaves, whatever was owed before.
  owed.step(["a", "b", "c", "d"], new Set(["a", "c", "d"]));
  assertEquals(owed.size, 1);
  assert(owed.has("b"));
  owed.step([], new Set());
  assertEquals(owed.size, 0);
});

Deno.test("owed lines: those that come near are taken in the order they are listed, once", () => {
  const owed = new OwedLines();
  owed.step(["a", "b", "c", "d", "e"], new Set());
  assertEquals(owed.takeNear(["e", "x", "b", "e"]), ["e", "b"]);
  assertEquals(owed.takeNear(["e", "b"]), []);
  assertEquals(owed.size, 3);
  assertEquals(owed.take(2), ["a", "c"], "the oldest first");
  assertEquals(owed.take(10), ["d"]);
  assertEquals(owed.take(1), []);
  owed.step(["a"], new Set());
  owed.clear();
  assertEquals(owed.size, 0);
});

Deno.test("owed lines: 10,000 connectors drain over frames, near ones first, none lost or worked twice", () => {
  const all = Array.from({ length: 10_000 }, (_, at) => `c${at}`);
  const owed = new OwedLines();
  const near = new Set(all.slice(0, 900));
  owed.step(all, near);
  assertEquals(owed.size, 9_100);
  // The camera pans: 300 of the owed come near and are taken at once.
  const arriving = all.slice(5_000, 5_300);
  const worked = new Map<string, number>();
  for (const id of owed.takeNear(arriving)) worked.set(id, (worked.get(id) ?? 0) + 1);
  assertEquals(worked.size, 300);
  // The frames' spare time takes the rest, 64 at a time, until a slice of 2 ms (here 0.25 ms a
  // batch) is spent; a frame always works some out.
  let clock = 0;
  const slice = new FrameSlice(2, () => clock);
  let frames = 0;
  while (owed.size > 0) {
    frames++;
    slice.begin();
    while (owed.size > 0 && !slice.spent()) {
      for (const id of owed.take(64)) worked.set(id, (worked.get(id) ?? 0) + 1);
      clock += 0.25;
    }
    clock += 16;
    assert(frames < 1_000, "the work finishes");
  }
  assertEquals(frames, Math.ceil((9_100 - 300) / (8 * 64)));
  assertEquals(worked.size, 9_100, "every owed connector was worked out");
  assert([...worked.values()].every((times) => times === 1), "none twice");
  assert(all.slice(900).every((id) => worked.has(id)));
});

Deno.test("hostile: ids named like inherited properties and limits that are no number", () => {
  const owed = new OwedLines();
  owed.step(PROTOTYPE_WORDS, new Set());
  assertEquals(owed.size, PROTOTYPE_WORDS.length);
  assertEquals(owed.takeNear(["__proto__", "constructor", "nothing"]), [
    "__proto__",
    "constructor",
  ]);
  for (const value of NUMERIC_EDGES.filter((number) => !(number >= 1))) {
    assertEquals(owed.take(value), [], String(value));
  }
  assertEquals(owed.take(Infinity).length, PROTOTYPE_WORDS.length - 2);
  assertEquals(owed.size, 0);
});
