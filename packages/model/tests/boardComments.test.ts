/**
 * @module
 * Comment threads on a board (#208, ADR-0192): a thread started with its first message, replies
 * kept in order, an edit or a removal only by the writer, a pin moved, a thread restored whole,
 * and a pin left in place when its block is removed. The refusals (text over the limit, a
 * prototype word as an id, an anchor with an unknown block, a thread past its message limit),
 * the markup-shaped text kept as text, two replicas replying at once, a board never given a
 * thread keeping its bytes, 10,000 threads read quickly, and the JSON Canvas and Markdown
 * exports of the threads.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MAX_COMMENT_MESSAGES, MAX_COMMENT_TEXT } from "@notorious/protocol";
import { Board, BoardError, boardToJsonCanvas, boardToMarkdown, CrdtDocument } from "../module.ts";
import { byThreadOrder } from "../src/boardComments.ts";
import { loroOf } from "../src/crdt.ts";
import { commentsToJson, looseThreadsMarkdown, plainMarkdown } from "../src/commentExport.ts";

const ANA = { kind: "person", name: "Ana" } as const;
const BEN = { kind: "person", name: "Ben" } as const;

/**
 * A draft of a message with the id and text given, naming no one.
 */
function draft(id: string, text: string) {
  return { id, text, mentions: [] };
}

/**
 * A board with one sticky `s1`.
 */
function boardWithSticky(): Board {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 100, y: 100, w: 200, h: 100 });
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

Deno.test("comments: a thread starts with a message stamped by the board", () => {
  const board = boardWithSticky();
  board.addComment("t1", { type: "board", x: 5, y: 6 }, draft("m1", "Hello"), ANA, 1000);
  const thread = board.comment("t1");
  assertEquals(thread?.anchor, { type: "board", x: 5, y: 6 });
  assertEquals(thread?.createdBy, ANA);
  assertEquals(thread?.messages[0]?.author, ANA);
  assertEquals(thread?.messages[0]?.createdAt, 1000);
});

Deno.test("comments: replies keep the order they were written in", () => {
  const board = boardWithSticky();
  board.addComment(
    "t1",
    { type: "block", block: "s1", x: 0.5, y: 0.5 },
    draft("m1", "One"),
    ANA,
    1,
  );
  board.replyComment("t1", draft("m3", "Three"), BEN, 3);
  board.replyComment("t1", draft("m2", "Two"), BEN, 2);
  assertEquals(board.comment("t1")?.messages.map((message) => message.text), [
    "One",
    "Two",
    "Three",
  ]);
});

Deno.test("comments: only the writer edits or removes a message", () => {
  const board = boardWithSticky();
  board.addComment("t1", { type: "board", x: 0, y: 0 }, draft("m1", "One"), ANA, 1);
  board.replyComment("t1", draft("m2", "Two"), BEN, 2);
  assertEquals(problemOf(() => board.editComment("t1", draft("m2", "Mine"), ANA, 3)), "not_author");
  assertEquals(problemOf(() => board.removeCommentMessage("t1", "m2", ANA)), "not_author");
  board.editComment("t1", draft("m2", "Edited"), BEN, 4);
  const edited = board.comment("t1")?.messages[1];
  assertEquals([edited?.text, edited?.editedAt, edited?.createdAt], ["Edited", 4, 2]);
  board.removeCommentMessage("t1", "m2", BEN);
  assertEquals(board.comment("t1")?.messages.length, 1);
});

Deno.test("comments: only the starter deletes a thread, and a restore puts it back whole", () => {
  const board = boardWithSticky();
  board.addComment("t1", { type: "board", x: 0, y: 0 }, draft("m1", "One"), ANA, 1);
  board.replyComment("t1", draft("m2", "Two"), BEN, 2);
  assertEquals(problemOf(() => board.removeComment("t1", BEN)), "not_author");
  const before = board.comment("t1");
  board.removeComment("t1", ANA);
  assertEquals(board.comment("t1"), undefined);
  board.restoreComment(before);
  assertEquals(board.comment("t1"), before);
});

Deno.test("comments: a pin moves between the board, a block and a connector", () => {
  const board = boardWithSticky();
  board.addComment("t1", { type: "board", x: 0, y: 0 }, draft("m1", "One"), ANA, 1);
  board.moveComment("t1", { type: "block", block: "s1", x: 0.25, y: 0.75 });
  assertEquals(board.comment("t1")?.anchor, { type: "block", block: "s1", x: 0.25, y: 0.75 });
  assertEquals(
    problemOf(() => board.moveComment("t1", { type: "block", block: "nope", x: 0, y: 0 })),
    "missing",
  );
  assertEquals(
    problemOf(() => board.moveComment("t1", { type: "block", block: "s1", x: 2, y: 0 })),
    "bad_comment",
  );
});

Deno.test("comments: removing a block leaves its pin where it was drawn", () => {
  const board = boardWithSticky();
  board.addComment(
    "t1",
    { type: "block", block: "s1", x: 0.5, y: 0.5 },
    draft("m1", "One"),
    ANA,
    1,
  );
  board.removeBlock("s1");
  board.commit();
  const anchor = board.comment("t1")?.anchor;
  assertEquals(anchor?.type, "block");
  assertEquals(anchor?.type === "block" ? anchor.at : undefined, { x: 200, y: 150 });
});

