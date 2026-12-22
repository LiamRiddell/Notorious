/**
 * @module
 * Resolved threads and read points on a board (#209, ADR-0188): a thread resolved at its newest
 * message, reopened by a reply or by hand, a resolution kept by a restore, a read point per
 * person that never moves back, a thread marked unread, every thread marked read, the badge text,
 * and the refusals (prototype words as names or ids, a thread or a message that is not there, a
 * read point written by hand that names nothing). A board nobody read keeps its bytes, and two
 * replicas marking and resolving at once agree.
 */
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { UNREAD_BADGE_CAP, unreadBadge, unreadMessages } from "@notorious/protocol";
import { Board, BoardError, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const ANA = { kind: "person", name: "Ana" } as const;
const BEN = { kind: "person", name: "Ben" } as const;
const BOT = { kind: "agent", name: "Bot" } as const;

/**
 * A draft of a message with the id and text given, naming no one.
 */
function draft(id: string, text: string) {
  return { id, text, mentions: [] };
}

/**
 * A board with thread `t1` started by Ana and answered by Ben.
 */
function boardWithThread(): Board {
  const board = Board.create();
  board.addComment(
    "t1",
    { type: "board", x: 0, y: 0 },
    draft("m1", "One"),
    ANA,
    1,
  );
  board.replyComment("t1", draft("m2", "Two"), BEN, 2);
  board.commit();
  return board;
}

/**
 * The problem a refused edit carries.
 */
function problemOf(run: () => void): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof BoardError ? error.problem : "other";
  }
  return undefined;
}

Deno.test("resolve: a thread resolves by a writer and reopens by hand", () => {
  const board = boardWithThread();
  assertEquals(board.comment("t1")?.resolved, undefined);
  board.resolveComment("t1", true, BEN, 10);
  assertEquals(board.comment("t1")?.resolved, { by: BEN, at: 10 });
  board.resolveComment("t1", false, ANA, 11);
  assertEquals(board.comment("t1")?.resolved, undefined);
});

Deno.test("resolve: resolving twice keeps the first resolution, reopening an open thread does nothing", () => {
  const board = boardWithThread();
  board.resolveComment("t1", true, BEN, 10);
  board.resolveComment("t1", true, ANA, 20);
  assertEquals(board.comment("t1")?.resolved, { by: BEN, at: 10 });
  const open = boardWithThread();
  open.resolveComment("t1", false, ANA, 5);
  assertEquals(open.comment("t1")?.resolved, undefined);
});

Deno.test("resolve: a reply reopens a resolved thread, even one written at the same moment", () => {
  const board = boardWithThread();
  board.resolveComment("t1", true, BEN, 10);
  board.replyComment("t1", draft("m3", "Again"), ANA, 10);
  assertEquals(board.comment("t1")?.resolved, undefined);
  // Resolving again covers the new message, and a later reply reopens it again.
  board.resolveComment("t1", true, ANA, 11);
  assertEquals(board.comment("t1")?.resolved, { by: ANA, at: 11 });
  board.replyComment("t1", draft("m4", "More"), BEN, 12);
  assertEquals(board.comment("t1")?.resolved, undefined);
});

Deno.test("resolve: removing the resolved message leaves the thread resolved only if it was the newest", () => {
  const board = boardWithThread();
  board.resolveComment("t1", true, BEN, 10);
  board.removeCommentMessage("t1", "m2", BEN);
  // The message it covered is gone, so the thread reads open rather than resolved by a stranger.
  assertEquals(board.comment("t1")?.resolved, undefined);
});

Deno.test("resolve: a restored thread keeps its resolution", () => {
  const board = boardWithThread();
  board.resolveComment("t1", true, BEN, 10);
  const before = board.comment("t1");
  board.removeComment("t1", ANA);
  board.restoreComment(before);
  assertEquals(board.comment("t1"), before);
  assertEquals(board.comment("t1")?.resolved, { by: BEN, at: 10 });
});

Deno.test("resolve: a thread that is not there is refused by name", () => {
  const board = boardWithThread();
  assertEquals(
    problemOf(() => board.resolveComment("nope", true, ANA, 1)),
    "missing",
  );
});

Deno.test("reads: a read point is kept per person and never moves back", () => {
  const board = boardWithThread();
  assertEquals(board.commentReads(ANA).size, 0);
  board.markCommentRead(ANA, "t1");
  assertEquals(board.commentReads(ANA).get("t1"), "m2");
  assertEquals(board.commentReads(BEN).size, 0);
  board.markCommentRead(ANA, "t1", "m1");
  assertEquals(board.commentReads(ANA).get("t1"), "m2");
});

Deno.test("reads: a thread marked unread reads its newest foreign message as new again", () => {
  const board = boardWithThread();
  board.markCommentRead(ANA, "t1");
  board.markCommentUnread(ANA, "t1");
  const thread = board.comment("t1");
  assertEquals(
    thread &&
      unreadMessages(thread, board.commentReads(ANA).get("t1"), ANA).length,
    1,
  );
  // Ben wrote only the second message, so for Ben the first is the one from another writer.
  board.markCommentRead(BEN, "t1");
  board.markCommentUnread(BEN, "t1");
  assertEquals(board.commentReads(BEN).has("t1"), false);
});

