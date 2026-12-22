/**
 * @module
 * The board actor reads a large board's cards in idle time (#1520, ADR-0348), a short slice at a
 * time on its clock: a board of at least READ_AHEAD_MIN_BLOCKS blocks is read to the end and then
 * left alone, a small one never schedules a timer, closing the actor cancels the slice waiting,
 * the housekeeping tick looks again so a large import another device made is read ahead too, and
 * a command that arrives between two slices finds the same answers as with no reading ahead.
 */
import { assert, assertEquals } from "@std/assert";
import { Board, CrdtDocument } from "@notorious/model";
import type { ServerMessage } from "@notorious/protocol";
import {
  type ActorClient,
  type ActorClock,
  BoardActor,
  READ_AHEAD_MIN_BLOCKS,
  READ_AHEAD_PAUSE_MS,
} from "../module.ts";

/**
 * A clock whose timers wait until the test runs them, and a record of how long each was asked to
 * wait.
 */
function manualClock() {
  const waiting: Array<{ readonly run: () => void; readonly ms: number }> = [];
  const asked: number[] = [];
  let canceled = 0;
  const clock: ActorClock = {
    now: () => 0,
    schedule: (run, ms) => {
      const entry = { run, ms };
      waiting.push(entry);
      asked.push(ms);
      return () => {
        canceled++;
        const at = waiting.indexOf(entry);
        if (at >= 0) waiting.splice(at, 1);
      };
    },
  };
  return {
    clock,
    asked,
    get waiting() {
      return waiting.length;
    },
    get canceled() {
      return canceled;
    },
    // Runs the oldest waiting timer; false when none waits.
    step(): boolean {
      const entry = waiting.shift();
      entry?.run();
      return entry !== undefined;
    },
    // Runs timers until none waits, at most `limit`, and answers how many ran.
    drain(limit = 10_000): number {
      let ran = 0;
      while (ran < limit && this.step()) ran++;
      return ran;
    },
  };
}

/**
 * A board of `count` notes `c0`, `c1`, ... in one committed change.
 */
function boardOf(count: number): Board {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `c${index}`, kind: "note", x: index * 10, y: 0, w: 320, h: 240 });
  }
  board.commit();
  return board;
}

/**
 * A board opened from the bytes of `board`, as a worker opens one.
 */
function openedFrom(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  return Board.open(document);
}

const PERSON: ActorClient = {
  peer: { kind: "person", name: "Ada", session: "s1" },
  send: () => {},
};

Deno.test("read ahead actor: a large board is read to the end in slices on the clock", () => {
  const timers = manualClock();
  const board = openedFrom(boardOf(READ_AHEAD_MIN_BLOCKS + 200));
  const actor = new BoardActor("a", board, { clock: timers.clock });
  assertEquals(timers.waiting, 1);
  assertEquals(timers.asked[0], READ_AHEAD_PAUSE_MS);
  assertEquals(board.keptHandles, 0);
  // Each timer reads a slice and schedules the next until the board is read.
  const ran = timers.drain();
  assert(ran > 3, `${ran} slices`);
  assertEquals(board.readsAhead, false);
  assertEquals(board.keptHandles, board.blockCount);
  assertEquals(timers.waiting, 0);
  actor.close();
});

Deno.test("read ahead actor: a small board schedules nothing", () => {
  const timers = manualClock();
  const board = openedFrom(boardOf(READ_AHEAD_MIN_BLOCKS - 1));
  const actor = new BoardActor("a", board, { clock: timers.clock });
  assertEquals(timers.waiting, 0);
  actor.tick();
  assertEquals(timers.waiting, 0);
  assertEquals(board.keptHandles, 0);
  actor.close();
});

Deno.test("read ahead actor: closing cancels the slice waiting, and the housekeeping tick schedules no more", () => {
  const timers = manualClock();
  const board = openedFrom(boardOf(READ_AHEAD_MIN_BLOCKS));
  const actor = new BoardActor("a", board, { clock: timers.clock });
  assertEquals(timers.waiting, 1);
  actor.close();
  assertEquals(timers.waiting, 0);
  assert(timers.canceled >= 1);
  actor.tick();
  assertEquals(timers.waiting, 0);
  assertEquals(board.keptHandles, 0);
});

Deno.test("read ahead actor: a board read to the end answers the tick's slice at once and schedules no more", () => {
  const timers = manualClock();
  const board = openedFrom(boardOf(READ_AHEAD_MIN_BLOCKS));
  const actor = new BoardActor("a", board, { clock: timers.clock });
  timers.drain();
  assertEquals(board.readsAhead, false);
  actor.tick();
  assertEquals(timers.waiting, 1);
  timers.drain();
  assertEquals(timers.waiting, 0);
  assertEquals(board.keptHandles, board.blockCount);
  actor.close();
});

Deno.test("read ahead actor: the tick reads a board ahead again after a change too large to follow", () => {
  const timers = manualClock();
  const source = boardOf(READ_AHEAD_MIN_BLOCKS);
  const board = openedFrom(source);
  const actor = new BoardActor("a", board, { clock: timers.clock });
  timers.drain();
  const kept = board.keptHandles;
  assertEquals(kept, board.blockCount);
  // Another device adds more cards than a change can be followed block by block.
  const remote = openedFrom(source);
  for (let index = 0; index < 2_100; index++) {
    remote.addBlock({ id: `far${index}`, kind: "note", x: index, y: 900, w: 320, h: 240 });
  }
  remote.commit();
  board.document.import(remote.document.exportSince(board.document.version()));
  actor.tick();
  timers.drain();
  assertEquals(board.keptHandles, board.blockCount);
  assert(board.blockCount > kept);
  actor.close();
});

Deno.test("read ahead actor: a command between two slices finds the answers it would find with none", () => {
  const timers = manualClock();
  const board = openedFrom(boardOf(READ_AHEAD_MIN_BLOCKS));
  const answers: ServerMessage[] = [];
  const actor = new BoardActor("a", board, { clock: timers.clock });
  actor.subscribe({ ...PERSON, send: (message) => void answers.push(message) }, 0);
  // A few slices, then a command, then the rest.
  for (let slice = 0; slice < 4; slice++) timers.step();
  assert(board.keptHandles < board.blockCount);
  // A lock in a card read ahead already and one not yet, then a fold of one the lock refuses.
  actor.run("s1", 1, [{ command: "board.block.lock", input: { ids: ["c3", "c900"] } }], null);
  actor.run("s1", 2, [{ command: "board.block.collapse", input: { ids: ["c500", "c901"] } }], null);
  actor.run("s1", 3, [{ command: "board.block.collapse", input: { ids: ["c3"] } }], null);
  timers.drain();
  assertEquals(answers.filter((message) => message.type === "done").length, 2);
  const refused = answers.find((message) => message.type === "refused");
  assert(refused?.type === "refused" && refused.code === "locked_block", JSON.stringify(refused));
  for (const id of ["c3", "c900"]) assertEquals(board.lockOf(id)?.locked, true, id);
  for (const id of ["c500", "c901"]) assertEquals(board.block(id)?.collapsed, true, id);
  assertEquals(board.block("c3")?.collapsed, false);
  assertEquals(board.lockOf("c4")?.locked, false);
  actor.close();
});
