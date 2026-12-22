/**
 * @module
 * Which comment messages no other device holds (`unsyncedEverywhere`, #943, ADR-0229). Ordinary:
 * with no other device nothing is named; a message is synced once any one other device has it.
 * Boundary: one device is the plain case. Hostile: a version that is not a version names nothing,
 * and bytes of another document are read as the point both share.
 */
import { assertEquals } from "@std/assert";
import { Board, CrdtDocument } from "@notorious/model";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { unsyncedEverywhere } from "../src/boardView.ts";

const ANA = { kind: "person", name: "Ana" } as const;
const NOWHERE = { type: "board", x: 0, y: 0 } as const;

function draft(id: string) {
  return { id, text: "Hello", mentions: [] };
}

function copyOf(board: Board): Board {
  board.commit();
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  return Board.open(document);
}

Deno.test("unsynced everywhere: no other device means nothing to wait for", () => {
  const board = Board.create();
  board.addComment("t1", NOWHERE, draft("m1"), ANA, 1);
  board.commit();
  assertEquals(unsyncedEverywhere(board, []), []);
});

Deno.test("unsynced everywhere: a message one device holds is synced, even if another lacks it", () => {
  const board = Board.create();
  board.addComment("t1", NOWHERE, draft("m1"), ANA, 1);
  const behind = copyOf(board).document.version();
  board.replyComment("t1", draft("m2"), ANA, 2);
  const ahead = copyOf(board).document.version();
  board.replyComment("t1", draft("m3"), ANA, 3);
  board.commit();
  assertEquals(unsyncedEverywhere(board, [behind]), ["t1/m2", "t1/m3"]);
  assertEquals(unsyncedEverywhere(board, [behind, ahead]), ["t1/m3"]);
});

Deno.test("unsynced everywhere: hostile: stray bytes never throw, and prototype ids are plain ids", async () => {
  const board = Board.create();
  board.addComment("t1", NOWHERE, draft("m1"), ANA, 1);
  board.commit();
  // Loro reads stray bytes as a version that shares nothing, so the answer is a list, never a throw.
  assertEquals(unsyncedEverywhere(board, [new Uint8Array([1, 2, 3])]).length <= 1, true);
  assertEquals(unsyncedEverywhere(board, [new Uint8Array(0)]).length <= 1, true);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      board.addComment(word, NOWHERE, draft(word), ANA, 2);
    }
    board.commit();
    const empty = unsyncedEverywhere(board, [Board.create().document.version()]);
    assertEquals(empty.length, PROTOTYPE_WORDS.length + 1);
  });
});
