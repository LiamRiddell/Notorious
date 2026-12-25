import { assert, assertEquals } from "@std/assert";
import { Board, CrdtDocument, generateBoard } from "@notorious/model";
import {
  type BoardPoint,
  type ErrorReply,
  MAX_REPLAY_SESSIONS,
  parseReplayReply,
  type ReplayReply,
} from "@notorious/protocol";
import { BUILD_SLICE, ReplayHost } from "../module.ts";
import { randomHistory } from "./replayFixture.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * A host whose later work waits until the test runs it, so the order of turns is exact.
 */
function manualHost() {
  const replies: (ReplayReply | ErrorReply)[] = [];
  const queue: (() => void)[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => queue.push(work));
  const drain = () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) next();
  };
  return { host, replies, queue, drain };
}

const open = (session: string, state: Uint8Array, id = 1) => ({
  type: "replay.open",
  id,
  session,
  board: BOARD,
  state,
});

Deno.test("replay host: opens in slices, then answers seeks, timelines and compares", () => {
  // A history longer than two slices, so opening takes three turns.
  const { host, replies, queue, drain } = manualHost();
  const history = randomHistory(BUILD_SLICE * 2 + 10);
  host.receive(open("r1", history.bytes), 1);
  assertEquals(replies, [], "not opened until every slice is read");
  assertEquals(queue.length, 1, "the next slice waits its turn");
  drain();
  assertEquals(replies.shift(), {
    type: "replay.opened",
    id: 1,
    session: "r1",
    board: BOARD,
    changes: history.states.length,
  });
  host.receive({ type: "replay.seek", id: 2, session: "r1", at: { index: 5 } }, 2);
  drain();
  const frame = replies.shift();
  assert(frame?.type === "replay.frame" && frame.full && frame.index === 5);
  assert(parseReplayReply(frame).ok, "the frame reads back through the validator");
  host.receive(
    {
      type: "replay.timeline",
      id: 3,
      session: "r1",
      from: 0,
      limit: 3,
      author: null,
      thread: null,
    },
    3,
  );
  const page = replies.shift();
  assert(page?.type === "replay.timeline" && page.entries.length === 3);
  host.receive({
    type: "replay.compare",
    id: 4,
    session: "r1",
    from: { index: -1 },
    to: { index: 5 },
  }, 4);
  const compared = replies.shift();
  assert(compared?.type === "replay.compared" && compared.added.length > 0);
  host.receive({ type: "replay.close", id: 5, session: "r1" }, 5);
  assertEquals(replies.shift(), { type: "replay.closed", id: 5, session: "r1" });
  assertEquals(host.size, 0);
});

Deno.test("replay host: a burst of seeks costs one frame, the rest are superseded", () => {
  const { host, replies, drain } = manualHost();
  host.receive(open("r1", randomHistory(50).bytes), 1);
  drain();
  replies.length = 0;
  for (let id = 10; id < 1_010; id++) {
    host.receive({ type: "replay.seek", id, session: "r1", at: { index: id % 50 } }, id);
  }
  drain();
  const frames = replies.filter((reply) => reply.type === "replay.frame");
  const superseded = replies.filter((reply) => reply.type === "replay.superseded");
  assertEquals(frames.length, 1);
  assertEquals(superseded.length, 999);
  assertEquals(frames[0]?.id, 1_009, "the latest seek wins");
  assertEquals(new Set(replies.map((reply) => reply.id)).size, 1_000, "every seek is answered");
});

