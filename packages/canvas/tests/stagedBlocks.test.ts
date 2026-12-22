import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { STAGE_SLICE, StagedBlocks } from "../src/stagedBlocks.ts";

const waiting = (ids: readonly string[]): { readonly id: string }[] => ids.map((id) => ({ id }));

Deno.test("staged blocks: slices come in order and the listener hears the count", () => {
  const heard: [number, number][] = [];
  const staged = new StagedBlocks<{ readonly id: string }>();
  staged.start(
    waiting(["a", "b", "c", "d", "e"]),
    8,
    (loaded, total) => heard.push([loaded, total]),
  );
  assertEquals(heard, [[3, 8]]);
  assertEquals(staged.take(2).map((each) => each.id), ["a", "b"]);
  staged.report();
  assertEquals(staged.take(10).map((each) => each.id), ["c", "d", "e"]);
  staged.report();
  assertEquals(heard, [[3, 8], [5, 8], [8, 8]]);
  // After the last slice the listener is let go.
  staged.report();
  assertEquals(heard.length, 3);
  assertEquals(staged.take(), []);
});

Deno.test("staged blocks: a patched or removed block no longer waits, so it cannot arrive stale", () => {
  const staged = new StagedBlocks<{ readonly id: string }>();
  staged.start(waiting(["a", "b", "c"]), 3, null);
  staged.settle("b");
  staged.settle("missing");
  assertEquals(staged.has("b"), false);
  assertEquals(staged.take().map((each) => each.id), ["a", "c"]);
});

Deno.test("staged blocks: a new board drops the old queue and its listener", () => {
  const heard: number[] = [];
  const staged = new StagedBlocks<{ readonly id: string }>();
  staged.start(waiting(["a"]), 1, (loaded) => heard.push(loaded));
  staged.clear();
  staged.report();
  assertEquals(staged.size, 0);
  assertEquals(heard, [0]);
});

Deno.test("staged blocks: a slice is bounded, and prototype-named ids are plain ids", () => {
  const staged = new StagedBlocks<{ readonly id: string }>();
  const ids = [
    ...PROTOTYPE_WORDS,
    ...Array.from({ length: STAGE_SLICE * 2 }, (_, at) => `b${at}`),
  ];
  staged.start(waiting(ids), ids.length, null);
  assertEquals(staged.take().length, STAGE_SLICE);
  assertEquals(staged.size, ids.length - STAGE_SLICE);
});

Deno.test("staged blocks: a total smaller than what waits is raised to it", () => {
  const heard: [number, number][] = [];
  new StagedBlocks<{ readonly id: string }>().start(
    waiting(["a", "b"]),
    0,
    (loaded, total) => heard.push([loaded, total]),
  );
  assertEquals(heard, [[0, 2]]);
});