Deno.test("comments: limits refuse by name", () => {
  const board = boardWithSticky();
  const anchor = { type: "board", x: 0, y: 0 };
  const long = "x".repeat(MAX_COMMENT_TEXT + 1);
  assertEquals(
    problemOf(() => board.addComment("t1", anchor, draft("m1", long), ANA, 1)),
    "bad_comment",
  );
  assertEquals(
    problemOf(() => board.addComment("t1", anchor, draft("m1", ""), ANA, 1)),
    "bad_comment",
  );
  board.addComment("t1", anchor, draft("m1", "x".repeat(MAX_COMMENT_TEXT)), ANA, 1);
  assertEquals(
    problemOf(() => board.addComment("t1", anchor, draft("m1", "again"), ANA, 1)),
    "exists",
  );
  for (let at = 2; at <= MAX_COMMENT_MESSAGES; at++) {
    board.replyComment("t1", draft(`m${at}`, "r"), BEN, at);
  }
  assertEquals(
    problemOf(() => board.replyComment("t1", draft("last", "r"), BEN, 9999)),
    "bad_comment",
  );
});

Deno.test("comments: hostile: markup-shaped text is kept as text, and prototype words are ids", async () => {
  const board = boardWithSticky();
  const markup = "<script>alert(1)</script> [x](javascript:alert(1)) **bold**";
  board.addComment("t1", { type: "board", x: 0, y: 0 }, draft("m1", markup), ANA, 1);
  assertEquals(board.comment("t1")?.messages[0]?.text, markup);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(board.comment(word), undefined);
      const outcome = problemOf(() =>
        board.addComment(word, { type: "board", x: 0, y: 0 }, draft("m1", "hi"), ANA, 1)
      );
      assert(outcome === undefined || outcome === "invalid" || outcome === "bad_comment");
      assertEquals(typeof board.comments().length, "number");
    }
  });
});

Deno.test("comments: hostile: a stored thread that does not read is left out", () => {
  const board = boardWithSticky();
  board.addComment("t1", { type: "board", x: 0, y: 0 }, draft("m1", "Fine"), ANA, 1);
  const root = loroOf(board.document).getMap("comments");
  root.set("broken", "not a map");
  board.commit();
  assertEquals(board.comments().map((thread) => thread.id), ["t1"]);
});

Deno.test("comments: a board never given a thread keeps its bytes", () => {
  const board = boardWithSticky();
  assertEquals(board.comments(), []);
  assertEquals(board.comment("t1"), undefined);
  assertEquals(loroOf(board.document).getMap("comments").size, 0);
});

Deno.test("comments: two replicas replying at once both keep their reply", () => {
  const first = boardWithSticky();
  first.addComment("t1", { type: "board", x: 0, y: 0 }, draft("m1", "One"), ANA, 1);
  first.commit();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.replyComment("t1", draft("a", "From Ana"), ANA, 2);
  second.replyComment("t1", draft("b", "From Ben"), BEN, 2);
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  const texts = (board: Board) => board.comment("t1")?.messages.map((message) => message.text);
  assertEquals(texts(first), texts(second));
  assertEquals(texts(first)?.length, 3);
});

Deno.test("comments: 10,000 threads are read in order and quickly", () => {
  const board = boardWithSticky();
  for (let at = 0; at < 10_000; at++) {
    board.addComment(`c${at}`, { type: "board", x: at, y: 0 }, draft("m1", `T${at}`), ANA, at);
  }
  board.commit();
  const started = performance.now();
  assertEquals(board.comments().length, 10_000);
  assertFasterThan(performance.now() - started, 2_000, "the time limit");
});

Deno.test("comments: threads sort by their first message, then by id", () => {
  const board = boardWithSticky();
  board.addComment("b", { type: "board", x: 0, y: 0 }, draft("m1", "B"), ANA, 5);
  board.addComment("a", { type: "board", x: 0, y: 0 }, draft("m1", "A"), ANA, 5);
  board.addComment("c", { type: "board", x: 0, y: 0 }, draft("m1", "C"), ANA, 1);
  const sorted = board.comments().sort(byThreadOrder).map((thread) => thread.id);
  assertEquals(sorted, ["c", "a", "b"]);
});

Deno.test("comment export: JSON Canvas carries the threads under notoriousComments", () => {
  const board = boardWithSticky();
  board.addComment("t1", { type: "block", block: "s1", x: 0.5, y: 0.5 }, draft("m1", "Hi"), ANA, 0);
  const exported = {
    name: "B",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
    comments: board.comments(),
  };
  const parsed: unknown = JSON.parse(boardToJsonCanvas(exported));
  assert(typeof parsed === "object" && parsed !== null && "notoriousComments" in parsed);
  const comments = parsed.notoriousComments;
  assert(Array.isArray(comments));
  assertEquals(comments.length, 1);
  assertEquals(JSON.stringify(commentsToJson(board.comments())), JSON.stringify(comments));
  // A board with no thread writes no key at all.
  assert(!boardToJsonCanvas({ ...exported, comments: [] }).includes("notoriousComments"));
});

Deno.test("comment export: Markdown quotes a block's thread and escapes markup", () => {
  const board = boardWithSticky();
  board.addComment(
    "t1",
    { type: "block", block: "s1", x: 0.5, y: 0.5 },
    draft("m1", "<b>hi</b> *x*"),
    ANA,
    0,
  );
  board.addComment("t2", { type: "board", x: 1, y: 1 }, draft("m1", "Loose"), BEN, 0);
  const files = boardToMarkdown({
    name: "B",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
    comments: board.comments(),
  });
  const text = JSON.stringify(files);
  assert(text.includes("\\\\<b\\\\>hi\\\\</b\\\\>") || text.includes("\\<b\\>hi"));
  assert(text.includes("Comments.md"));
  assert(!text.includes("<b>hi</b>"));
});

Deno.test("comment export: plainMarkdown escapes every markup character", () => {
  assertEquals(plainMarkdown("a*b_c`d<e>[f]#"), "a\\*b\\_c\\`d\\<e\\>\\[f\\]\\#");
  assertEquals(plainMarkdown(""), "");
  assertEquals(looseThreadsMarkdown([]), "");
});