Deno.test("replay host: closing while a session opens or a seek waits answers both", () => {
  const { host, replies, drain } = manualHost();
  host.receive(open("r1", randomHistory(BUILD_SLICE * 2).bytes), 1);
  host.receive({ type: "replay.close", id: 2, session: "r1" }, 2);
  drain();
  assertEquals(replies.map((reply) => [reply.type, reply.id]), [
    ["replay.closed", 2],
    ["error", 1],
  ]);
  replies.length = 0;
  host.receive(open("r2", randomHistory(5).bytes), 3);
  drain();
  host.receive({ type: "replay.seek", id: 4, session: "r2", at: { index: 1 } }, 4);
  host.receive({ type: "replay.close", id: 5, session: "r2" }, 5);
  drain();
  assertEquals(replies.slice(1).map((reply) => [reply.type, reply.id]), [
    ["replay.superseded", 4],
    ["replay.closed", 5],
  ]);
  host.receive({ type: "replay.close", id: 6, session: "never" }, 6);
  assertEquals(replies.at(-1)?.type, "replay.closed", "closing twice is not an error");
});

Deno.test("replay host: refuses by name, never throws", () => {
  const { host, replies, drain } = manualHost();
  const long = randomHistory(BUILD_SLICE * 2).bytes;
  host.receive(open("r1", long), 1);
  host.receive(open("r1", Board.create().document.exportSnapshot(), 2), 2);
  host.receive(open("bad", new Uint8Array([9, 9, 9]), 3), 3);
  host.receive({ type: "replay.seek", id: 4, session: "r1", at: { index: 0 } }, 4);
  host.receive({ type: "replay.seek", id: 5, session: "none", at: { index: 0 } }, 5);
  host.receive({ type: "replay.seek", id: 6, session: "__proto__", at: { index: 0 } }, 6);
  host.receive({ type: "replay.seek", id: 7 }, 7);
  host.receive("not a message", null);
  drain();
  const errors = replies.filter((reply): reply is ErrorReply => reply.type === "error");
  assertEquals(errors.map((reply) => reply.id), [2, 3, 4, 5, 6, 7, null]);
  assert(errors[0]?.message.includes("already open"));
  assert(errors[1]?.message.includes("could not be read"));
  assert(errors[2]?.message.includes("still opening"));
  assert(replies.some((reply) => reply.type === "replay.opened" && reply.id === 1));
});

Deno.test("replay host: holds at most its limit of sessions", () => {
  const { host, replies, drain } = manualHost();
  const bytes = generateBoard({ blocks: 3 }).document.exportSnapshot();
  for (let i = 0; i <= MAX_REPLAY_SESSIONS; i++) host.receive(open(`r${i}`, bytes, i), i);
  drain();
  assertEquals(host.size, MAX_REPLAY_SESSIONS);
  assertEquals(replies.filter((reply) => reply.type === "error").length, 1);
  host.receive({ type: "replay.close", id: 99, session: "r0" }, 99);
  host.receive(open("again", bytes, 100), 100);
  drain();
  assertEquals(replies.at(-1)?.type, "replay.opened");
});

Deno.test("replay host: a whole frame asked for survives the seek that replaces it", () => {
  const { host, replies, drain } = manualHost();
  host.receive(open("r1", randomHistory(50).bytes), 1);
  drain();
  host.receive({ type: "replay.seek", id: 2, session: "r1", at: { index: 10 } }, 2);
  drain();
  replies.length = 0;
  // A client that joined late asks for the whole board; a drag replaces its seek at once.
  host.receive({ type: "replay.seek", id: 3, session: "r1", at: { index: 10 }, full: true }, 3);
  host.receive({ type: "replay.seek", id: 4, session: "r1", at: { index: 11 } }, 4);
  drain();
  const frame = replies.find((reply) => reply.type === "replay.frame");
  assert(frame?.type === "replay.frame" && frame.id === 4 && frame.index === 11);
  assertEquals(frame.full, true, "the newer seek still sends the whole board");
  // The next seek with no flag goes back to what differs.
  host.receive({ type: "replay.seek", id: 5, session: "r1", at: { index: 12 } }, 5);
  drain();
  const next = replies.at(-1);
  assert(next?.type === "replay.frame" && next.full === false);
});

Deno.test("replay host: a full flag that is not true or false is refused by name", () => {
  const { host, replies, drain } = manualHost();
  host.receive(open("r1", randomHistory(5).bytes), 1);
  drain();
  replies.length = 0;
  for (const full of ["yes", 1, null, { toString: true }]) {
    host.receive({ type: "replay.seek", id: 9, session: "r1", at: { index: 0 }, full }, 9);
  }
  drain();
  assertEquals(replies.length, 4);
  assert(replies.every((reply) => reply.type === "error" && reply.code === "invalid_message"));
});

