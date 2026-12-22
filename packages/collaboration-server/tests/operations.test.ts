import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_TEXT } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import {
  addedBlocks,
  applyOperations,
  checkOperations,
  OperationError,
  touchedBlocks,
} from "../module.ts";

/**
 * The person who sends the commands of these tests.
 */
const WRITER = Object.freeze({ kind: "person", name: "Ana" } as const);

function sampleBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 500, h: 500 });
  board.addBlock({ id: "g", kind: "frame", x: 0, y: 0, w: 100, h: 100, parent: "f" });
  board.addBlock({ id: "a", kind: "note", x: 1, y: 1, w: 10, h: 10, text: "hello", parent: "f" });
  board.addBlock({ id: "b", kind: "sticky", x: 2, y: 2, w: 10, h: 10 });
  board.addConnector("c", "a", "b");
  board.commit();
  return board;
}

const code = (attempt: () => void): string => {
  try {
    attempt();
  } catch (error) {
    if (error instanceof OperationError) return error.reason;
    throw error;
  }
  return "applied";
};

Deno.test("ops: a command's edits apply as one change, seeing each other in order", () => {
  const board = sampleBoard();
  const before = board.document.changeCount();
  applyOperations(
    board,
    [
      { action: "add", block: { id: "n", kind: "note", x: 0, y: 0, w: 1, h: 1 } },
      { action: "insert", id: "n", at: 0, text: "abc" },
      { action: "delete", id: "n", at: 1, length: 1 },
      { action: "parent", id: "n", parent: "g" },
      { action: "connect", id: "d", from: "n", to: "a", label: "see" },
      { action: "move", id: "a", x: 5, y: 6 },
    ],
    "note",
    WRITER,
  );
  assertEquals(board.document.changeCount(), before + 1);
  assertEquals(board.block("n")?.text, "ac");
  assertEquals(board.block("n")?.parent, "g");
  assertEquals(board.connectors().get("d")?.label, "see");
  assertEquals([board.block("a")?.x, board.block("a")?.y], [5, 6]);
});

Deno.test("ops: a refused edit leaves the board exactly as it was", () => {
  const board = sampleBoard();
  const before = JSON.stringify([...board.blocks().values()]);
  const version = board.document.version();
  assertEquals(
    code(() =>
      applyOperations(
        board,
        [
          { action: "move", id: "a", x: 9, y: 9 },
          { action: "move", id: "nope", x: 1, y: 1 },
        ],
        "",
        WRITER,
      )
    ),
    "missing",
  );
  assertEquals(JSON.stringify([...board.blocks().values()]), before);
  assert(!board.document.changedSince(version), "nothing was written, not even a revert");
});

