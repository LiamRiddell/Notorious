import { assert, assertEquals, assertThrows } from "@std/assert";
import { Board, CrdtDocument, CrdtError } from "../module.ts";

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
 * A board with `count` notes added since the version it also returns.
 */
function boardWithNotes(count: number): { board: Board; before: Uint8Array } {
  const board = Board.create();
  const before = board.document.version();
  for (let note = 0; note < count; note++) {
    board.addBlock({
      id: `n${note}`,
      kind: "note",
      x: note,
      y: 0,
      w: 200,
      h: 100,
      text: noise(200, note + 1),
    });
  }
  board.commit();
  return { board, before };
}

/**
 * The ids of the blocks a document holds.
 */
function idsOf(document: CrdtDocument): string[] {
  return [...Board.open(document).blocks().keys()].sort();
}

Deno.test("slices: edits that fit come as one update, exactly as exportSince gives them", () => {
  const { board, before } = boardWithNotes(5);
  const whole = board.document.exportSince(before);
  const slices = board.document.exportSlices(before, whole.byteLength);
  assertEquals(slices.length, 1);
  assertEquals(slices[0]?.update, whole);
  assertEquals(slices[0]?.version, board.document.version());
});

/**
 * A copy of the document as it stood at `before`, to put slices on.
 */
function baseAt(board: Board, before: Uint8Array): CrdtDocument {
  const base = CrdtDocument.create();
  const then = board.document.at(before);
  assert(then !== null);
  base.import(then.exportSince(null));
  return base;
}

Deno.test("slices: one byte over the limit makes several, each within it, that rebuild the document", () => {
  const { board, before } = boardWithNotes(30);
  const limit = board.document.exportSince(before).byteLength - 1;
  const slices = board.document.exportSlices(before, limit);
  assert(slices.length >= 2);
  for (const slice of slices) assert(slice.update.byteLength <= limit);
  const copy = baseAt(board, before);
  copy.importBatch(slices.map((slice) => slice.update));
  assertEquals(idsOf(copy).length, 30);
  assertEquals(idsOf(copy), idsOf(board.document));
});

Deno.test("slices: a document built from the base and its slices in any order is the same board", () => {
  const { board, before } = boardWithNotes(40);
  const base = baseAt(board, before);
  const limit = Math.floor(board.document.exportSince(before).byteLength / 4);
  const slices = board.document.exportSlices(before, limit);
  assert(slices.length >= 4, `${slices.length} slices`);
  for (const order of [slices, [...slices].reverse()]) {
    const copy = CrdtDocument.create();
    copy.import(base.exportSince(null));
    for (const slice of order) copy.import(slice.update);
    assertEquals(idsOf(copy), idsOf(board.document));
    assertEquals(copy.changedSince(board.document.version()), false);
  }
});

Deno.test("slices: the versions grow with each slice and the last is the document's", () => {
  const { board, before } = boardWithNotes(40);
  const limit = Math.floor(board.document.exportSince(before).byteLength / 5);
  const slices = board.document.exportSlices(before, limit);
  const probe = board.document.at(before);
  assert(probe !== null);
  let previous = before;
  for (const slice of slices) {
    // Each slice moves the saved version on, and what is left to save shrinks.
    assert(board.document.changedSince(slice.version) || slice === slices[slices.length - 1]);
    assert(slice.version.byteLength > 0);
    previous = slice.version;
  }
  assertEquals(previous, board.document.version());
  assertEquals(board.document.changedSince(previous), false);
});

Deno.test("slices: edits from two writers are cut too, and the rest after a slice is what is left", () => {
  const first = boardWithNotes(20);
  const other = CrdtDocument.create();
  other.import(first.board.document.exportSince(null));
  const second = Board.open(other);
  for (let note = 0; note < 20; note++) {
    second.addBlock({
      id: `m${note}`,
      kind: "note",
      x: 0,
      y: note,
      w: 1,
      h: 1,
      text: noise(150, 99 + note),
    });
  }
  second.commit();
  first.board.document.import(other.exportSince(null));
  const limit = Math.floor(first.board.document.exportSince(first.before).byteLength / 3);
  const slices = first.board.document.exportSlices(first.before, limit);
  assert(slices.length >= 3);
  const copy = baseAt(first.board, first.before);
  for (const slice of slices) copy.import(slice.update);
  assertEquals(idsOf(copy), idsOf(first.board.document));
  // Exporting again from the version after the first slice gives what is left of it.
  const rest = first.board.document.exportSlices(slices[0]?.version ?? null, limit);
  const resumed = baseAt(first.board, first.before);
  resumed.import(slices[0]?.update ?? new Uint8Array());
  for (const slice of rest) resumed.import(slice.update);
  assertEquals(idsOf(resumed), idsOf(first.board.document));
});

Deno.test("slices: an operation larger than the limit is refused as too_large, never looped on", () => {
  const { board, before } = boardWithNotes(3);
  const error = assertThrows(() => board.document.exportSlices(before, 8), CrdtError);
  assertEquals(error.problem, "too_large");
  assertThrows(() => board.document.exportSlices(null, 0), CrdtError);
});

Deno.test("slices: nothing to export is one empty update, and a hostile limit ends in a refusal", () => {
  const board = Board.create();
  const version = board.document.version();
  const none = board.document.exportSlices(version, 1);
  assertEquals(none.length, 1);
  assertEquals(none[0]?.version, version);
  boardWithNotes(2).board.document.exportSince(null);
  const { board: busy, before } = boardWithNotes(4);
  for (const limit of [Number.NaN, -1, 0.5]) {
    assertEquals(
      assertThrows(() => busy.document.exportSlices(before, limit), CrdtError).problem,
      "too_large",
    );
  }
});
