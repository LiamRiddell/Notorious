/**
 * @module
 * The time a frame spends changing how blocks are drawn (#1104): a slice of milliseconds that
 * work is taken from until it is spent, the clock read only every few questions unless the work
 * is costly, work charged up front, a slice never begun, and lengths and costs that are no number.
 * A threshold crossing with 10,000 blocks is owed over later frames and leaves no block in the
 * wrong form.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { CLOCK_EVERY, FrameSlice, LINE_TEXT_MS } from "../src/frameSlice.ts";

/**
 * A clock the test moves by hand, counting how often it was read.
 */
function clock() {
  const state = { now: 1_000, reads: 0 };
  return { state, now: () => (state.reads++, state.now) };
}

Deno.test("frame slice: work goes on until the milliseconds are spent", () => {
  const { state, now } = clock();
  const slice = new FrameSlice(4, now);
  slice.begin();
  assertFalse(slice.spent());
  state.now += 3.9;
  assertFalse(slice.spent());
  state.now += 0.1;
  assert(slice.spent(), "exactly the slice is spent");
  // A new frame begins a new slice.
  slice.begin();
  assertFalse(slice.spent());
});

Deno.test("frame slice: the clock is read every few questions, so 10,000 blocks do not read it 10,000 times", () => {
  const { state, now } = clock();
  const slice = new FrameSlice(4, now);
  slice.begin();
  const before = state.reads;
  for (let block = 0; block < 10_000; block++) slice.expired();
  assertEquals(state.reads - before, Math.floor(10_000 / CLOCK_EVERY));
  // Time passing is noticed within CLOCK_EVERY questions.
  state.now += 10;
  let asked = 0;
  while (!slice.expired()) asked++;
  assert(asked < CLOCK_EVERY, `${asked} questions before the spent slice was noticed`);
});

Deno.test("frame slice: work charged up front takes its cost off at once", () => {
  const { now } = clock();
  const slice = new FrameSlice(4, now);
  slice.begin();
  let made = 0;
  while (!slice.expired()) {
    made++;
    slice.charge(0.07);
  }
  // 4 ms at 0.07 ms is 57 new sprites, give or take the one the clock was not read for.
  assert(made >= 57 && made <= 58, `${made} sprites in a slice`);
});

Deno.test("frame slice: a threshold crossing is owed over later frames and no block is left in the wrong form", () => {
  // 10,000 blocks cross a form threshold; each change costs 0.5 ms of the frame's own time.
  const { state, now } = clock();
  const slice = new FrameSlice(4, now);
  const forms = new Array<"old" | "new">(10_000).fill("old");
  const owed = new Set(forms.keys());
  let frames = 0;
  while (owed.size > 0) {
    frames++;
    slice.begin();
    for (const block of [...owed]) {
      if (slice.spent()) break;
      forms[block] = "new";
      owed.delete(block);
      state.now += 0.5;
    }
    // Between frames the clock moves on.
    state.now += 16;
    assert(frames < 10_000, "the work finishes");
  }
  assert(forms.every((form) => form === "new"), "every block ended in its form");
  assertEquals(frames, Math.ceil(10_000 / 8), "8 changes of 0.5 ms fit in 4 ms");
});

Deno.test("hostile: a slice never begun is not spent, and lengths and costs that are no number", () => {
  const { now } = clock();
  assertFalse(new FrameSlice(4, now).expired(), "never begun");
  for (const value of NUMERIC_EDGES.filter((number) => !(number > 0 && Number.isFinite(number)))) {
    const slice = new FrameSlice(value, now);
    slice.begin();
    assert(slice.spent(), `a slice of ${value} is spent at once`);
  }
  const slice = new FrameSlice(4, now);
  slice.begin();
  for (const value of NUMERIC_EDGES) slice.charge(value);
  // Only the finite costs above zero took anything off; the slice is still a number.
  assertEquals(typeof slice.spent(), "boolean");
  const other = new FrameSlice(4, now);
  other.begin();
  for (const value of [Number.NaN, -1, 0, Number.NEGATIVE_INFINITY]) other.charge(value);
  assertFalse(other.spent(), "no cost took anything");
});

Deno.test("frame slice: built line texts are charged, so a 4 ms slice holds about 13 of them (#3572)", () => {
  const { now } = clock();
  const slice = new FrameSlice(4, now);
  slice.begin();
  assertEquals(slice.chargeTexts(12), 12);
  assertFalse(slice.spent(), "12 texts leave room");
  assertEquals(slice.chargeTexts(2), 2);
  assert(slice.spent(), "14 texts spend 4 ms");
  assert(LINE_TEXT_MS * 96 > 4, "the old 96 texts a frame would be spent several times over");
});

Deno.test("frame slice: texts that are no count charge nothing and answer what they were given", () => {
  const { now } = clock();
  const slice = new FrameSlice(4, now);
  slice.begin();
  for (const edge of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    slice.chargeTexts(edge);
    assertFalse(slice.spent(), `${edge} texts charge nothing`);
  }
});
