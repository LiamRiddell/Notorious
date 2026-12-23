/**
 * @module
 * Tests for the held arrow nudge in ../src/heldNudge.ts (#1398): a press and its repeats add up to
 * one offset shown ahead, the last held key coming up lands it as one set of moves, Escape drops it
 * with the keys still down moving nothing more, and a fresh press of a key whose release was lost
 * is told apart. Boundary: no blocks, a step of zero, a nudge back to where it began, two keys held
 * at once. Hostile: steps that are not finite numbers, prototype words and look-alikes as ids and
 * key names, and a hold over 10,000 blocks.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  percentile,
  PROTOTYPE_WORDS,
  scaledLimit,
  TEXT_EDGES,
} from "#test-kit";
import type { Rect } from "../src/camera.ts";
import { heldKeyName, HeldNudge } from "../src/heldNudge.ts";

/**
 * A 100 by 100 block's place at `x`, `y`.
 */
function at(x: number, y: number): Rect {
  return { x, y, w: 100, h: 100 };
}

/**
 * A nudge started over blocks `a` at 0,0 and `b` at 200,50.
 */
function started(): HeldNudge {
  const nudge = new HeldNudge();
  assert(nudge.start(new Map([["a", at(0, 0)], ["b", at(200, 50)]])));
  return nudge;
}

const everyBlock = () => true;

Deno.test("held nudge: a press and its repeats show one growing offset, landing once", () => {
  const nudge = started();
  assertEquals(nudge.press("ArrowRight", 1, 0)?.get("a"), at(1, 0));
  for (let repeat = 0; repeat < 29; repeat++) nudge.press("ArrowRight", 1, 0);
  assertEquals(nudge.offset, { x: 30, y: 0 });
  const shown = nudge.press("ArrowRight", 0, 0);
  assertEquals(shown?.get("b"), at(230, 50), "the size comes along unchanged");
  assert(nudge.release("ArrowRight"), "the last key up lands it");
  assertEquals(nudge.end(everyBlock), [{ id: "a", x: 30, y: 0 }, { id: "b", x: 230, y: 50 }]);
  assertFalse(nudge.active);
  assertEquals(nudge.end(everyBlock), null, "landing twice sends nothing");
});

Deno.test("held nudge: with two arrows held, it lands only when both are up", () => {
  const nudge = started();
  nudge.press("ArrowRight", 10, 0);
  nudge.press("ArrowDown", 0, 10);
  assertFalse(nudge.release("ArrowRight"), "Down is still held");
  nudge.press("ArrowDown", 0, 10);
  assert(nudge.release("ArrowDown"));
  assertEquals(nudge.end(everyBlock)?.[0], { id: "a", x: 10, y: 20 });
});

Deno.test("held nudge: a release of a key it never heard changes nothing", () => {
  const idle = new HeldNudge();
  assertFalse(idle.release("ArrowLeft"));
  assertEquals(idle.press("ArrowLeft", -1, 0), null, "no press shows before a start");
  const nudge = started();
  nudge.press("ArrowLeft", -1, 0);
  assertFalse(nudge.release("ShiftLeft"));
  assertFalse(nudge.release("ArrowRight"));
  assert(nudge.active);
});

Deno.test("held nudge: starting while one shows changes nothing", () => {
  const nudge = started();
  nudge.press("ArrowUp", 0, -10);
  assertFalse(nudge.start(new Map([["c", at(5, 5)]])));
  assertEquals(nudge.end(everyBlock)?.map((move) => move.id), ["a", "b"]);
});

Deno.test("held nudge: Escape drops it, and the keys still down move nothing until they come up", () => {
  const nudge = started();
  nudge.press("ArrowRight", 1, 0);
  assert(nudge.drop());
  assertFalse(nudge.active);
  assertEquals(nudge.end(everyBlock), null, "nothing lands after a drop");
  assertFalse(nudge.drop(), "a second Escape has nothing to drop");
  assert(nudge.swallows("ArrowRight", true), "the held key's repeats are swallowed");
  assertFalse(nudge.swallows("ArrowLeft", true), "another key's are not");
  nudge.release("ArrowRight");
  assertFalse(nudge.swallows("ArrowRight", true), "once up, the key nudges again");
  // A fresh press after Escape, the release unheard, nudges again too.
  nudge.start(new Map([["a", at(0, 0)]]));
  nudge.press("ArrowDown", 0, 1);
  nudge.drop();
  assertFalse(nudge.swallows("ArrowDown", false));
  assertFalse(nudge.swallows("ArrowDown", true));
});

