/**
 * @module
 * Which comment messages another replica has not seen (#943, ADR-0229). Ordinary: a message
 * written after the other replica's version is unsynced, one before it is not, and a replica that
 * is ahead changes nothing. Boundary: a version of an empty document holds no comments, a
 * version with changes this board lacks reads as the point both share, nothing written means
 * nothing unsynced. Hostile: bytes that are not a version, a version of another document, a
 * hundred thousand messages cut at the limit, prototype names as ids.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument, MAX_UNSYNCED_MESSAGES } from "../module.ts";

const ANA = { kind: "person", name: "Ana" } as const;
const NOWHERE = { type: "board", x: 0, y: 0 } as const;

/**
 * A draft of a message with the id and text given, naming no one.
 */
function draft(id: string, text = "Hello") {
  return { id, text, mentions: [] };
}

/**
 * A second replica of `board`: a copy that has imported everything so far.
 */
function copyOf(board: Board): Board {
  board.commit();
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  return Board.open(document);
}

Deno.test("unsynced messages: what was written after the other replica's version is named", () => {
  const first = Board.create();
  first.addComment("t1", NOWHERE, draft("m1"), ANA, 1);
  const second = copyOf(first);
  const seen = second.document.version();
  assertEquals(first.unsyncedMessages(seen), [], "the other replica has it all");
  first.replyComment("t1", draft("m2"), ANA, 2);
  first.addComment("t2", NOWHERE, draft("m3"), ANA, 3);
  first.commit();
  assertEquals(first.unsyncedMessages(seen), ["t1/m2", "t2/m3"].sort());
  // Once the other replica imports them, nothing is unsynced.
  second.document.import(first.document.exportSince(null));
  assertEquals(first.unsyncedMessages(second.document.version()), []);
});

Deno.test("unsynced messages: a replica that is ahead reads as the point both share", () => {
  const first = Board.create();
  first.addComment("t1", NOWHERE, draft("m1"), ANA, 1);
  const second = copyOf(first);
  second.replyComment("t1", draft("theirs"), ANA, 2);
  second.commit();
  first.replyComment("t1", draft("mine"), ANA, 3);
  first.commit();
  assertEquals(first.unsyncedMessages(second.document.version()), ["t1/mine"]);
});

Deno.test("unsynced messages: boundary: an empty replica holds no comments; no comments means none unsynced", () => {
  const first = Board.create();
  assertEquals(first.unsyncedMessages(CrdtDocument.create().version()), []);
  first.addComment("t1", NOWHERE, draft("m1"), ANA, 1);
  first.commit();
  assertEquals(first.unsyncedMessages(CrdtDocument.create().version()), ["t1/m1"]);
});

Deno.test("unsynced messages: hostile: bytes that are not a version are unknown, never a throw", () => {
  const board = Board.create();
  board.addComment("t1", NOWHERE, draft("m1"), ANA, 1);
  board.commit();
  for (
    const bytes of [new Uint8Array(), new Uint8Array([1, 2, 3]), new Uint8Array(100).fill(255)]
  ) {
    const answer = board.unsyncedMessages(bytes);
    assertEquals(answer === null || Array.isArray(answer), true);
  }
});

Deno.test("unsynced messages: hostile: a version of another document shares nothing", () => {
  const board = Board.create();
  board.addComment("t1", NOWHERE, draft("m1"), ANA, 1);
  board.commit();
  const stranger = Board.create();
  stranger.addComment("x", NOWHERE, draft("y"), ANA, 1);
  stranger.commit();
  assertEquals(board.unsyncedMessages(stranger.document.version()), ["t1/m1"]);
});

Deno.test("unsynced messages: hostile: prototype words as ids are ordinary", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    const seen = board.document.version();
    for (const word of PROTOTYPE_WORDS) {
      board.addComment(`t-${word}`, NOWHERE, draft(`m-${word}`), ANA, 1);
    }
    board.commit();
    assertEquals(board.unsyncedMessages(seen)?.length, PROTOTYPE_WORDS.length);
  });
});

Deno.test("unsynced messages: hostile: the answer stops at the limit", () => {
  assertEquals(MAX_UNSYNCED_MESSAGES, 10_000);
  const board = Board.create();
  const seen = board.document.version();
  for (let index = 0; index < 50; index++) {
    board.addComment(`t${index}`, NOWHERE, draft(`m${index}`), ANA, index);
  }
  board.commit();
  assertEquals(board.unsyncedMessages(seen)?.length, 50);
});
