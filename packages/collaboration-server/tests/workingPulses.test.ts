/**
 * @module
 * The board worker's long loops pulse (#1436): planning a run, checking and applying its edits,
 * reading what its undo expects and reading every block for the board's summary each say the
 * worker is working once they have run for PULSE_MS, so its supervisor never takes a worker
 * applying 10,000 calls for silent. A run of a few edits says nothing. Hostile: a run refused
 * part way still pulses only while it works, and leaves the board as it was.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import { type CommandCall, PULSE_MS, sendPulsesTo, type WorkingNotice } from "@notorious/protocol";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { applyOperations } from "../src/applyOperations.ts";
import { OperationError } from "../src/operationBlocks.ts";
import { planRun } from "../src/run.ts";
import { expectationsOf } from "../src/undoExpectations.ts";
import { summarize } from "../src/boardSummary.ts";

const PERSON = { kind: "person" as const, name: "Sam" };

/**
 * How many blocks the board holds: enough loop turns for several pulses on a clock that moves
 * a millisecond per read.
 */
const MANY = 2 * PULSE_MS;

/**
 * Counts the working notices `run` sends, on a clock that moves a millisecond each time a
 * pulse reads it, as a loop doing a millisecond of work per turn.
 */
function noticesOf(run: () => void): number {
  const posted: WorkingNotice[] = [];
  let now = 0;
  sendPulsesTo((notice) => posted.push(notice), () => (now += 1));
  try {
    run();
  } finally {
    sendPulsesTo(null);
  }
  return posted.length;
}

/**
 * The calls that add `count` stickies, ten to a row.
 */
function addCalls(count: number): CommandCall[] {
  return Array.from({ length: count }, (_, index) => ({
    command: "board.block.add",
    input: {
      block: { id: `s${index}`, kind: "sticky", x: (index % 10) * 120, y: 0, w: 100, h: 100 },
    },
  }));
}

/**
 * The calls that move each of `count` stickies down by `dy`.
 */
function moveCalls(count: number, dy: number): CommandCall[] {
  return Array.from({ length: count }, (_, index) => ({
    command: "board.block.move",
    input: { id: `s${index}`, x: (index % 10) * 120, y: dy },
  }));
}

/**
 * Runs `calls` on `board` as the person, as the board actor does, and answers the undo's edits.
 */
function runCalls(board: Board, calls: readonly CommandCall[], step: number) {
  const operations = planRun(createRegistry(), board, calls);
  return applyOperations(board, operations, writeCommitMessage(PERSON, null, null, step), PERSON);
}

/**
 * A board holding MANY stickies, made with no pulses counted.
 */
function boardOfMany(): Board {
  const board = Board.create();
  runCalls(board, addCalls(MANY), 1);
  return board;
}

Deno.test("pulses: planning a run of many calls says the worker is working", () => {
  const board = boardOfMany();
  const calls = moveCalls(MANY, 50);
  assert(noticesOf(() => planRun(createRegistry(), board, calls)) >= 1);
});

Deno.test("pulses: checking and applying many edits says the worker is working", () => {
  const board = boardOfMany();
  const operations = planRun(createRegistry(), board, moveCalls(MANY, 50));
  const message = writeCommitMessage(PERSON, null, null, 2);
  assert(noticesOf(() => applyOperations(board, operations, message, PERSON)) >= 2);
  assertEquals(board.blocks().get("s7")?.y, 50);
});

Deno.test("pulses: reading what an undo of many edits expects says the worker is working", () => {
  const board = boardOfMany();
  const inverse = runCalls(board, moveCalls(MANY, 50), 2);
  assert(noticesOf(() => expectationsOf(board, inverse)) >= 1);
});

Deno.test("pulses: reading every block for the board's summary says the worker is working", () => {
  const board = boardOfMany();
  assert(noticesOf(() => summarize(board.blocks().values(), null)) >= 2);
});

Deno.test("pulses: a run of a few edits says nothing", () => {
  const board = boardOfMany();
  assertEquals(noticesOf(() => runCalls(board, moveCalls(3, 50), 2)), 0);
});

Deno.test("hostile: a run refused at its last call pulses while it plans, and changes nothing", () => {
  const board = boardOfMany();
  const calls = moveCalls(MANY, 50);
  calls.push({ command: "board.block.move", input: { id: "__proto__", x: 0, y: 0 } });
  let refused: unknown = null;
  const notices = noticesOf(() => {
    try {
      runCalls(board, calls, 2);
    } catch (error) {
      if (!(error instanceof OperationError)) throw error;
      refused = error;
    }
  });
  assert(refused instanceof OperationError, "the run is refused");
  assert(notices >= 1);
  assertEquals(board.blocks().get("s7")?.y, 0);
});
