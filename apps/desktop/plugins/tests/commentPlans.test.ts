/**
 * @module
 * The comment plans (#208, ADR-0192): the edit each command plans, the text cleaned before it is
 * kept, the mentions read from the text, and the refusals by name (empty text, a mention the text
 * does not show, an id in use, a missing thread or message). Hostile: hidden characters, markup,
 * prototype words and a filter reading threads. The parts: `commentTextOf`, `mentionsFor`,
 * `commentMatches` and `commentAnswer`. They are the comments plugin's
 * (`@notorious/plugin-comments`, ADR-0364), planned against a real board here, where the app's
 * composition may reach both the plugin and the model.
 */
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BlocksMessage } from "@notorious/protocol";
import {
  commentAnswer,
  commentMatches,
  commentTextOf,
  mentionsFor,
  planCommentAdd,
  planCommentEdit,
  planCommentMove,
  planCommentRead,
  planCommentReadAll,
  planCommentRemove,
  planCommentReply,
  planCommentResolve,
  planCommentUnread,
} from "@notorious/plugin-comments/commands";
import { CommandError } from "@notorious/commands";

const ANA = { kind: "person", name: "Ana" } as const;
const BEN = { kind: "person", name: "Ben" } as const;

/**
 * A board with a sticky `s1` and a thread `t1` by Ana with a reply by Ben.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
  made.addComment(
    "t1",
    { type: "board", x: 1, y: 2 },
    { id: "m1", text: "First", mentions: [] },
    ANA,
    1,
  );
  made.replyComment("t1", { id: "m2", text: "Second", mentions: [] }, BEN, 2);
  return made;
}

/**
 * The code a refused plan carries.
 */
function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof CommandError ? error.reason : "other";
  }
  return undefined;
}

Deno.test("comment plans: text is cleaned, and nothing shown is refused", () => {
  assertEquals(commentTextOf("a\r\nb"), "a\nb");
  assertEquals(codeOf(() => commentTextOf("   ")), "invalid");
  assertEquals(codeOf(() => commentTextOf("​‮")), "invalid");
  assertEquals(commentTextOf("<img src=x onerror=alert(1)>"), "<img src=x onerror=alert(1)>");
});

Deno.test("comment plans: add plans one edit and refuses an id in use", () => {
  const made = board();
  const [edit] = planCommentAdd(made, { type: "board", x: 0, y: 0 }, "Hi", undefined, "t9");
  assertEquals(edit?.action, "comment");
  assertEquals(
    codeOf(() => planCommentAdd(made, { type: "board", x: 0, y: 0 }, "Hi", undefined, "t1")),
    "exists",
  );
  assertEquals(
    codeOf(() => planCommentAdd(made, { type: "board", x: 0, y: 0 }, "", undefined, undefined)),
    "invalid",
  );
});

Deno.test("comment plans: a mention is read from the text, and one the text hides is refused", () => {
  const made = board();
  assertEquals(mentionsFor(made, "Hello @Ben", []), [BEN]);
  assertEquals(mentionsFor(made, "Hello @Bén", []), []);
  assertEquals(codeOf(() => mentionsFor(made, "Hello", [BEN])), "invalid");
  assertEquals(mentionsFor(made, "@Ben @ben", [BEN]), [BEN]);
});

Deno.test("comment plans: reply, edit, remove and move refuse what is not there", () => {
  const made = board();
  assertEquals(codeOf(() => planCommentReply(made, "nope", "x", undefined)), "missing");
  assertEquals(codeOf(() => planCommentEdit(made, "t1", "zz", "x", undefined)), "missing");
  assertEquals(planCommentReply(made, "t1", "x", undefined)[0]?.action, "commentReply");
  assertEquals(planCommentRemove(made, "t1", undefined)[0]?.action, "commentRemove");
  assertEquals(planCommentRemove(made, "t1", "m1")[0]?.action, "commentRemove");
  assertEquals(planCommentRemove(made, "t1", "m2")[0]?.action, "commentMessageRemove");
  assertEquals(planCommentMove(made, "t1", { type: "board", x: 1, y: 2 }), []);
  assertEquals(
    planCommentMove(made, "t1", { type: "board", x: 3, y: 2 })[0]?.action,
    "commentMove",
  );
});

