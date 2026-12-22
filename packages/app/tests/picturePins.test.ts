/**
 * @module
 * The comment pins a picture of the board paints (#208), kept by the board whether the comments
 * plugin is on or off: each open thread's at its anchor with its writer's initials, in the board's
 * order of threads; a resolved thread and one whose block is gone with no place left paint none;
 * a patch adds, changes and removes threads. Hostile: ids named like prototype properties, a
 * removal of a thread never held, initials of names with no letter, and look-alike names.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { CommentThread, PinLookup } from "@notorious/protocol";
import { initialsOf, PictureThreads } from "../src/picturePins.ts";

const ANA = { kind: "person", name: "Ana Reyes" } as const;

/**
 * A thread `id` by Ana, first written at `at`, pinned at a board point or to block `b1`.
 */
function thread(id: string, at: number, anchor: CommentThread["anchor"]): CommentThread {
  return {
    id,
    anchor,
    createdBy: ANA,
    messages: [{ id: "m1", author: ANA, text: id, createdAt: at, mentions: [] }],
  };
}

const LOOKUP: PinLookup = {
  block: (id) => id === "b1" ? { x: 100, y: 100, w: 200, h: 100 } : undefined,
  connectorPoint: () => undefined,
};

Deno.test("comment model: initials are letters by code point, never empty", () => {
  assertEquals(initialsOf("Ana Reyes"), "AR");
  assertEquals(initialsOf("ana"), "A");
  assertEquals(initialsOf("  Research   agent  extra "), "RA");
  assertEquals(initialsOf("\u{1f600} smile"), "\u{1f600}S");
  assertEquals(initialsOf(""), "?");
  assertEquals(initialsOf("   "), "?");
  for (const edge of TEXT_EDGES) assertEquals(initialsOf(edge).length > 0, true);
  // A look-alike letter is its own: the Cyrillic "А" stays as written.
  assertEquals(initialsOf("Аna"), "А");
});

Deno.test("picture pins: each open thread at its anchor, in the board's order", () => {
  const kept = new PictureThreads();
  kept.load([
    thread("late", 20, { type: "board", x: 5, y: 6 }),
    thread("early", 10, { type: "block", block: "b1", x: 0.5, y: 0.5 }),
  ]);
  assertEquals(kept.pins(LOOKUP), [
    { x: 200, y: 150, text: "AR" },
    { x: 5, y: 6, text: "AR" },
  ]);
});

Deno.test("picture pins: resolved threads and pins with nowhere to go paint none", () => {
  const kept = new PictureThreads();
  kept.load([
    { ...thread("done", 1, { type: "board", x: 1, y: 1 }), resolved: { by: ANA, at: 2 } },
    thread("gone", 2, { type: "block", block: "missing", x: 0, y: 0 }),
  ]);
  assertEquals(kept.pins(LOOKUP), []);
  assertEquals(new PictureThreads().pins(LOOKUP), []);
});

Deno.test("picture pins: a patch adds, changes and removes threads", () => {
  const kept = new PictureThreads();
  kept.load([thread("a", 1, { type: "board", x: 1, y: 1 })]);
  kept.patch([thread("b", 2, { type: "board", x: 2, y: 2 })], undefined);
  kept.patch([thread("a", 1, { type: "board", x: 9, y: 9 })], undefined);
  assertEquals(kept.pins(LOOKUP).map((pin) => pin.x), [9, 2]);
  kept.patch(undefined, ["a", "never-held"]);
  assertEquals(kept.pins(LOOKUP).map((pin) => pin.x), [2]);
  kept.patch(undefined, undefined);
  assertEquals(kept.pins(LOOKUP).length, 1);
});

Deno.test("picture pins: hostile: ids named like prototype properties are only ids", () => {
  const kept = new PictureThreads();
  kept.load(PROTOTYPE_WORDS.map((word, at) => thread(word, at, { type: "board", x: at, y: 0 })));
  assertEquals(kept.pins(LOOKUP).length, PROTOTYPE_WORDS.length);
  kept.patch(undefined, [...PROTOTYPE_WORDS]);
  assertEquals(kept.pins(LOOKUP), []);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});
