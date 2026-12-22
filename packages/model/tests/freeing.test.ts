/**
 * Freeing closed boards and documents (#1533): a document frees once and refuses any later use by
 * name; a board frees the block maps it kept and its document, and is never handed a freed map;
 * `freeInTurn` frees one item to a task, in order, logging one that throws and freeing the rest.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { DisposedError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  Board,
  CrdtDocument,
  type Freeable,
  freeInTurn,
  generateBoard,
  waitingFrees,
} from "../module.ts";

/**
 * Waits until every item handed to `freeInTurn` is freed.
 */
async function drained(): Promise<void> {
  for (let wait = 0; wait < 1_000 && waitingFrees() > 0; wait += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  await new Promise((resolve) => setTimeout(resolve, 1));
}

Deno.test("freeing: a document frees once, and a use after is refused by name", () => {
  const document = CrdtDocument.create();
  document.commit();
  assertEquals(document.freed, false);
  document.free();
  document.free();
  assert(document.freed);
  assertThrows(() => document.version(), DisposedError);
  assertThrows(() => document.exportSince(null), DisposedError);
});

Deno.test("freeing: a board frees the maps it read ahead and its document", () => {
  const board = generateBoard({ blocks: 200, seed: 3 });
  while (board.readAhead(50)) {
    // Reads every block ahead, as the board actor does in idle time.
  }
  board.free();
  assert(board.document.freed);
  assertThrows(() => board.document.version(), DisposedError);
  // Freeing again changes nothing.
  board.free();
});

Deno.test("freeing: items are freed one to a task, in the order handed", async () => {
  const freed: number[] = [];
  for (let index = 0; index < 5; index += 1) freeInTurn({ free: () => freed.push(index) });
  assertEquals(freed, [], "nothing is freed in the task that hands it over");
  // One task later, only the first is freed.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(freed.length < 5, "they are not all freed in one task");
  await drained();
  assertEquals(freed, [0, 1, 2, 3, 4]);
});

Deno.test("freeing: one that throws is logged and the rest are freed", async () => {
  const logged: string[] = [];
  const unroute = routeErrorLog((line) => logged.push(line));
  const freed: string[] = [];
  try {
    const broken: Freeable = {
      free: () => {
        throw new RangeError("a broken free");
      },
    };
    freeInTurn({ free: () => freed.push("first") });
    freeInTurn(broken);
    freeInTurn({ free: () => freed.push("last") });
    await drained();
  } finally {
    unroute();
  }
  assertEquals(freed, ["first", "last"]);
  assert(logged.some((line) => line.includes("a broken free")));
});

Deno.test("freeing: closed boards handed over all at once are each freed in turn", async () => {
  const state = generateBoard({ blocks: 100, seed: 5 }).document.exportSnapshot();
  const boards = Array.from({ length: 20 }, () => {
    const document = CrdtDocument.create();
    document.import(state);
    return Board.open(document);
  });
  for (const board of boards) freeInTurn(board);
  assert(boards.every((board) => !board.document.freed), "none is freed in the closing task");
  await drained();
  assert(boards.every((board) => board.document.freed));
});
