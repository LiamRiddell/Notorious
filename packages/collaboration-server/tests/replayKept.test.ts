/**
 * Read histories kept between sessions (replayHost.ts, ADR-0143): a session that closes leaves
 * its board's read history with the worker, so the next session on that board reads only the
 * changes made since and answers exactly what a session read afresh answers. At most
 * KEPT_HISTORIES boards are kept; a history that did not only grow is read afresh; broken bytes
 * are refused and drop what was kept.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { ErrorReply, ReplayReply } from "@notorious/protocol";
import { Board, CrdtDocument } from "@notorious/model";
import { BUILD_SLICE, KEPT_HISTORIES, ReplayHost } from "../module.ts";
import { randomHistory } from "./replayFixture.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * A host whose later turns run only when drained.
 */
function manualHost() {
  const replies: (ReplayReply | ErrorReply)[] = [];
  const queue: (() => void)[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => queue.push(work));
  // Runs every waiting turn, and answers how many there were.
  const drain = () => {
    let turns = 0;
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      next();
      turns++;
    }
    return turns;
  };
  return { host, replies, drain };
}

let nextId = 1;

/**
 * Opens session `session` on `state`, reads it through, and answers the reply and how many
 * turns reading took.
 */
function openOn(
  setup: ReturnType<typeof manualHost>,
  session: string,
  state: Uint8Array,
  board = BOARD,
) {
  setup.replies.length = 0;
  setup.host.receive({ type: "replay.open", id: nextId++, session, board, state }, null);
  const turns = setup.drain();
  return { reply: setup.replies.shift(), turns };
}

/**
 * Closes session `session`.
 */
function close(setup: ReturnType<typeof manualHost>, session: string): void {
  setup.host.receive({ type: "replay.close", id: nextId++, session }, null);
  setup.replies.length = 0;
}

/**
 * What a session answers: its whole timeline and a whole frame at each of `points`.
 */
function answersOf(setup: ReturnType<typeof manualHost>, session: string, points: number[]) {
  setup.replies.length = 0;
  const id = nextId++;
  setup.host.receive(
    { type: "replay.timeline", id, session, from: 0, limit: 10_000, author: null, thread: null },
    null,
  );
  for (const index of points) {
    setup.host.receive(
      { type: "replay.seek", id: nextId++, session, at: { index }, full: true },
      null,
    );
    setup.drain();
  }
  // Request ids differ between sessions, so they are left out of the comparison.
  return setup.replies.map((reply) => ({ ...reply, id: 0, session: "" }));
}

Deno.test("kept history: the next session reads only the new changes and answers the same", () => {
  const history = randomHistory(BUILD_SLICE * 3);
  const setup = manualHost();
  const first = openOn(setup, "r1", history.bytes);
  assert(first.reply?.type === "replay.opened");
  close(setup, "r1");
  assertEquals(setup.host.keptBoards, [BOARD]);
  // The board grows by a few changes, then History opens again.
  for (let step = 0; step < 5; step++) {
    history.board.moveBlock([...history.board.blocks().keys()][0] ?? "", step, step);
    history.board.commit(`later ${step}`);
  }
  const grown = history.board.document.exportSnapshot();
  const again = openOn(setup, "r2", grown);
  assert(again.reply?.type === "replay.opened");
  assertEquals(again.reply.changes, first.reply.changes + 5);
  assertEquals(again.turns, 0, "the few new changes are read in the first turn");
  assertEquals(setup.host.keptBoards, [], "taken by the open session");
  const fresh = manualHost();
  openOn(fresh, "f1", grown);
  const points = [-1, 0, 7, first.reply.changes - 1, again.reply.changes - 1];
  assertEquals(answersOf(setup, "r2", points), answersOf(fresh, "f1", points));
});

Deno.test("kept history: at most KEPT_HISTORIES boards, the least recently closed let go", () => {
  const setup = manualHost();
  const boards = Array.from(
    { length: KEPT_HISTORIES + 2 },
    (_, index) => `01JB8Q00000000000000000BE${index}`,
  );
  for (const [index, board] of boards.entries()) {
    openOn(setup, `r${index}`, randomHistory(10, index + 1).bytes, board);
    close(setup, `r${index}`);
  }
  assertEquals(setup.host.keptBoards, boards.slice(-KEPT_HISTORIES));
  // Two sessions on one board keep one history, the last closed.
  const twice = randomHistory(10, 99).bytes;
  openOn(setup, "a", twice);
  openOn(setup, "b", twice);
  close(setup, "a");
  close(setup, "b");
  assertEquals(setup.host.keptBoards.filter((board) => board === BOARD).length, 1);
});

Deno.test("kept history: a history that did not only grow is read afresh, and still right", () => {
  // A second device's change, made early, sorts before changes the first session read.
  const history = randomHistory(30);
  const document = CrdtDocument.create();
  document.import(randomHistory(1).bytes);
  const setup = manualHost();
  openOn(setup, "r1", history.bytes);
  close(setup, "r1");
  const other = Board.open(document);
  other.addBlock({ id: "elsewhere", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  other.commit("from the other device");
  history.board.document.import(other.document.exportSince(null));
  const merged = history.board.document.exportSnapshot();
  const again = openOn(setup, "r2", merged);
  assert(again.reply?.type === "replay.opened");
  const fresh = manualHost();
  const expected = openOn(fresh, "f1", merged);
  assert(expected.reply?.type === "replay.opened");
  assertEquals(again.reply.changes, expected.reply.changes);
  const last = expected.reply.changes - 1;
  assertEquals(answersOf(setup, "r2", [0, last]), answersOf(fresh, "f1", [0, last]));
});

Deno.test("hostile: broken bytes for a kept board are refused and what was kept goes", () => {
  const setup = manualHost();
  openOn(setup, "r1", randomHistory(10).bytes);
  close(setup, "r1");
  for (const state of [new Uint8Array([1, 2, 3]), new Uint8Array(0)]) {
    const refused = openOn(setup, `bad${state.length}`, state);
    assert(refused.reply?.type === "error", JSON.stringify(refused.reply));
  }
  assertEquals(setup.host.keptBoards, []);
  assertEquals(setup.host.size, 0);
  // A session closed while it takes a kept history up keeps nothing half read.
  openOn(setup, "r2", randomHistory(BUILD_SLICE * 2).bytes);
  close(setup, "r2");
  setup.host.receive(
    {
      type: "replay.open",
      id: nextId++,
      session: "r3",
      board: BOARD,
      state: randomHistory(BUILD_SLICE * 4).bytes,
    },
    null,
  );
  close(setup, "r3");
  setup.drain();
  assertEquals(setup.host.keptBoards, []);
});

Deno.test("hostile: board names that are prototype words are kept as plain keys", () => {
  const setup = manualHost();
  for (const [index, word] of PROTOTYPE_WORDS.entries()) {
    const reply = openOn(setup, `p${index}`, randomHistory(3).bytes, word);
    // A board name the protocol refuses is answered with an error, never a crash.
    if (reply.reply?.type !== "replay.opened") continue;
    close(setup, `p${index}`);
  }
  assert(setup.host.keptBoards.length <= KEPT_HISTORIES);
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "reader"), false);
});
