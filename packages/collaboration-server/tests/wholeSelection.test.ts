/**
 * @module
 * A gesture on a whole selection through the board actor (#1324): the page sends one call per
 * block for a drag, a nudge, a delete and a resize, and a selection of 10,000 blocks (the board
 * the budgets name) lands as one change and one undo step, its redo making it again. Boundary:
 * 501 blocks, the first past the old limit of 500 calls; 30,000 calls, the most a run holds; and
 * one call past it, refused whole. Hostile: a missing id, a prototype word or a look-alike letter
 * among 10,000 calls refuses the whole run, naming the call or its edit, with nothing changed. The paths
 * people take: another writer moves one of the blocks between the drag and its undo, which keeps
 * their move; a delete of blocks that hold comment pins keeps each pin where it was drawn.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { MAX_RUN_OPERATIONS, type ServerMessage } from "@notorious/protocol";
import { type ActorClient, BoardActor, EDITING_IDLE_MS } from "../module.ts";

/**
 * How many blocks the whole board holds: the board the budgets name.
 */
const WHOLE = 10_000;

/**
 * The id of the `index`-th sticky.
 */
function idOf(index: number): string {
  return `s${index}`;
}

/**
 * Where the `index`-th sticky starts: a hundred to a row, 120 units apart.
 */
function startOf(index: number): { readonly x: number; readonly y: number } {
  return { x: (index % 100) * 120, y: Math.floor(index / 100) * 120 };
}

/**
 * A board holding `count` stickies of 100 by 100 at their starting places, made directly, so no
 * writer holds an editing lock on any of them.
 */
function boardOf(count: number): Board {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: idOf(index), kind: "sticky", ...startOf(index), w: 100, h: 100 });
  }
  board.commit("the stickies");
  return board;
}

/**
 * A connection to the actor that keeps the answers it is sent.
 */
function client(session: string, name: string, answers: ServerMessage[]): ActorClient {
  return { peer: { kind: "person", name, session }, send: (message) => void answers.push(message) };
}

/**
 * An actor over `board` whose timers never fire, with Ana (s0) and Ben (s1) on it.
 */
function actorOver(board: Board) {
  const time = { now: 0 };
  const actor = new BoardActor("board", board, {
    clock: { now: () => time.now, schedule: () => () => {} },
  });
  const ana: ServerMessage[] = [];
  const ben: ServerMessage[] = [];
  actor.subscribe(client("s0", "Ana", ana), 0);
  actor.subscribe(client("s1", "Ben", ben), 0);
  return { actor, ana, ben, time };
}

/**
 * The moves a drag of the first `count` stickies by `dx`, `dy` sends: one per block.
 */
function dragCalls(count: number, dx: number, dy: number) {
  return Array.from({ length: count }, (_, index) => {
    const start = startOf(index);
    return {
      command: "board.block.move",
      input: { id: idOf(index), x: start.x + dx, y: start.y + dy },
    };
  });
}

/**
 * The writer's undo depth the last answer names, or undefined for an answer without one.
 */
function undoDepth(answers: readonly ServerMessage[]): number | undefined {
  const last = answers.at(-1);
  return last?.type === "done" || last?.type === "refused" ? last.history?.undo : undefined;
}

/**
 * How many of the first `count` stickies sit `dx`, `dy` from where they started.
 */
function movedBy(board: Board, count: number, dx: number, dy: number): number {
  let moved = 0;
  for (let index = 0; index < count; index++) {
    const place = board.placeOf(idOf(index));
    const start = startOf(index);
    if (place?.x === start.x + dx && place.y === start.y + dy) moved++;
  }
  return moved;
}

/**
 * Drags the first `count` stickies of a whole board, then undoes and redoes it, checking that
 * each is one change and one step.
 */