Deno.test("replay host: plans a discard on a ready session, and refuses one still opening or not open", () => {
  const { host, replies, drain } = manualHost();
  host.receive(open("r1", randomHistory(BUILD_SLICE * 2).bytes), 1);
  host.receive({ type: "replay.discard", id: 2, session: "r1", thread: "t-1" }, 2);
  drain();
  host.receive({ type: "replay.discard", id: 3, session: "constructor", thread: "t-1" }, 3);
  host.receive({ type: "replay.discard", id: 4, session: "r1", thread: "__proto__" }, 4);
  host.receive({ type: "replay.discard", id: 5, session: "r1", thread: "a b" }, 5);
  const errors = replies.filter((reply): reply is ErrorReply => reply.type === "error");
  assertEquals(errors.map((reply) => reply.id), [2, 3, 5]);
  assert(errors[0]?.message.includes("still opening"));
  assert(errors[1]?.message.includes("is not open"));
  // A prototype word is a well-formed thread id that names no thread: an empty plan.
  const empty = replies.find((reply) => reply.type === "replay.discarded" && reply.id === 4);
  assert(empty?.type === "replay.discarded" && empty.calls.length === 0 && empty.changes === 0);
  host.receive({ type: "replay.discard", id: 6, session: "r1", thread: "t-1" }, 6);
  const plan = replies.at(-1);
  assert(plan?.type === "replay.discarded" && plan.id === 6);
  assert(parseReplayReply(plan).ok, "the plan reads back through the validator");
});

Deno.test("replay host: plans a restore on a ready session, and refuses one still opening, not open or malformed", () => {
  const { host, replies, drain } = manualHost();
  host.receive(open("r1", randomHistory(BUILD_SLICE * 2).bytes), 1);
  host.receive({ type: "replay.restore", id: 2, session: "r1", at: { index: 3 } }, 2);
  drain();
  host.receive({ type: "replay.restore", id: 3, session: "constructor", at: { index: 3 } }, 3);
  host.receive({ type: "replay.restore", id: 4, session: "r1", at: { index: Number.NaN } }, 4);
  host.receive({ type: "replay.restore", id: 5, session: "r1", at: { index: 3, time: 5 } }, 5);
  host.receive({ type: "replay.restore", id: 6, session: "r1" }, 6);
  const errors = replies.filter((reply): reply is ErrorReply => reply.type === "error");
  assertEquals(errors.map((reply) => reply.id), [2, 3, 4, 5, 6]);
  assert(errors[0]?.message.includes("still opening"));
  assert(errors[1]?.message.includes("is not open"));
  host.receive({ type: "replay.restore", id: 7, session: "r1", at: { index: 3 } }, 7);
  const plan = replies.at(-1);
  assert(plan?.type === "replay.restored" && plan.id === 7 && plan.point === 3);
  assert(parseReplayReply(plan).ok, "the plan reads back through the validator");
  // Past the end of the history is moved to its edge, with nothing to do.
  host.receive({ type: "replay.restore", id: 8, session: "r1", at: { index: 1e9 } }, 8);
  const late = replies.at(-1);
  assert(late?.type === "replay.restored" && late.clamped && late.calls.length === 0);
});

