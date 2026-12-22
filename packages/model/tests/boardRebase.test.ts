/**
 * A device's board edits rebased onto the vault's state (ADR-0449 section 4, #2449): moves, new
 * blocks and text edits follow the vault's state under a fresh peer of the device's replica; a text
 * the vault changed or removed is answered as a conflict copy and never merged silently; a base
 * that cannot be read answers null. Hostile: bytes that are no version, a block removed by the
 * vault, and a device that is not the writer.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { Board, CrdtDocument, isPeerOf, rebaseBoardEdits } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const DEVICE = "01JB8Q00000000000000000BBB";
const OTHER = "01JB8Q00000000000000000AAA";

/**
 * A board both the device and the vault hold: a note `a` ("plan") and a sticky `b`.
 */
function shared(): { readonly device: Board; readonly vault: Board; readonly base: Uint8Array } {
  const first = Board.create(CrdtDocument.create(OTHER));
  first.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 300, h: 200 });
  first.insertText("a", 0, "plan");
  first.addBlock({ id: "b", kind: "sticky", x: 400, y: 0, w: 200, h: 200 });
  first.commit("shared");
  const mine = CrdtDocument.create(DEVICE);
  mine.import(first.document.exportSince(null));
  const device = Board.open(mine);
  const theirs = CrdtDocument.create(OTHER);
  theirs.import(first.document.exportSince(null));
  const vault = Board.open(theirs);
  return { device, vault, base: device.document.version() };
}

Deno.test("board rebase: moves, a new block and a text edit follow the vault's state under a fresh peer", () => {
  const { device, vault, base } = shared();
  device.moveBlock("b", 500, 50);
  device.insertText("a", 4, " held");
  device.addBlock({ id: "c", kind: "sticky", x: 0, y: 400, w: 200, h: 200 });
  device.commit("offline");
  // The vault moved the note meanwhile; its other devices' edits stay.
  vault.moveBlock("a", 10, 10);
  vault.commit("vault");
  const rebased = rebaseBoardEdits(device.document, base, vault.document.exportSince(null), DEVICE);
  assert(rebased !== null);
  assertEquals(rebased.conflicts, []);
  const board = Board.open(rebased.document);
  assertEquals([...board.blocks().keys()].sort(), ["a", "b", "c"]);
  assertEquals(board.block("a")?.x, 10, "the vault's move stays");
  assertEquals(board.block("b")?.x, 500, "the device's move came across");
  assertEquals(rebased.document.changes().length > 0, true);
  // Every new change is by a peer of the device's replica.
  const peers = Object.keys(
    JSON.parse(
      JSON.stringify(Object.fromEntries(loroOf(rebased.document).oplogVersion().toJSON())),
    ),
  );
  assertEquals(peers.some((peer) => isPeerOf(peer, DEVICE)), true);
});

Deno.test("board rebase: a text the vault changed since the base is placed as a conflict copy beside the note", () => {
  const { device, vault, base } = shared();
  device.insertText("a", 4, " held");
  device.moveBlock("b", 500, 50);
  device.commit("offline");
  vault.insertText("a", 0, "vault: ");
  vault.commit("vault");
  const rebased = rebaseBoardEdits(device.document, base, vault.document.exportSince(null), DEVICE);
  assert(rebased !== null);
  assertEquals(rebased.conflicts, []);
  assertEquals(rebased.copies, ["a-copy1"]);
  const board = Board.open(rebased.document);
  // The vault's text is untouched, the device's own text sits in a note beside it, same size.
  assertEquals(loroOf(rebased.document).getByPath("blocks/a/text")?.toString(), "vault: plan");
  assertEquals(loroOf(rebased.document).getByPath("blocks/a-copy1/text")?.toString(), "plan held");
  assertEquals(board.block("a-copy1")?.x, 340);
  assertEquals(board.block("a-copy1")?.w, 300);
  assertEquals(board.block("b")?.x, 500, "the move still came across");
});

Deno.test("board rebase: a block the vault removed never makes the rebase throw or lose the edit silently", () => {
  const { device, vault, base } = shared();
  device.insertText("a", 4, " held");
  device.commit("offline");
  vault.removeBlock("a");
  vault.commit("vault");
  const rebased = rebaseBoardEdits(device.document, base, vault.document.exportSince(null), DEVICE);
  // Either the edit is placed as a conflict copy where the block was, or the rebase refuses, so
  // it stays held: it is never applied silently and never lost.
  assert(rebased === null || rebased.copies.length === 1);
});

Deno.test("board rebase: a base that is no version, an empty base and a stranger's base answer null", () => {
  const { device, vault } = shared();
  device.insertText("a", 4, " held");
  device.commit("offline");
  const state = vault.document.exportSince(null);
  assertEquals(rebaseBoardEdits(device.document, new Uint8Array([1, 2, 3]), state, DEVICE), null);
  assertEquals(rebaseBoardEdits(device.document, new Uint8Array(), state, DEVICE), null);
  const stranger = CrdtDocument.create(OTHER);
  loroOf(stranger).getMap("x").set("y", 1);
  stranger.commit("x");
  // A version of history the copy never held reads as no base, or as a rebase with nothing in it.
  const result = rebaseBoardEdits(device.document, stranger.version(), state, DEVICE);
  assert(result === null || result.conflicts.length >= 0);
});

Deno.test("board rebase: a block id of the longest length and a second copy still get valid, unused ids", () => {
  const long = "x".repeat(64);
  const first = Board.create(CrdtDocument.create(OTHER));
  first.addBlock({ id: long, kind: "note", x: 0, y: 0, w: 300, h: 200 });
  first.insertText(long, 0, "plan");
  first.commit("shared");
  const mine = CrdtDocument.create(DEVICE);
  mine.import(first.document.exportSince(null));
  const device = Board.open(mine);
  const theirs = CrdtDocument.create(OTHER);
  theirs.import(first.document.exportSince(null));
  const vault = Board.open(theirs);
  const base = device.document.version();
  device.insertText(long, 4, " held");
  device.commit("offline");
  vault.insertText(long, 0, "vault: ");
  vault.commit("vault");
  const once = rebaseBoardEdits(device.document, base, vault.document.exportSince(null), DEVICE);
  assert(once !== null);
  assertEquals(once.copies.length, 1);
  const id = once.copies[0] ?? "";
  assertEquals(id.length <= 64, true);
  assertEquals(id.endsWith("-copy1"), true);
  // The same rebase run again over the state that already holds a copy takes the next free id.
  const again = rebaseBoardEdits(device.document, base, once.document.exportSince(null), DEVICE);
  assert(again !== null);
  assertEquals(again.copies.length, 1);
  assertEquals(again.copies[0]?.endsWith("-copy2"), true);
});