function dragUndoRedo(count: number): void {
  const board = boardOf(WHOLE);
  const { actor, ana } = actorOver(board);
  const before = board.document.version();
  actor.run("s0", 1, dragCalls(count, 37, -12), null);
  assertEquals(ana.at(-1)?.type, "done", JSON.stringify(ana.at(-1)));
  assertEquals(undoDepth(ana), 1, "one undo step");
  assertEquals(movedBy(board, count, 37, -12), count);
  assertEquals(movedBy(board, WHOLE, 0, 0), WHOLE - count, "the rest stay");
  assert(board.document.version() !== before);
  actor.history("s0", 2, "undo");
  assertEquals(ana.at(-1)?.type, "done");
  assertEquals(undoDepth(ana), 0, "the one step took it all back");
  assertEquals(movedBy(board, WHOLE, 0, 0), WHOLE);
  actor.history("s0", 3, "redo");
  assertEquals(movedBy(board, count, 37, -12), count);
  actor.close();
}

Deno.test("whole selection: a drag of 501 blocks, one move each, is one change and one undo", () => {
  dragUndoRedo(501);
});

Deno.test("whole selection: a drag of 10,000 blocks is one change, one undo and one redo", () => {
  dragUndoRedo(WHOLE);
});

Deno.test("whole selection: a resize of 10,000 blocks, 30,000 calls, is one change and one undo", () => {
  const board = boardOf(WHOLE);
  const { actor, ana } = actorOver(board);
  // A resize of a selection moves, sizes and sets the type size of every sticky, as the page
  // sends it for a sticky with a fixed size: three calls a block, the most a run holds.
  const calls = Array.from({ length: WHOLE }, (_, index) => {
    const id = idOf(index);
    const start = startOf(index);
    return [
      { command: "board.block.style", input: { ids: [id], patch: { fontSize: 24 } } },
      { command: "board.block.move", input: { id, x: start.x * 2, y: start.y * 2 } },
      { command: "board.block.resize", input: { id, w: 200, h: 200 } },
    ];
  }).flat();
  assertEquals(calls.length, MAX_RUN_OPERATIONS);
  actor.run("s0", 1, calls, null);
  assertEquals(ana.at(-1)?.type, "done", JSON.stringify(ana.at(-1)));
  const last = board.block(idOf(WHOLE - 1));
  assertEquals([last?.w, last?.h, last?.style.fontSize], [200, 200, 24]);
  assertEquals(board.placeOf(idOf(WHOLE - 1)), { x: 99 * 240, y: 99 * 240 });
  actor.history("s0", 2, "undo");
  assertEquals([undoDepth(ana), ana.at(-1)?.type], [0, "done"]);
  const back = board.block(idOf(WHOLE - 1));
  assertEquals([back?.w, back?.h, back?.style.fontSize], [100, 100, undefined]);
  assertEquals(movedBy(board, WHOLE, 0, 0), WHOLE);
  actor.close();
});

Deno.test("whole selection: deleting 10,000 blocks is one change, and one undo brings every one back", () => {
  const board = boardOf(WHOLE);
  const { actor, ana } = actorOver(board);
  const calls = Array.from({ length: WHOLE }, (_, index) => ({
    command: "board.block.remove",
    input: { id: idOf(index) },
  }));
  actor.run("s0", 1, calls, null);
  assertEquals(ana.at(-1)?.type, "done", JSON.stringify(ana.at(-1)));
  assertEquals([board.blockCount, undoDepth(ana)], [0, 1]);
  actor.history("s0", 2, "undo");
  assertEquals(ana.at(-1)?.type, "done");
  assertEquals([board.blockCount, undoDepth(ana)], [WHOLE, 0]);
  assertEquals(movedBy(board, WHOLE, 0, 0), WHOLE);
  actor.close();
});

