/**
 * @module
 * The list of held stories (heldStories.ts, ADR-0560): it reads or is refused, a held story is left
 * out of a run, a stale entry is named, and every plugin the list names is still held back in the
 * code, so a kind that returns to the alpha makes this test fail until its stories are compared
 * again. Hostile: prototype names, a prefix in place of an id, a story named twice, an oversized list.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { inChunk } from "../scripts/pictureChunks.ts";
import { runOptions } from "../scripts/screenshotFiles.ts";
import { PLUGINS } from "@notorious/plugins";
import {
  heldLine,
  leaveOutHeld,
  MAX_HELD_STORIES,
  readHeldStories,
  staleHeld,
  unheldIds,
} from "../scripts/heldStories.ts";

const ENTRY = {
  story: "blocks-table--rows",
  plugin: "tables",
  reason: "The tables plugin is held back until its own release.",
};

Deno.test("held stories: entries are read, and a prefix, a duplicate or a bad shape is refused", () => {
  assertEquals(readHeldStories(JSON.stringify([ENTRY])).length, 1);
  for (
    const bad of [
      { ...ENTRY, story: "blocks-table--" },
      { ...ENTRY, story: "blocks-table" },
      { ...ENTRY, story: "Blocks-Table--Rows" },
      { ...ENTRY, story: "__proto__" },
      { ...ENTRY, reason: "short" },
      { ...ENTRY, plugin: "" },
      { story: ENTRY.story, plugin: ENTRY.plugin },
    ]
  ) assertThrows(() => readHeldStories(JSON.stringify([bad])));
  assertThrows(() => readHeldStories(JSON.stringify([ENTRY, ENTRY])), Error, "twice");
  assertThrows(() => readHeldStories("not json"), Error, "not readable");
  assertThrows(() => readHeldStories(JSON.stringify([{ ...ENTRY, extra: true }])));
  assertThrows(() => readHeldStories("{}"));
  const many = Array.from({ length: MAX_HELD_STORIES + 1 }, (_, number) => ({
    ...ENTRY,
    story: `blocks-table--row-${number}`,
  }));
  assertThrows(() => readHeldStories(JSON.stringify(many)));
});

Deno.test("held stories: a held story is left out, a stale entry is named, and the line says what was left", () => {
  const held = readHeldStories(JSON.stringify([ENTRY]));
  assertEquals(unheldIds(["a--b", "blocks-table--rows", "c--d"], held, false), ["a--b", "c--d"]);
  assertEquals(unheldIds([], held, false), []);
  assertEquals(staleHeld(held, ["a--b"]).map((entry) => entry.story), ["blocks-table--rows"]);
  assertEquals(staleHeld(held, ["blocks-table--rows"]), []);
  assertEquals(
    heldLine(2, held),
    "2 held stories left out (tables); run with --held to compare them too",
  );
  assertEquals(heldLine(0, held), undefined);
  // --held brings every story back, in their order.
  assertEquals(unheldIds(["a--b", "blocks-table--rows"], held, true), [
    "a--b",
    "blocks-table--rows",
  ]);
});

Deno.test("held stories: a story keeps its chunk with and without the held ones left out", () => {
  const ids = Array.from({ length: 300 }, (_, number) => `blocks-table--row-${number}`);
  const held = readHeldStories(
    JSON.stringify(
      ids.filter((_, number) => number % 3 === 0).map((story) => ({
        ...ENTRY,
        story,
      })),
    ),
  );
  for (const count of [2, 7, 60]) {
    for (let index = 1; index <= count; index++) {
      const chunk = { index, count };
      // Leaving out first or choosing the chunk first gives the same stories.
      assertEquals(
        inChunk(unheldIds(ids, held, false), chunk),
        unheldIds(inChunk(ids, chunk), held, false),
      );
    }
  }
});

Deno.test("held stories: the command line takes --held, and it combines with the other options", () => {
  const plain = runOptions(["--held"]);
  assert(typeof plain === "object" && plain.includeHeld);
  const combined = runOptions(["--held", "--chunk=2/8", "--time-limit=60", "blocks-table"]);
  assert(typeof combined === "object" && combined.includeHeld && combined.chunk?.count === 8);
  const update = runOptions(["--held", "--update", "blocks-table--rows"]);
  assert(typeof update === "object" && update.includeHeld && update.update);
  assertEquals(typeof runOptions(["--help"]), "string");
});

Deno.test("held stories: a stale entry and a selection held in full stop the run, and the skip count is exact", () => {
  const content = JSON.stringify([ENTRY, { ...ENTRY, story: "blocks-table--tall" }]);
  const all = ["blocks-table--rows", "blocks-table--tall", "a--one", "b--two"];
  assertThrows(
    () => leaveOutHeld(all.slice(1), all.slice(1), false, content),
    Error,
    "the build lacks",
  );
  assertThrows(
    () => leaveOutHeld(all, ["blocks-table--rows", "blocks-table--tall"], false, content),
    Error,
    "held back",
  );
  const run = leaveOutHeld(all, all, false, content);
  assertEquals(run.selected, ["a--one", "b--two"]);
  assertEquals(run.skipped, 2);
  assertEquals(leaveOutHeld(all, all, true, content).skipped, 0);
  assertEquals(leaveOutHeld(all, ["a--one"], false, content).skipped, 0);
  assertThrows(() => leaveOutHeld(all, all, false, "not json"), Error, "not readable");
});

Deno.test("held stories: every plugin the list names exists and is held back in the code", async () => {
  const held = readHeldStories(
    await Deno.readTextFile(new URL("../heldStories.json", import.meta.url)),
  );
  assert(held.length > 0);
  for (const entry of held) {
    const plugin = PLUGINS.find((each) => each.id === entry.plugin);
    assert(plugin !== undefined, `${entry.story} names ${entry.plugin}, which is not a plugin`);
    // A plugin that is on by default is visible in the alpha: its stories must be compared again.
    assert(
      !plugin.defaultOn,
      `${entry.plugin} is on by default now: remove its stories from storybook/heldStories.json`,
    );
  }
});