Deno.test("held nudge: a fresh press of a key still counted as down is a lost release", () => {
  const nudge = started();
  assertFalse(nudge.lostRelease("ArrowRight", false), "nothing held yet");
  nudge.press("ArrowRight", 1, 0);
  assertFalse(nudge.lostRelease("ArrowRight", true), "a repeat is the same hold");
  assert(nudge.lostRelease("ArrowRight", false), "a new press means the release was lost");
  assertFalse(nudge.lostRelease("ArrowLeft", false), "another key joins the hold");
  nudge.forgetKeys();
  assertFalse(nudge.lostRelease("ArrowRight", false), "a blur forgets every key");
});

Deno.test("held nudge: landing leaves out blocks gone and blocks back where they began", () => {
  const nudge = started();
  nudge.press("ArrowRight", 5, 0);
  nudge.press("ArrowLeft", -5, 0);
  assertEquals(nudge.end(everyBlock), [], "back where it began: nothing to send");
  const removed = started();
  removed.press("ArrowDown", 0, 1);
  assertEquals(removed.end((id) => id !== "a"), [{ id: "b", x: 200, y: 51 }]);
  const empty = new HeldNudge();
  empty.start(new Map());
  assertEquals(empty.press("ArrowUp", 0, -1)?.size, 0);
  assertEquals(empty.end(everyBlock), []);
});

Deno.test("held nudge: places land at whole units, as a drag's do", () => {
  const nudge = new HeldNudge();
  nudge.start(new Map([["a", at(0.4, 10.6)]]));
  nudge.press("ArrowRight", 0.5, 0);
  assertEquals(nudge.end(everyBlock), [{ id: "a", x: 1, y: 11 }]);
});

Deno.test("held nudge: a step that is not a finite number moves nothing", () => {
  for (const step of NUMERIC_EDGES) {
    const nudge = started();
    nudge.press("ArrowRight", 1, 0);
    nudge.press("ArrowRight", step, step);
    const { x, y } = nudge.offset;
    assert(Number.isFinite(x) && Number.isFinite(y), `${step} keeps the offset finite`);
    if (!Number.isFinite(step)) assertEquals(nudge.offset, { x: 1, y: 0 }, String(step));
    for (const move of nudge.end(everyBlock) ?? []) {
      assert(Number.isFinite(move.x) && Number.isFinite(move.y), `${step} lands finite`);
    }
  }
});

Deno.test("held nudge: prototype words and look-alikes as ids and keys are plain names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const nudge = new HeldNudge();
      nudge.start(new Map([[word, at(0, 0)]]));
      nudge.press(word, 1, 1);
      // A Cyrillic look-alike of the key is another key: it neither lands nor drops the hold.
      assertFalse(nudge.release(`а${word}`), word);
      assert(nudge.release(word), word);
      assertEquals(nudge.end(everyBlock), [{ id: word, x: 1, y: 1 }], word);
    }
  });
});

Deno.test("held nudge: 10,000 blocks held for 300 repeats stay well inside a frame", () => {
  const origins = new Map<string, Rect>();
  for (let index = 0; index < 10_000; index++) origins.set(`s${index}`, at(index * 120, 0));
  const nudge = new HeldNudge();
  nudge.start(origins);
  const began = performance.now();
  const repeats: number[] = [];
  let shown = 0;
  for (let repeat = 0; repeat < 300; repeat++) {
    const before = performance.now();
    shown = nudge.press("ArrowDown", 0, 1)?.size ?? 0;
    repeats.push(performance.now() - before);
  }
  // The work is counted, so it cannot fail under load: every repeat shows every block once.
  assertEquals(shown, 10_000);
  // The clock reading is the 95th percentile of the repeats against a limit that grows with the
  // machine's load (#3052); the hard 16 ms is held by the solo budget job, never by this test.
  const slow = percentile(repeats, 0.95);
  assertFasterThan(
    slow,
    scaledLimit(16),
    `${slow.toFixed(2)} ms at the 95th percentile of the repeats`,
  );
  assert(nudge.release("ArrowDown"));
  const moves = nudge.end(everyBlock) ?? [];
  assertEquals(moves.length, 10_000);
  assertEquals(moves[9_999], { id: "s9999", x: 9_999 * 120, y: 300 });
  assertFasterThan(performance.now() - began, scaledLimit(5_000), "the time limit");
});

Deno.test("held key names: the physical key, else the key's own name", () => {
  assertEquals(heldKeyName("ArrowRight", "ArrowRight"), "ArrowRight");
  assertEquals(heldKeyName("KeyA", "q"), "KeyA", "the place on the keyboard, whatever the layout");
  assertEquals(heldKeyName("", "ArrowLeft"), "ArrowLeft");
  assertEquals(heldKeyName("", ""), "");
});