Deno.test("replay host: plans an author's undo on a ready session, and refuses one still opening, not open or malformed", () => {
  const { host, replies, drain } = manualHost();
  host.receive(open("r1", randomHistory(BUILD_SLICE * 2).bytes), 1);
  const author = { kind: "agent", name: "Research" };
  host.receive({ type: "replay.undoAuthor", id: 2, session: "r1", author, since: 0 }, 2);
  drain();
  host.receive({ type: "replay.undoAuthor", id: 3, session: "constructor", author, since: 0 }, 3);
  host.receive({ type: "replay.undoAuthor", id: 4, session: "r1", author, since: -1 }, 4);
  host.receive({ type: "replay.undoAuthor", id: 5, session: "r1", author, since: Number.NaN }, 5);
  host.receive(
    {
      type: "replay.undoAuthor",
      id: 6,
      session: "r1",
      author: { kind: "robot", name: "x" },
      since: 0,
    },
    6,
  );
  host.receive({ type: "replay.undoAuthor", id: 7, session: "r1", since: 0 }, 7);
  const errors = replies.filter((reply): reply is ErrorReply => reply.type === "error");
  assertEquals(errors.map((reply) => reply.id), [2, 3, 4, 5, 6, 7]);
  assert(errors[0]?.message.includes("still opening"));
  assert(errors[1]?.message.includes("is not open"));
  host.receive({ type: "replay.undoAuthor", id: 8, session: "r1", author, since: 0 }, 8);
  const plan = replies.at(-1);
  assert(plan?.type === "replay.authorUndone" && plan.id === 8 && plan.point === -1);
  assert(parseReplayReply(plan).ok, "the plan reads back through the validator");
  // A time past the end of the history takes in nothing.
  host.receive(
    { type: "replay.undoAuthor", id: 9, session: "r1", author, since: Date.now() + 1e12 },
    9,
  );
  const late = replies.at(-1);
  assert(late?.type === "replay.authorUndone" && late.clamped && late.calls.length === 0);
  assertEquals(late.span, 0);
});

/**
 * Asks what others changed on a board since `point`, as Sam.
 */
function changed(id: number, state: Uint8Array, point: BoardPoint | null) {
  const self = { kind: "person", name: "Sam" };
  return {
    type: "replay.changed",
    id,
    state,
    point,
    until: null,
    taken: 7,
    self,
    from: 0,
    count: 200,
  };
}

Deno.test("replay host: lists what others changed at once, and opens no session for it", () => {
  const { host, replies, drain } = manualHost();
  const board = Board.create();
  host.receive(changed(1, board.document.exportSnapshot(), null), 1);
  const now = replies.shift();
  assert(now?.type === "replay.changed" && typeof now.answer === "object");
  assertEquals(now.answer.point, { heads: board.document.frontiers(), at: 7 });
  assertEquals(now.answer.rows, []);
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  board.commit("someone else's");
  const bytes = board.document.exportSnapshot();
  // More lists than there may be sessions: none of them is counted as one.
  for (let id = 2; id < MAX_REPLAY_SESSIONS + 4; id++) {
    host.receive(changed(id, bytes, now.answer.point), id);
    const reply = replies.shift();
    assert(reply?.type === "replay.changed" && typeof reply.answer === "object");
    assertEquals(reply.id, id);
    assertEquals(reply.answer.rows.map((row) => row.id), ["block:n1:"]);
    assert(parseReplayReply(reply).ok, "the list reads back through the validator");
  }
  host.receive(open("r1", bytes, 90), 90);
  drain();
  assertEquals(replies.map((reply) => reply.type), ["replay.opened"]);
});

Deno.test("replay host: a list of a point or board it cannot read is refused by name", () => {
  const { host, replies } = manualHost();
  const state = Board.create().document.exportSnapshot();
  host.receive(changed(1, state, { heads: ["5@1"], at: 0 }), 1);
  assertEquals(replies.shift(), { type: "replay.changed", id: 1, answer: "unknown" });
  host.receive(changed(2, new Uint8Array([9, 9, 9]), null), 2);
  host.receive(changed(3, CrdtDocument.create().exportSnapshot(), null), 3);
  host.receive({ ...changed(4, state, null), count: 0 }, 4);
  const errors = replies.filter((reply): reply is ErrorReply => reply.type === "error");
  assertEquals(errors.map((reply) => reply.id), [2, 3, 4]);
  assert(errors[0]?.message.includes("could not be read"));
  assert(errors[1]?.message.includes("not a board"));
  assert(errors[2]?.message.includes("count"));
});
