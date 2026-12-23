/**
 * @module
 * When a board of pictures has nothing more to read (picturesWait.ts, #4008): done once every picture
 * is ready, once the count has stood still for ninety frames, or once no block has carried a picture
 * for ten, so a held kind that draws none is not waited for as if it would. Hostile: states that are
 * not picture states, empty boards and a count that never moves.
 */
import { assertEquals } from "@std/assert";
import { BARE_FRAMES, PicturesWait, readPictures, STILL_FRAMES } from "../harness/picturesWait.ts";

/**
 * A board of `blocks` blocks none of which carries a picture, as the held diagrams are.
 */
const BARE = readPictures(Array.from({ length: 10_000 }, () => undefined));

/**
 * Feeds `frames` frames of `reading` to a fresh wait; the number of the frame it said done on, or
 * null when it never did.
 */
function doneAt(reading: ReturnType<typeof readPictures>, frames: number): number | null {
  const wait = new PicturesWait();
  for (let frame = 1; frame <= frames; frame++) if (wait.done(reading)) return frame;
  return null;
}

Deno.test("readPictures: blocks, ready pictures and blocks that carry one, of any state", () => {
  assertEquals(readPictures([]), { blocks: 0, ready: 0, carrying: 0 });
  assertEquals(readPictures([undefined, "ready", "loading", "failed", "missing", "ready"]), {
    blocks: 6,
    ready: 2,
    carrying: 5,
  });
  // A state that is no picture state is carried but never ready; prototype names are only names.
  assertEquals(readPictures(["__proto__", "constructor", "READY", ""]).ready, 0);
});

Deno.test("a board with no picture on any block is done in ten frames, not ninety (#4008)", () => {
  assertEquals(doneAt(BARE, 500), BARE_FRAMES);
  // Before the fix the only way out was the count standing still: ninety frames.
  assertEquals(STILL_FRAMES, 90);
});

Deno.test("a board whose pictures are all ready is done at once", () => {
  assertEquals(doneAt(readPictures(["ready", "ready"]), 5), 1);
});

Deno.test("a board still loading its pictures waits, and a count that stands still ends at ninety frames", () => {
  const loading = readPictures(["ready", "loading", "loading"]);
  // The first frame differs from the count before any frame, so the stillness counts from the second.
  assertEquals(doneAt(loading, 500), STILL_FRAMES + 1);
  assertEquals(doneAt(loading, STILL_FRAMES), null);
});

Deno.test("a picture read between frames starts the stillness again, and a late picture ends the bareness", () => {
  const wait = new PicturesWait();
  for (let frame = 0; frame < BARE_FRAMES - 1; frame++) assertEquals(wait.done(BARE), false);
  // A block gets a picture on the tenth frame: the board is not bare.
  const loading = readPictures(["loading", undefined]);
  assertEquals(wait.done(loading), false);
  for (let frame = 0; frame < 20; frame++) assertEquals(wait.done(loading), false);
  // Reading goes on: each new ready picture restarts the count of still frames.
  const reads = (ready: number) =>
    readPictures([...Array.from({ length: ready }, () => "ready"), "loading"]);
  for (let ready = 1; ready <= 5; ready++) {
    for (let frame = 0; frame < STILL_FRAMES - 1; frame++) {
      assertEquals(wait.done(reads(ready)), false);
    }
  }
  // The last picture is read.
  assertEquals(wait.done(readPictures(["ready", "ready"])), true);
});

Deno.test("an empty board has every one of its pictures ready: done at once", () => {
  assertEquals(doneAt(readPictures([]), 100), 1);
});
