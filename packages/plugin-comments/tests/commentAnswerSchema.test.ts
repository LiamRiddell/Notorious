/**
 * @module
 * `board.comment.list`'s answer schema (ADR-0413, #1771): the command carries
 * COMMENT_LIST_ANSWER as its `output`, and what it answers holds to it, for threads on the board,
 * on a block and resolved, filtered or not; an answer past the list's limit, or with a field the
 * schema does not name, is refused.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import {
  COMMENT_LIST_ANSWER,
  type CommentThreadView,
  MAX_LISTED_THREADS,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { COMMENTS_COMMANDS } from "../src/commentCommands.ts";
import { commentAnswer, type CommentFilter, MAX_LISTED_COMMENTS } from "../src/commentPlans.ts";

const BOARD = "01JB8Q00000000000000000CA1";

/**
 * A thread `id` with one message, on the board or on block `block`.
 */
function thread(id: string, block?: string): CommentThreadView {
  return {
    id,
    anchor: block === undefined
      ? { type: "board", x: 0, y: 0 }
      : { type: "block", block, x: 0.5, y: 0.5 },
    createdBy: { kind: "person", name: "Ana" },
    messages: [{
      id: `${id}m`,
      author: { kind: "person", name: "Ana" },
      text: "Check this",
      createdAt: 10,
      mentions: [{ kind: "agent", name: "Scout" }],
    }],
  };
}

/**
 * A board's reply holding `threads`.
 */
function replyWith(threads: readonly CommentThreadView[]) {
  return {
    type: "blocks" as const,
    id: 1,
    board: BOARD,
    seq: 3,
    blocks: [],
    connectors: [],
    comments: threads,
  };
}

Deno.test("comment answer schema: the list command carries it as its output", () => {
  const list = COMMENTS_COMMANDS.commands.find((command) => command.name === "board.comment.list");
  assertEquals(list?.output, COMMENT_LIST_ANSWER);
  assertEquals(MAX_LISTED_THREADS, MAX_LISTED_COMMENTS);
});

Deno.test("comment answer schema: what the list answers holds to it, filtered or not", () => {
  const threads = [thread("t1"), thread("t2", "n1"), thread("t3", "n2")];
  const filters: CommentFilter[] = [
    {},
    { pinnedTo: "n1" },
    { since: 5 },
    { mentioning: { kind: "agent", name: "Scout" } },
  ];
  for (const filter of filters) {
    const answer = commentAnswer(replyWith(threads), filter);
    assert(answer.ok);
    // The gateway answers it with the board's change number, as every read from a board.
    const read = check(COMMENT_LIST_ANSWER, { seq: 3, ...answer.value });
    assert(read.ok, `${JSON.stringify(filter)}: ${read.ok ? "" : JSON.stringify(read.problem)}`);
  }
});

Deno.test("comment answer schema: an answer past the limit, or with an unnamed field, is refused", () => {
  const many = Array.from({ length: MAX_LISTED_THREADS + 1 }, (_, at) => thread(`t${at}`));
  assert(!check(COMMENT_LIST_ANSWER, { seq: 3, threads: many, total: many.length }).ok);
  assert(!check(COMMENT_LIST_ANSWER, { seq: 3, threads: [], total: 0, readBy: ["Ana"] }).ok);
  // The list itself never answers more than the limit, however many the board holds.
  const answer = commentAnswer(replyWith(many), {});
  assert(answer.ok);
  assert(check(COMMENT_LIST_ANSWER, { seq: 3, ...answer.value }).ok);
});