Deno.test("comment plans: hostile: prototype words as ids are missing, never found", () => {
  const made = board();
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(codeOf(() => planCommentReply(made, word, "x", undefined)), "missing");
  }
});

Deno.test("comment plans: a filter reads pinned item and time, and the answer names a missing id", () => {
  const made = board();
  const threads = made.comments();
  const reply: BlocksMessage = {
    type: "blocks",
    id: 1,
    board: "b",
    seq: 1,
    blocks: [],
    connectors: [],
    comments: threads,
  };
  const first = threads[0];
  assert(first !== undefined);
  assertEquals(commentMatches(first, { since: 1 }), true);
  assertEquals(commentMatches(first, { since: 2 }), false);
  assertEquals(commentMatches(first, { pinnedTo: "s1" }), false);
  const listed = commentAnswer(reply, {});
  assert(listed.ok);
  const missing = commentAnswer(reply, {}, ["t1", "nope"]);
  assertEquals(missing.ok, false);
});

Deno.test("comment plans (#209): resolve and reopen plan nothing when the thread is already so", () => {
  const made = board();
  assertEquals(planCommentResolve(made, "t1", true), [
    { action: "commentResolve", id: "t1", resolved: true },
  ]);
  assertEquals(planCommentResolve(made, "t1", false), []);
  made.resolveComment("t1", true, BEN, 5);
  assertEquals(planCommentResolve(made, "t1", true), []);
  assertEquals(planCommentResolve(made, "t1", false), [
    { action: "commentResolve", id: "t1", resolved: false },
  ]);
  assertEquals(codeOf(() => planCommentResolve(made, "nope", true)), "missing");
});

Deno.test("comment plans (#209): read names a message of the thread, or the newest", () => {
  const made = board();
  assertEquals(planCommentRead(made, "t1", undefined), [{
    action: "commentRead",
    id: "t1",
  }]);
  assertEquals(planCommentRead(made, "t1", "m1"), [
    { action: "commentRead", id: "t1", message: "m1" },
  ]);
  assertEquals(codeOf(() => planCommentRead(made, "t1", "m9")), "missing");
  assertEquals(
    codeOf(() => planCommentRead(made, "nope", undefined)),
    "missing",
  );
  assertEquals(planCommentUnread(made, "t1"), [{
    action: "commentUnread",
    id: "t1",
  }]);
  assertEquals(codeOf(() => planCommentUnread(made, "nope")), "missing");
  assertEquals(planCommentReadAll(), [{ action: "commentReadAll" }]);
});

Deno.test("comment plans (#209): hostile: prototype words are missing threads and messages", () => {
  const made = board();
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(
      codeOf(() => planCommentResolve(made, word, true)),
      "missing",
      word,
    );
    assertEquals(
      codeOf(() => planCommentRead(made, word, undefined)),
      "missing",
      word,
    );
    assertEquals(
      codeOf(() => planCommentRead(made, "t1", word)),
      "missing",
      word,
    );
    assertEquals(codeOf(() => planCommentUnread(made, word)), "missing", word);
  }
});

Deno.test("comment plans (#209): the list filter keeps resolved or open threads", () => {
  const made = board();
  made.addComment(
    "t2",
    { type: "board", x: 0, y: 0 },
    { id: "n1", text: "x", mentions: [] },
    ANA,
    3,
  );
  made.resolveComment("t2", true, BEN, 4);
  const threads = made.comments();
  const ids = (resolved: boolean | undefined) =>
    threads.filter((thread) => commentMatches(thread, { resolved })).map((
      thread,
    ) => thread.id);
  assertEquals(ids(true), ["t2"]);
  assertEquals(ids(false), ["t1"]);
  assertEquals(ids(undefined), ["t1", "t2"]);
});