Deno.test("reads: marking unread a thread with nothing from others changes nothing", () => {
  const board = Board.create();
  board.addComment(
    "t1",
    { type: "board", x: 0, y: 0 },
    draft("m1", "Mine"),
    ANA,
    1,
  );
  board.markCommentUnread(ANA, "t1");
  assertEquals(board.commentReads(ANA).size, 0);
});

Deno.test("reads: every thread is marked read at once", () => {
  const board = boardWithThread();
  board.addComment(
    "t2",
    { type: "board", x: 1, y: 1 },
    draft("n1", "Other"),
    BEN,
    3,
  );
  board.markAllCommentsRead(ANA);
  assertEquals([...board.commentReads(ANA)].sort(), [["t1", "m2"], [
    "t2",
    "n1",
  ]]);
});

Deno.test("reads: a thread or a message that is not there is refused by name", () => {
  const board = boardWithThread();
  assertEquals(problemOf(() => board.markCommentRead(ANA, "nope")), "missing");
  assertEquals(
    problemOf(() => board.markCommentRead(ANA, "t1", "nope")),
    "missing",
  );
  assertEquals(
    problemOf(() => board.markCommentUnread(ANA, "nope")),
    "missing",
  );
});

Deno.test("reads: unread messages skip what the reader wrote and a read point that names nothing", () => {
  const board = boardWithThread();
  const thread = board.comment("t1");
  if (thread === undefined) throw new Error("no thread");
  assertEquals(
    unreadMessages(thread, undefined, ANA).map((message) => message.id),
    ["m2"],
  );
  assertEquals(unreadMessages(thread, "m1", ANA).map((message) => message.id), [
    "m2",
  ]);
  assertEquals(unreadMessages(thread, "m2", ANA), []);
  assertEquals(
    unreadMessages(thread, "gone", BEN).map((message) => message.id),
    ["m1"],
  );
});

Deno.test("reads: the badge reads the count, 99+ past the cap, and nothing for none", () => {
  assertEquals(unreadBadge(0), "");
  assertEquals(unreadBadge(-3), "");
  assertEquals(unreadBadge(Number.NaN), "");
  assertEquals(unreadBadge(7), "7");
  assertEquals(unreadBadge(UNREAD_BADGE_CAP), "99");
  assertEquals(unreadBadge(UNREAD_BADGE_CAP + 1), "99+");
  assertEquals(unreadBadge(Number.POSITIVE_INFINITY), "99+");
});

Deno.test("reads: hostile: a name or an id that is a prototype word is only a key", () => {
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const board = Board.create();
      const reader = { kind: "person", name: word } as const;
      board.addComment(
        word,
        { type: "board", x: 0, y: 0 },
        draft("m1", "Hi"),
        BEN,
        1,
      );
      board.markCommentRead(reader, word);
      assertEquals(board.commentReads(reader).get(word), "m1");
      board.markCommentUnread(reader, word);
      board.markAllCommentsRead(reader);
      board.resolveComment(word, true, reader, 2);
      assertEquals(board.comment(word)?.resolved?.by, reader);
    }
  });
});

Deno.test("reads: a read point written by hand that names no message is left out", () => {
  const board = boardWithThread();
  board.markCommentRead(ANA, "t1");
  const reads = loroOf(board.document).getMap("commentReads");
  const mine = reads.get("person:Ana");
  assert(mine instanceof LoroMap);
  mine.set("bad id!", "m1");
  mine.set("t1", 42);
  board.commit();
  assertEquals(board.commentReads(ANA).size, 0);
  const thread = board.comment("t1");
  assertEquals(
    thread &&
      unreadMessages(thread, board.commentReads(ANA).get("t1"), ANA).length,
    1,
  );
});

Deno.test("reads: an agent's name keeps its own point apart from a person of the same name", () => {
  const board = boardWithThread();
  board.markCommentRead({ kind: "person", name: "Bot" }, "t1");
  assertEquals(board.commentReads(BOT).size, 0);
});

Deno.test("reads: a board nobody read or resolved keeps its bytes", () => {
  const board = boardWithThread();
  const before = board.document.exportSince(null).length;
  board.commentReads(ANA);
  board.comment("t1");
  board.commit();
  assertEquals(
    Object.hasOwn(loroOf(board.document).getShallowValue(), "commentReads"),
    false,
  );
  assertEquals(board.document.exportSince(null).length, before);
});

Deno.test("reads: two replicas resolving and reading at once agree", () => {
  const first = boardWithThread();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.resolveComment("t1", true, ANA, 10);
  first.markCommentRead(ANA, "t1");
  second.resolveComment("t1", true, BEN, 11);
  second.markCommentRead(BEN, "t1", "m1");
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.comment("t1"), second.comment("t1"));
  assertEquals(first.commentReads(BEN), second.commentReads(BEN));
  assertEquals(first.commentReads(ANA), second.commentReads(ANA));
});