Deno.test("whole selection: a delete keeps each comment pin of the blocks it takes where it was drawn", () => {
  const board = boardOf(2_000);
  const author = { kind: "person", name: "Ana" } as const;
  for (let thread = 0; thread < 50; thread++) {
    const block = idOf(thread * 40);
    const message = { id: `m${thread}`, text: "Look here", mentions: [] };
    board.addComment(`t${thread}`, { type: "block", block, x: 0.5, y: 0.5 }, message, author, 1);
  }
  board.commit("the pins");
  const { actor, ana } = actorOver(board);
  const calls = Array.from({ length: 2_000 }, (_, index) => ({
    command: "board.block.remove",
    input: { id: idOf(index) },
  }));
  actor.run("s0", 1, calls, null);
  assertEquals(ana.at(-1)?.type, "done", JSON.stringify(ana.at(-1)));
  // Each pin stays where its block drew it, its middle, now with nothing under it.
  for (let thread = 0; thread < 50; thread++) {
    const anchor = board.comment(`t${thread}`)?.anchor;
    const start = startOf(thread * 40);
    assertEquals(anchor?.type === "block" ? anchor.at : null, { x: start.x + 50, y: start.y + 50 });
  }
  actor.close();
});

Deno.test("whole selection: one call past what a run holds is refused whole, the board unchanged", () => {
  const board = boardOf(WHOLE);
  const { actor, ana } = actorOver(board);
  const calls = [...dragCalls(WHOLE, 5, 5), ...dragCalls(WHOLE, 6, 6), ...dragCalls(WHOLE, 7, 7)];
  calls.push({ command: "board.block.move", input: { id: idOf(0), x: 1, y: 1 } });
  assertEquals(calls.length, MAX_RUN_OPERATIONS + 1);
  actor.run("s0", 1, calls, null);
  const answer = ana.at(-1);
  assertEquals(answer?.type === "refused" ? answer.code : answer?.type, "too_large");
  assertEquals(movedBy(board, WHOLE, 0, 0), WHOLE);
  assertEquals(undoDepth(ana), 0, "no step to undo");
  actor.close();
});

Deno.test("hostile: one bad id among 10,000 moves refuses the whole drag, naming the call", async () => {
  const board = boardOf(WHOLE);
  const { actor, ana } = actorOver(board);
  // A Cyrillic "s" looks like the Latin one; the board holds no such block.
  const lookAlike = `${String.fromCodePoint(0x455)}1`;
  await expectPrototypeUntouched(() => refuseEach(actor, ana, board, lookAlike));
  actor.close();
});

/**
 * Sends a drag of the whole board with one bad id as its last call, for each bad id, and checks
 * that each is refused whole by the place of the call and leaves every block where it was.
 */
function refuseEach(
  actor: BoardActor,
  ana: readonly ServerMessage[],
  board: Board,
  lookAlike: string,
): void {
  for (const bad of [...PROTOTYPE_WORDS, "gone", lookAlike, "", "s1​"]) {
    const calls = dragCalls(WHOLE, 3, 3);
    calls[WHOLE - 1] = { command: "board.block.move", input: { id: bad, x: 0, y: 0 } };
    actor.run("s0", 1, calls, null);
    const answer = ana.at(-1);
    assertEquals(answer?.type, "refused", bad);
    // Named by its place in the run: a malformed id as the call, a well-formed one as its edit.
    const named = answer?.type === "refused" ? answer.message : "";
    assert(/^(?:command|edit) 10000: /.test(named), `${bad}: ${named}`);
    assertEquals(movedBy(board, WHOLE, 0, 0), WHOLE, bad);
  }
}

Deno.test("whole selection: an undo of a drag keeps the move another writer made since", () => {
  const board = boardOf(WHOLE);
  const { actor, ana, ben, time } = actorOver(board);
  actor.run("s0", 1, dragCalls(WHOLE, 40, 0), null);
  assertEquals(ana.at(-1)?.type, "done");
  // Ana pauses, so her editing locks lapse, and Ben moves one of the blocks she dragged.
  time.now += EDITING_IDLE_MS + 1;
  actor.run(
    "s1",
    1,
    [{ command: "board.block.move", input: { id: idOf(7), x: -500, y: -500 } }],
    null,
  );
  assertEquals(ben.at(-1)?.type, "done", JSON.stringify(ben.at(-1)));
  actor.history("s0", 2, "undo");
  assertEquals(ana.at(-1)?.type, "done", JSON.stringify(ana.at(-1)));
  assertEquals(movedBy(board, WHOLE, 0, 0), WHOLE - 1);
  assertEquals(board.placeOf(idOf(7)), { x: -500, y: -500 });
  actor.close();
});
