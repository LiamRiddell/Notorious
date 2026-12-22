/**
 * @module
 * Who last changed each block (#196): the latest writer other than the one undoing, after a
 * given change, found among the two kept per block; the oldest block forgotten past the cap;
 * prototype names as plain ids.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { BlockWriters, connectorKey, MAX_WRITTEN_BLOCKS } from "../src/blockWriters.ts";

const ANA = { session: "s-ana", name: "Ana" };
const CY = { session: "s-cy", name: "Cy" };
const BO = { session: "s-bo", name: "Bo" };

Deno.test("block writers: the latest other writer since a change is named", () => {
  const writers = new BlockWriters();
  writers.wrote(["x"], { ...ANA, seq: 1 });
  writers.wrote(["x"], { ...CY, seq: 2 });
  assertEquals(writers.since("x", 1, ANA.session)?.name, "Cy");
  assertEquals(writers.since("x", 2, ANA.session), undefined, "nothing after change 2");
  assertEquals(writers.since("x", 0, CY.session)?.name, "Ana");
});

Deno.test("block writers: the undoer's own later change does not hide the other writer", () => {
  const writers = new BlockWriters();
  writers.wrote(["x"], { ...CY, seq: 2 });
  writers.wrote(["x"], { ...ANA, seq: 3 });
  writers.wrote(["x"], { ...ANA, seq: 4 });
  assertEquals(writers.since("x", 1, ANA.session)?.name, "Cy");
});

Deno.test("block writers: of three writers the latest other one is kept", () => {
  const writers = new BlockWriters();
  writers.wrote(["x"], { ...CY, seq: 1 });
  writers.wrote(["x"], { ...BO, seq: 2 });
  writers.wrote(["x"], { ...ANA, seq: 3 });
  assertEquals(writers.since("x", 0, ANA.session)?.name, "Bo");
  assertEquals(writers.since("x", 0, BO.session)?.name, "Ana");
});

Deno.test("block writers: a block nobody wrote names nobody", () => {
  const writers = new BlockWriters();
  assertEquals(writers.since("x", 0, ANA.session), undefined);
  writers.wrote([], { ...ANA, seq: 1 });
  assertEquals(writers.size, 0);
});

Deno.test("block writers: past the cap the block written longest ago is forgotten", () => {
  const writers = new BlockWriters();
  const ids = Array.from({ length: MAX_WRITTEN_BLOCKS + 1 }, (_, at) => `b${at}`);
  writers.wrote(["b0"], { ...CY, seq: 1 });
  writers.wrote(ids.slice(1), { ...CY, seq: 2 });
  assertEquals(writers.size, MAX_WRITTEN_BLOCKS);
  assertEquals(writers.since("b0", 0, ANA.session), undefined);
  assertEquals(writers.since(`b${MAX_WRITTEN_BLOCKS}`, 0, ANA.session)?.name, "Cy");
});

Deno.test("block writers: writing a block again keeps it from being forgotten first", () => {
  const writers = new BlockWriters();
  writers.wrote(["old", "new"], { ...CY, seq: 1 });
  writers.wrote(["old"], { ...CY, seq: 2 });
  const filler = Array.from({ length: MAX_WRITTEN_BLOCKS - 1 }, (_, at) => `f${at}`);
  writers.wrote(filler, { ...CY, seq: 3 });
  assertEquals(writers.since("new", 0, ANA.session), undefined, "new was written longest ago");
  assertEquals(writers.since("old", 0, ANA.session)?.name, "Cy");
});

Deno.test("block writers: hostile: prototype names are ids like any other", async () => {
  await expectPrototypeUntouched(() => {
    const writers = new BlockWriters();
    for (const word of PROTOTYPE_WORDS) writers.wrote([word], { ...CY, seq: 1 });
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(writers.since(word, 0, ANA.session)?.name, "Cy", word);
    }
    assertEquals(writers.since("propertyIsEnumerable", 0, ANA.session), undefined);
  });
});

Deno.test("block writers: a block changed after a plan, except by the plan's own runs (ADR-0172)", () => {
  const writers = new BlockWriters();
  writers.wrote(["x"], { ...ANA, seq: 3 });
  writers.wrote(["y"], { ...ANA, seq: 5 });
  // Ana's change 5 is after a plan made at change 4; change 3 is not.
  assertEquals(writers.changedAfter("x", 4, new Set()), false);
  assertEquals(writers.changedAfter("y", 4, new Set()), true);
  // The plan's own earlier run is not in the way of its next.
  assertEquals(writers.changedAfter("y", 4, new Set([5])), false);
  // A block nobody changed since the board started is unchanged at any plan.
  assertEquals(writers.changedAfter("never", 0, new Set()), false);
  // Another writer behind the plan's own run is still seen.
  writers.wrote(["x"], { ...CY, seq: 6 });
  writers.wrote(["x"], { ...ANA, seq: 7 });
  assertEquals(writers.changedAfter("x", 4, new Set([7])), true);
  assertEquals(writers.changedAfter("x", 6, new Set([7])), false);
});

Deno.test("block writers: a forgotten block counts as changed after any plan made before it went", () => {
  const writers = new BlockWriters();
  writers.wrote(["old"], { ...ANA, seq: 10 });
  for (let index = 0; index < MAX_WRITTEN_BLOCKS; index++) {
    writers.wrote([`b${index}`], { ...CY, seq: 11 + index });
  }
  assertEquals(writers.size, MAX_WRITTEN_BLOCKS);
  // "old" was forgotten, last changed at 10: a plan from 9 cannot know; one from 10 can.
  assertEquals(writers.changedAfter("old", 9, new Set()), true);
  assertEquals(writers.changedAfter("old", 10, new Set()), false);
  assertEquals(writers.changedAfter("never", 9, new Set()), true);
});

Deno.test("block writers: hostile: plans at prototype names and odd numbers answer plainly", async () => {
  await expectPrototypeUntouched(() => {
    const writers = new BlockWriters();
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(writers.changedAfter(word, 0, new Set()), false);
      writers.wrote([word], { ...ANA, seq: 2 });
      assertEquals(writers.changedAfter(word, 1, new Set()), true);
    }
    // A plan from past every change sees nothing after it; NaN is after nothing.
    assertEquals(writers.changedAfter("constructor", Number.MAX_SAFE_INTEGER, new Set()), false);
    assertEquals(writers.changedAfter("constructor", Number.NaN, new Set()), false);
  });
});

Deno.test("block writers: a connector's writers are kept apart from a block with its id (#839)", () => {
  const writers = new BlockWriters();
  writers.wrote(["x"], { ...ANA, seq: 1 });
  writers.wrote([connectorKey("x")], { ...CY, seq: 2 });
  assertEquals(writers.since("x", 0, BO.session)?.name, "Ana");
  assertEquals(writers.since(connectorKey("x"), 0, BO.session)?.name, "Cy");
  assertEquals(writers.since(connectorKey("y"), 0, BO.session), undefined);
});

Deno.test("block writers: a connector's key is never an item id", () => {
  assertEquals(connectorKey("c"), "connector c");
  assertEquals(connectorKey(""), "connector ");
  for (const id of ["c", "connector", "x".repeat(64), ...PROTOTYPE_WORDS]) {
    assertEquals(/^[A-Za-z0-9_-]{1,64}$/.test(connectorKey(id)), false, id);
  }
});
