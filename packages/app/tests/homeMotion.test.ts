/**
 * @module
 * The motion of Home's boards when the list changes (`homeMotion.ts`, design 4.2.1, #1722): what
 * arrived and what left, a removed board held in its old place, and the boards that moved gliding
 * from where they were, at most 50. Hostile: prototype names as keys, an empty list, places past
 * the end, and boxes that are not finite never throw or move a board.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  changesBetween,
  emptyExitStep,
  GLIDE_LIMIT,
  glideDeltas,
  holdExpired,
  holdOf,
  holdStep,
  holdTimersDue,
  withHeld,
} from "../src/homeMotion.ts";

const key = (entry: { readonly id: string }) => entry.id;
const board = (id: string) => ({ id });

Deno.test("home motion: what arrived and what left, with the place it had", () => {
  const before = ["a", "b", "c", "d"].map(board);
  const now = ["a", "c", "e", "d"].map(board);
  const { arrived, removed } = changesBetween(before, now, key);
  assertEquals(arrived, ["e"]);
  assertEquals(removed, [{ entry: board("b"), place: 1 }]);
  // The same list says nothing, and a first list against none says only what is new.
  assertEquals(changesBetween(now, now, key), { arrived: [], removed: [] });
  assertEquals(changesBetween([], now, key).arrived, ["a", "c", "e", "d"]);
  assertEquals(changesBetween(now, [], key).removed.length, 4);
});

Deno.test("home motion: a removed board is put back where it was, the others not shifting yet", () => {
  const now = ["a", "c", "d"].map(board);
  const held = new Map([["b", { entry: board("b"), place: 1 }]]);
  assertEquals(withHeld(now, held, key).map(key), ["a", "b", "c", "d"]);
  // Two held boards go back oldest place first; one the list has again is not held twice.
  const two = new Map([
    ["z", { entry: board("z"), place: 3 }],
    ["b", { entry: board("b"), place: 1 }],
    ["c", { entry: board("c"), place: 1 }],
  ]);
  assertEquals(withHeld(now, two, key).map(key), ["a", "b", "c", "z", "d"]);
  // A place past the end or before the start is the end or the start.
  assertEquals(
    withHeld(now, new Map([["q", { entry: board("q"), place: 99 }]]), key).map(key),
    ["a", "c", "d", "q"],
  );
  assertEquals(
    withHeld(now, new Map([["q", { entry: board("q"), place: -5 }]]), key).map(key),
    ["q", "a", "c", "d"],
  );
  assertEquals(withHeld([], new Map(), key), []);
});

Deno.test("home motion: the boards that moved are drawn from their old place, at most fifty", () => {
  const was = new Map([
    ["a", { left: 0, top: 0 }],
    ["b", { left: 100, top: 0 }],
    ["c", { left: 200, top: 0 }],
  ]);
  const now = new Map([
    ["a", { left: 0, top: 0 }],
    ["b", { left: 0, top: 120 }],
    ["c", { left: 199.5, top: 0.4 }],
    ["new", { left: 5, top: 5 }],
  ]);
  // A moves nothing, B moved by (100, -120), C by less than a pixel, and a new board has no old place.
  assertEquals(glideDeltas(was, now, GLIDE_LIMIT), [{ key: "b", dx: 100, dy: -120 }]);
  const many = new Map(Array.from({ length: 200 }, (_, at) => [`k${at}`, { left: at, top: 0 }]));
  const shifted = new Map(
    Array.from({ length: 200 }, (_, at) => [`k${at}`, { left: at + 10, top: 0 }]),
  );
  assertEquals(glideDeltas(many, shifted, GLIDE_LIMIT).length, GLIDE_LIMIT);
  assertEquals(glideDeltas(many, shifted, 0), []);
  assertEquals(glideDeltas(many, shifted, -3), []);
});

Deno.test("home motion: hostile keys and boxes never throw or move a board", () => {
  for (const word of PROTOTYPE_WORDS) {
    const before = [board(word), board("a")];
    const now = [board("a")];
    assertEquals(changesBetween(before, now, key).removed.map((hold) => key(hold.entry)), [word]);
    assertEquals(changesBetween(now, before, key).arrived, [word]);
    assertEquals(withHeld(now, new Map([[word, { entry: board(word), place: 0 }]]), key).length, 2);
  }
  const was = new Map([["a", { left: Number.NaN, top: 0 }], ["b", { left: 0, top: 0 }]]);
  const now = new Map([["a", { left: 5, top: 0 }], ["b", {
    left: Number.POSITIVE_INFINITY,
    top: 0,
  }]]);
  assertEquals(glideDeltas(was, now, GLIDE_LIMIT), []);
});

const ids = (count: number, from = 0) =>
  Array.from({ length: count }, (_value, at) => board(`b${from + at}`));

Deno.test("hold: a change of 990 boards is one batch, held and marked together, dropped in one step", () => {
  const all = ids(1_000);
  const first = holdStep(holdOf(all), all, key, false);
  assertEquals(first, holdOf(all), "the list drawn again changes nothing");
  // Starred only: 990 boards leave at once.
  const starred = all.slice(0, 10);
  const off = holdStep(holdOf(all), starred, key, false);
  assertEquals(off.batch, 1);
  assertEquals(off.gone.size, 990);
  assertEquals(off.added.size, 0);
  // Turned off again: the 990 come back, as one batch that marks them all added.
  const on = holdStep(off, all, key, false);
  assertEquals(on.batch, 2);
  assertEquals(on.added.size, 990);
  // One call ends a batch's held boards, one its added ones, whatever their number.
  const left = holdExpired(off, 1, "gone");
  assertEquals(left.gone.size, 0);
  assertEquals(holdExpired(on, 2, "added").added.size, 0);
});

Deno.test("hold: a key that returns and leaves again keeps its newest batch, so its first timer does not drop it", () => {
  const all = ids(4);
  const gone = holdStep(holdOf(all), all.slice(1), key, false);
  const back = holdStep(gone, all, key, false);
  const again = holdStep(back, all.slice(1), key, false);
  assertEquals(again.gone.get("b0")?.batch, 3);
  // The first batch's time is up: b0 is held by batch 3 now and stays.
  assertEquals(holdExpired(again, 1, "gone").gone.has("b0"), true);
  assertEquals(holdExpired(again, 3, "gone").gone.has("b0"), false);
});

Deno.test("hold: nothing changes keep the state itself, and reduced motion holds nothing", () => {
  const all = ids(3);
  const state = holdOf(all);
  assertEquals(holdStep(state, [...all], key, false), state);
  assertEquals(holdExpired(state, 1, "gone"), state);
  assertEquals(holdExpired(state, 1, "added"), state);
  const reduced = holdStep(state, all.slice(1), key, true);
  assertEquals(reduced.gone.size, 0);
  assertEquals(reduced.before.length, 2);
  // A board that arrives under reduced motion is still marked, to fade in.
  assertEquals(holdStep(reduced, all, key, true).added.size, 1);
});

Deno.test("hold: prototype names as keys are held and dropped as any other", () => {
  const odd = PROTOTYPE_WORDS.map(board);
  const off = holdStep(holdOf(odd), [], key, false);
  assertEquals(off.gone.size, new Set(PROTOTYPE_WORDS).size);
  assertEquals(holdExpired(off, 1, "gone").gone.size, 0);
});

Deno.test("hold: after a sort the held place is the one on screen, not the one before the sort", () => {
  const [first, second, third] = ids(3);
  const present = (...list: (typeof first)[]) =>
    list.flatMap((one) => one === undefined ? [] : [one]);
  const sorted = present(third, first, second);
  const start = holdOf(present(first, second, third));
  const resorted = holdStep(start, sorted, key, false);
  assertEquals(resorted.batch, 0, "a sort is no batch of changes");
  assertEquals(resorted.before, sorted, "the list seen last is the sorted one");
  const removed = holdStep(resorted, sorted.filter((one) => one !== first), key, false);
  assertEquals(removed.gone.get("b0")?.place, 1, "the first board sat at index 1 on screen");
  // The same order in another array is the same state.
  assertEquals(holdStep(resorted, [...sorted], key, false), resorted);
});

Deno.test("hold: every batch that needs a timer is listed once, so none is left held for good", () => {
  const all = ids(4);
  const one = holdStep(holdOf(all), all.slice(1), key, false);
  // A second batch reaches the same draw before the first got its timer.
  const two = holdStep(one, all.slice(2), key, false);
  const due = holdTimersDue(two, new Set());
  assertEquals(due.map((entry) => `${entry.which}:${entry.batch}`).sort(), ["gone:1", "gone:2"]);
  assertEquals(holdTimersDue(two, new Set(["gone:1"])).length, 1);
  assertEquals(holdTimersDue(two, new Set(["gone:1", "gone:2"])), []);
  const back = holdStep(two, all, key, false);
  assertEquals(holdTimersDue(back, new Set(["gone:1", "gone:2"])).map((entry) => entry.which), [
    "added",
  ]);
  assertEquals(holdTimersDue(holdOf(all), new Set()), []);
});

Deno.test("home motion: the same boards in another array are the state itself, built without a set", () => {
  const first = ["a", "b", "c"].map(board);
  const state = holdOf(first);
  const again = holdStep(state, ["a", "b", "c"].map(board), key, false);
  assertEquals(again, state);
  assertEquals(again === state, true);
  // A removal is still seen, and a length that differs is not mistaken for the same.
  assertEquals(holdStep(state, ["a", "c"].map(board), key, false).gone.size, 1);
  assertEquals(holdStep(state, ["a", "b", "c", "d"].map(board), key, false).added.size, 1);
});

Deno.test("home motion: with nothing held the list itself is shown", () => {
  const entries = ["a", "b"].map(board);
  assertEquals(withHeld(entries, new Map(), key) === entries, true);
});

Deno.test("home motion: the last board leaving keeps the list drawn for a beat, once", () => {
  const some = emptyExitStep({ key: "p:grid", count: 0, lingering: false }, "p:grid", 2, false);
  assertEquals(some.lingering, false);
  const gone = emptyExitStep(some, "p:grid", 0, false);
  assertEquals(gone, { key: "p:grid", count: 0, lingering: true });
  // The same draw again is the same state; a board coming back ends the wait.
  assertEquals(emptyExitStep(gone, "p:grid", 0, false) === gone, true);
  assertEquals(emptyExitStep(gone, "p:grid", 1, false).lingering, false);
});

Deno.test("home motion: another list, reduced motion or an already empty list never linger", () => {
  const some = { key: "p:grid", count: 3, lingering: false };
  assertEquals(emptyExitStep(some, "q:grid", 0, false).lingering, false);
  assertEquals(emptyExitStep(some, "p:list", 0, false).lingering, false);
  assertEquals(emptyExitStep(some, "p:grid", 0, true).lingering, false);
  const none = { key: "p:grid", count: 0, lingering: false };
  assertEquals(emptyExitStep(none, "p:grid", 0, false), none);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(emptyExitStep(some, word, 0, false).lingering, false, word);
  }
});
