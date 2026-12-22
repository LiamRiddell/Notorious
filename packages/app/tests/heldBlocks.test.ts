/**
 * @module
 * Tests for which blocks a new list of locks changes the holder of (../src/heldBlocks.ts): a
 * lock taken, let go of, or passed to someone else, and hostile lists that must not throw.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneLock } from "@notorious/canvas";
import { heldChanges } from "../src/heldBlocks.ts";

/**
 * A lock on `block` held by `session`.
 */
function lock(block: string, session: string, name = session): SceneLock {
  return { block, holder: { session, name } };
}

Deno.test("held blocks: a lock taken, let go of or passed on changes its block", () => {
  const before = [lock("a", "s1"), lock("b", "s2"), lock("c", "s3")];
  const after = [lock("a", "s1"), lock("b", "s4"), lock("d", "s2")];
  assertEquals([...heldChanges(before, after)].sort(), ["b", "c", "d"]);
  assertEquals([...heldChanges(before, before)], [], "the same locks change nothing");
  assertEquals([...heldChanges([], [])], []);
  // The same holder under a new name reads as a change, since the menu shows the name.
  assertEquals([...heldChanges([lock("a", "s1", "Ann")], [lock("a", "s1", "Bea")])], ["a"]);
});

Deno.test("held blocks: hostile lists change only what they name and never throw", async () => {
  const hostile = [...PROTOTYPE_WORDS, ...TEXT_EDGES].map((word) => lock(word, word));
  await expectPrototypeUntouched(() => {
    assertEquals(heldChanges([], hostile).size, new Set(hostile.map((entry) => entry.block)).size);
    assertEquals(heldChanges(hostile, hostile).size, 0);
  });
  // Entries that are not locks are skipped, as a broken event from the core would be.
  const broken = [null, undefined, 7, {}, { block: 5 }, { block: "x" }];
  assertEquals([...heldChanges(broken, [])], ["x"]);
  assertEquals([...heldChanges(undefined, [lock("a", "s1")])], ["a"]);
});

Deno.test("held blocks: 10,000 locks are compared in under 20 ms", () => {
  const many = Array.from({ length: 10_000 }, (_, index) => lock(`b${index}`, "s1"));
  const moved = many.map((entry, index) => index % 2 === 0 ? entry : lock(entry.block, "s2"));
  // Warmed once, as the board controller is by the time locks change. The first call also pays
  // for compiling the comparison, and a single timing catches whatever collection the tests run
  // before it left behind, so the fastest of five is the comparison's own cost.
  assertEquals(heldChanges(many, moved).size, 5_000);
  let fastest = Number.POSITIVE_INFINITY;
  for (let round = 0; round < 5; round++) {
    const started = performance.now();
    const changed = heldChanges(many, moved);
    fastest = Math.min(fastest, performance.now() - started);
    assertEquals(changed.size, 5_000);
  }
  assertEquals(fastest < 20, true, `took ${fastest} ms`);
});