Deno.test("ops: each rule is checked, with the edit's number in the message", () => {
  const board = sampleBoard();
  // One command per rule, each paired with the refusal code it must produce. The last two
  // break a rule only because of the edit before them in the same command.
  const cases: [BoardOperation[], string][] = [
    [[{ action: "add", block: { id: "a", kind: "note", x: 0, y: 0, w: 1, h: 1 } }], "exists"],
    [
      [{ action: "add", block: { id: "n", kind: "note", x: 0, y: 0, w: 1, h: 1, parent: "b" } }],
      "invalid",
    ],
    [
      [{ action: "add", block: { id: "n", kind: "note", x: 0, y: 0, w: 1, h: 1, parent: "zz" } }],
      "missing",
    ],
    [
      [{ action: "add", block: { id: "n", kind: "frame", x: 0, y: 0, w: 1, h: 1, parent: "n" } }],
      "invalid",
    ],
    [[{ action: "parent", id: "f", parent: "g" }], "invalid"],
    [[{ action: "parent", id: "f", parent: "f" }], "invalid"],
    [[{ action: "parent", id: "a", parent: "b" }], "invalid"],
    [[{ action: "insert", id: "a", at: 6, text: "x" }], "invalid"],
    [[{ action: "delete", id: "a", at: 3, length: 3 }], "invalid"],
    [[{ action: "connect", id: "c", from: "a", to: "b" }], "exists"],
    [[{ action: "connect", id: "d", from: "a", to: "zz" }], "missing"],
    [[{ action: "disconnect", id: "zz" }], "missing"],
    [[{ action: "remove", id: "a" }, { action: "title", id: "a", title: "x" }], "missing"],
    [[{ action: "disconnect", id: "c" }, { action: "disconnect", id: "c" }], "missing"],
  ];
  for (const [operations, expected] of cases) {
    assertEquals(
      code(() => checkOperations(board, operations, WRITER)),
      expected,
      JSON.stringify(operations),
    );
  }
  const message = (() => {
    try {
      checkOperations(board, [{ action: "move", id: "a", x: 0, y: 0 }, {
        action: "remove",
        id: "zz",
      }], WRITER);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    return "";
  })();
  assert(message.startsWith("edit 2:"), message);
});

Deno.test("ops: text past the board's limit is refused before it is written", () => {
  const board = sampleBoard();
  const big = "x".repeat(100_000);
  const operations: BoardOperation[] = Array.from(
    { length: Math.ceil(MAX_TEXT / big.length) + 1 },
    () => ({
      action: "insert",
      id: "a",
      at: 0,
      text: big,
    }),
  );
  assertEquals(code(() => checkOperations(board, operations, WRITER)), "too_large");
  assertEquals(board.block("a")?.text, "hello");
});

Deno.test("ops: removing a frame takes its contents out, so they count as touched", () => {
  const board = sampleBoard();
  assertEquals([...touchedBlocks(board, [{ action: "remove", id: "f" }])].sort(), ["a", "f", "g"]);
  checkOperations(board, [{ action: "remove", id: "f" }, {
    action: "parent",
    id: "a",
    parent: null,
  }], WRITER);
  assertEquals(
    code(() =>
      checkOperations(board, [{ action: "remove", id: "f" }, {
        action: "parent",
        id: "a",
        parent: "f",
      }], WRITER)
    ),
    "missing",
  );
});

Deno.test("ops: the blocks a command touches, and the ones it adds", () => {
  const board = sampleBoard();
  const operations: BoardOperation[] = [
    { action: "add", block: { id: "n", kind: "note", x: 0, y: 0, w: 1, h: 1, parent: "g" } },
    { action: "move", id: "n", x: 1, y: 1 },
    { action: "parent", id: "a", parent: "g" },
    { action: "connect", id: "d", from: "a", to: "b" },
    { action: "title", id: "b", title: "x" },
  ];
  assertEquals([...touchedBlocks(board, operations)].sort(), ["a", "b", "f", "g"]);
  assertEquals(addedBlocks(operations), ["n"]);
  assertEquals(
    [...touchedBlocks(board, [{ action: "connect", id: "z", from: "a", to: "b" }])],
    [],
    "connectors are never locked",
  );
});

Deno.test("ops: prototype words are ordinary block ids", () => {
  const board = Board.create();
  for (const word of PROTOTYPE_WORDS) {
    applyOperations(
      board,
      [{
        action: "add",
        block: { id: word, kind: "note", x: 0, y: 0, w: 1, h: 1, text: word },
      }],
      "",
      WRITER,
    );
  }
  assertEquals(board.blocks().size, PROTOTYPE_WORDS.length);
  assertEquals(board.block("__proto__")?.text, "__proto__");
  assertEquals(Object.prototype.hasOwnProperty.call({}, "polluted"), false);
});

Deno.test("ops: should the board still refuse an edit, the command is reverted, not half applied", () => {
  const board = sampleBoard();
  const before = JSON.stringify([...board.blocks().values()]);
  // A title the check passes but the board refuses: a lone surrogate slips past checkOperations,
  // which leaves text rules to the protocol, so the board's own check catches it.
  assertThrows(() =>
    applyOperations(
      board,
      [
        { action: "move", id: "a", x: 99, y: 99 },
        { action: "title", id: "a", title: "\uD800" },
      ],
      "",
      WRITER,
    ), OperationError);
  assertEquals(JSON.stringify([...board.blocks().values()]), before);
});
