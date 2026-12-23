/**
 * Which changes an update carries is read from its header (#3960): an update is carried by others when
 * their spans of each writer's changes cover its own, however the others were cut, and a damaged
 * or hostile update is refused by name, never answered true.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { Board, CrdtError } from "@notorious/model";
import { carriedBy } from "../src/ownChunkHeld.ts";

/**
 * Text that does not compress, so an update's size follows the edits.
 */
function noise(length: number, seed: number): string {
  let state = seed;
  let out = "";
  for (let at = 0; at < length; at++) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    out += String.fromCharCode(97 + (state >>> 16) % 26);
  }
  return out;
}

/**
 * Adds one noisy note named `id` to `board` and commits it.
 */
function note(board: Board, id: string, seed: number): void {
  board.addBlock({ id, kind: "note", x: seed, y: 0, w: 200, h: 100, text: noise(200, seed) });
  board.commit();
}

Deno.test("carried by: an update is carried by a later one cut from the same version", () => {
  const board = Board.create();
  note(board, "first", 1);
  const saved = board.document.version();
  note(board, "second", 2);
  const earlier = board.document.exportSince(saved);
  note(board, "third", 3);
  const later = board.document.exportSince(saved);
  assert(carriedBy(earlier, [later]));
  // Not the other way round: the later one holds a change the earlier does not.
  assertEquals(carriedBy(later, [earlier]), false);
  assert(carriedBy(later, [later]));
});

Deno.test("carried by: an update cut into slices is carried by the slices together and by no single one", () => {
  const board = Board.create();
  const saved = board.document.version();
  for (let index = 0; index < 12; index++) note(board, `n${index}`, index + 1);
  const whole = board.document.exportSince(saved);
  const slices = board.document.exportSlices(saved, Math.floor(whole.byteLength / 3));
  assert(slices.length >= 3, "the edits were cut into several updates");
  const updates = slices.map((slice) => slice.update);
  assert(carriedBy(whole, updates));
  for (const update of updates) {
    assert(carriedBy(update, updates));
    assert(carriedBy(update, [whole]));
    assertEquals(carriedBy(whole, [update]), false);
  }
  // A slice left out leaves a hole that the rest do not cover.
  const hole = updates.filter((_, at) => at !== 1);
  assertEquals(carriedBy(whole, hole), false);
  assertEquals(carriedBy(updates[1] ?? whole, hole), false);
});

Deno.test("carried by: another writer's changes are not carried by this writer's", () => {
  const mine = Board.create();
  note(mine, "mine", 1);
  const theirs = Board.create();
  note(theirs, "theirs", 2);
  const mineBytes = mine.document.exportSince(null);
  const theirBytes = theirs.document.exportSince(null);
  assertEquals(carriedBy(theirBytes, [mineBytes]), false);
  assertEquals(carriedBy(mineBytes, [theirBytes]), false);
  assert(carriedBy(mineBytes, [theirBytes, mineBytes]));
});

Deno.test("carried by: nothing to carry is carried, and nothing carries a change", () => {
  const board = Board.create();
  note(board, "only", 1);
  const bytes = board.document.exportSince(null);
  assertEquals(carriedBy(bytes, []), false);
  const none = board.document.exportSince(board.document.version());
  assert(carriedBy(none, []));
});

Deno.test("carried by: damaged, cut short and empty bytes are refused by name", () => {
  const board = Board.create();
  note(board, "only", 1);
  const bytes = board.document.exportSince(null);
  const damaged = new Uint8Array(bytes.byteLength).fill(7);
  for (const hostile of [damaged, new Uint8Array(0), bytes.subarray(0, 6)]) {
    const first = assertThrows(() => carriedBy(hostile, [bytes]), CrdtError);
    assertEquals(first.code, "crdt.unreadable");
    assertThrows(() => carriedBy(bytes, [hostile]), CrdtError);
  }
});
