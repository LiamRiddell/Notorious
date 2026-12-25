/**
 * @module
 * The heads of an earlier version (versionHeads.ts): the same as `frontiers()` answered then,
 * whatever came after, and a version that is not this document's refused.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { Board, CrdtDocument, CrdtError, headsOfVersion } from "../module.ts";

/**
 * Adds a note `id` to `document`.
 */
function addNote(document: CrdtDocument, id: string): void {
  const board = Board.open(document);
  board.addBlock({ id, kind: "note", x: 0, y: 0, w: 200, h: 100 });
  board.commit();
}

Deno.test("version heads: an earlier version's heads are what frontiers answered then", () => {
  const document = Board.create().document;
  addNote(document, "a");
  const version = document.version();
  const heads = document.frontiers();
  addNote(document, "b");
  assertEquals(headsOfVersion(document, version), heads);
  assertEquals(headsOfVersion(document, document.version()), document.frontiers());
});

Deno.test("version heads: edge: two writers who had not seen each other are both named", () => {
  const document = Board.create().document;
  addNote(document, "a");
  const other = CrdtDocument.create();
  other.import(document.exportSnapshot());
  addNote(other, "theirs");
  addNote(document, "mine");
  document.import(other.exportSnapshot());
  const version = document.version();
  const heads = document.frontiers();
  assertEquals(heads.length, 2);
  addNote(document, "after");
  assertEquals(headsOfVersion(document, version).sort(), heads.sort());
});

Deno.test("version heads: edge: the version before any change has none", () => {
  const document = CrdtDocument.create();
  const version = document.version();
  assertEquals(headsOfVersion(document, version), []);
});

Deno.test("version heads: hostile: bytes that are no version, and another board's, are refused", () => {
  const document = Board.create().document;
  addNote(document, "a");
  const stranger = Board.create().document;
  addNote(stranger, "b");
  for (const version of [new Uint8Array([255, 255, 255]), stranger.version()]) {
    const error = assertThrows(() => headsOfVersion(document, version), CrdtError);
    assertEquals(error.problem, "corrupt");
  }
});
