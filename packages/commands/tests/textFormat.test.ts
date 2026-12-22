/**
 * @module
 * The rich text commands (#170, ADR-0121): `board.text.format` and `board.text.list` read their
 * input, refuse an empty, reversed or out-of-range run, an unknown or prototype-named mark and a
 * value the mark does not hold, and plan one edit; each edit's inverse puts back the marks and
 * lines that were, and a deletion's puts back its text with exactly its own marks.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError, inverseOf } from "../module.ts";

const registry = createRegistry();

/**
 * A board with a sticky saying "hello world", a text block of three lines and a note.
 */
function sample(): Board {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "hello world" });
  board.addBlock({ id: "t1", kind: "textBlock", x: 0, y: 300, w: 180, h: 42, text: "a\nb\nc" });
  board.addBlock({ id: "n1", kind: "note", x: 400, y: 0, w: 320, h: 180, text: "1 + 2" });
  return board;
}

/**
 * The edits a command plans for `input` on `board`.
 */
function plan(name: string, input: unknown, board: Board): readonly BoardOperation[] {
  const command = registry.edit(name);
  assert(command !== undefined, name);
  return command.plan(command.input.read(input, "input"), board, { board: null });
}

/**
 * Applies one edit of the kinds these tests make, through the board's own methods.
 */
function apply(board: Board, operation: BoardOperation): void {
  // One board method for each kind of edit, as the board actor applies them.
  switch (operation.action) {
    case "mark":
      return board.markText(
        operation.id,
        operation.from,
        operation.to,
        operation.mark,
        operation.value,
      );
    case "list":
      return board.setList(
        operation.id,
        operation.from,
        operation.to,
        operation.list,
        operation.indent,
      );
    case "insert":
      return board.insertText(operation.id, operation.at, operation.text, {
        ...(operation.marks === undefined ? {} : { marks: operation.marks }),
        ...(operation.lines === undefined ? {} : { lines: operation.lines }),
      });
    case "delete":
      return board.deleteText(operation.id, operation.at, operation.length);
    case "remove":
      return board.removeBlock(operation.id);
    case "add":
      return board.addBlock(operation.block);
    default:
      throw new Error(`not applied in these tests: ${operation.action}`);
  }
}

/**
 * Applies `operations` with their inverses read one by one, then the inverses, last first.
 */
function roundTrip(board: Board, operations: readonly BoardOperation[]): void {
  const inverses: BoardOperation[][] = [];
  for (const operation of operations) {
    inverses.push(inverseOf(board, operation));
    apply(board, operation);
  }
  for (const inverse of inverses.reverse()) {
    for (const operation of inverse) apply(board, operation);
  }
}

/**
 * The code a plan was refused with.
 */
function refusedWith(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof CommandError) return error.reason;
    if (error instanceof InputError) return "input";
    throw error;
  }
  return "planned";
}

Deno.test("text format: one edit for one mark, its value stored one way", () => {
  const board = sample();
  assertEquals(
    plan("board.text.format", { id: "s1", from: 6, to: 11, mark: "bold", value: true }, board),
    [
      { action: "mark", id: "s1", from: 6, to: 11, mark: "bold", value: true },
    ],
  );
  assertEquals(
    plan("board.text.format", { id: "s1", from: 0, to: 5, mark: "bold", value: false }, board),
    [
      { action: "mark", id: "s1", from: 0, to: 5, mark: "bold", value: null },
    ],
  );
  assertEquals(
    plan(
      "board.text.format",
      { id: "s1", from: 0, to: 5, mark: "link", value: " example.com " },
      board,
    ),
    [{ action: "mark", id: "s1", from: 0, to: 5, mark: "link", value: "https://example.com" }],
  );
});

Deno.test("text format: empty, reversed or hostile input is refused before any edit", () => {
  const board = sample();
  const format = (input: Record<string, unknown>) => () =>
    plan(
      "board.text.format",
      { id: "s1", from: 0, to: 5, mark: "bold", value: true, ...input },
      board,
    );
  assertEquals(refusedWith(format({ from: 3, to: 3 })), "invalid");
  assertEquals(refusedWith(format({ from: 5, to: 2 })), "invalid");
  assertEquals(refusedWith(format({ from: -1 })), "input");
  assertEquals(refusedWith(format({ to: 1.5 })), "input");
  for (const mark of [...PROTOTYPE_WORDS, "Bold", "list", ""]) {
    assertEquals(refusedWith(format({ mark })), "input", mark);
  }
  assertEquals(refusedWith(format({ value: "yes" })), "invalid");
  assertEquals(refusedWith(format({ mark: "link", value: true })), "invalid");
  assertEquals(refusedWith(format({ mark: "link", value: "JaVaScRiPt:alert(1)" })), "invalid");
  assertEquals(
    refusedWith(format({ mark: "link", value: `https://x.y/${"a".repeat(10_000)}` })),
    "input",
  );
  assertEquals(
    refusedWith(format({ id: "t1", mark: "color", value: "#fff;background:url(x)" })),
    "invalid",
  );
  assertEquals(refusedWith(format({ id: "t1", mark: "color", value: "__proto__" })), "invalid");
  assertEquals(refusedWith(format({ mark: "color", value: "red" })), "bad_block");
  assertEquals(refusedWith(format({ id: "n1" })), "bad_block");
  assertEquals(refusedWith(format({ extra: 1 })), "input");
  // A run past the end of the text is the board's to refuse: typing in the same run may come first.
  assertEquals(refusedWith(format({ to: 99 })), "planned");
  assertThrows(() => sample().markText("s1", 0, 99, "bold", true));
});

Deno.test("text list: lines of a text block only, the run read whole", () => {
  const board = sample();
  assertEquals(plan("board.text.list", { id: "t1", from: 0, to: 2, list: "bullet" }, board), [
    { action: "list", id: "t1", from: 0, to: 2, list: "bullet" },
  ]);
  assertEquals(
    plan("board.text.list", { id: "t1", from: 2, to: 2, list: null, indent: 0 }, board),
    [
      { action: "list", id: "t1", from: 2, to: 2, list: null, indent: 0 },
    ],
  );
  const list = (input: Record<string, unknown>) => () =>
    plan("board.text.list", { id: "t1", from: 0, to: 0, list: "bullet", ...input }, board);
  assertEquals(refusedWith(list({ id: "s1" })), "bad_block");
  assertEquals(refusedWith(list({ id: "n1" })), "bad_block");
  assertEquals(refusedWith(list({ from: 3, to: 1 })), "invalid");
  assertEquals(refusedWith(list({ indent: 5 })), "input");
  assertEquals(refusedWith(list({ list: "__proto__" })), "input");
});

Deno.test("text inverse: a mark's undo puts back each stretch as it was", () => {
  const board = sample();
  board.markText("s1", 0, 4, "bold", true);
  const before = board.block("s1")?.marks;
  roundTrip(board, [
    { action: "mark", id: "s1", from: 2, to: 9, mark: "bold", value: true },
    { action: "mark", id: "s1", from: 0, to: 11, mark: "bold", value: null },
  ]);
  assertEquals(board.block("s1")?.marks, before);
});

Deno.test("text inverse: a list's undo puts back each line's own list and indent", () => {
  const board = sample();
  board.setList("t1", 2, 2, "ordered", 3);
  const before = board.block("t1")?.lines;
  roundTrip(board, [{ action: "list", id: "t1", from: 0, to: 4, list: "bullet", indent: 1 }]);
  assertEquals(board.block("t1")?.lines, before);
  assertEquals(inverseOf(board, { action: "list", id: "t1", from: 0, to: 4, list: null }), [
    { action: "list", id: "t1", from: 0, to: 0, list: null, indent: 0 },
    { action: "list", id: "t1", from: 2, to: 2, list: "ordered", indent: 3 },
    { action: "list", id: "t1", from: 4, to: 4, list: null, indent: 0 },
  ]);
});

Deno.test("text inverse: deleted text comes back with exactly its own marks and lines", () => {
  const board = sample();
  board.markText("s1", 6, 11, "italic", true);
  board.markText("s1", 0, 3, "bold", true);
  board.setList("t1", 2, 4, "bullet");
  const sticky = board.block("s1");
  const text = board.block("t1");
  // Plain text deleted between bold and italic does not come back bold.
  roundTrip(board, [{ action: "delete", id: "s1", at: 3, length: 3 }]);
  roundTrip(board, [{ action: "delete", id: "s1", at: 0, length: 11 }]);
  roundTrip(board, [{ action: "delete", id: "t1", at: 0, length: 5 }]);
  assertEquals(board.block("s1"), sticky);
  assertEquals(board.block("t1")?.lines, text?.lines);
  // A note's text has no marks, so its undo carries none.
  assertEquals(inverseOf(board, { action: "delete", id: "n1", at: 0, length: 1 }), [
    { action: "insert", id: "n1", at: 0, text: "1" },
  ]);
});

Deno.test("text inverse: a removed block comes back with its marks and lines", () => {
  const board = sample();
  board.markText("t1", 0, 1, "highlight", "yellow");
  board.setList("t1", 0, 4, "ordered");
  const before = board.block("t1");
  roundTrip(board, [{ action: "remove", id: "t1" }]);
  assertEquals(board.block("t1")?.marks, before?.marks);
  assertEquals(board.block("t1")?.lines, before?.lines);
});

Deno.test("blocks format: the whole text of each block that takes the mark, the rest left out", () => {
  const board = sample();
  // An empty sticky and a locked one beside the sample's sticky, text block and note.
  board.addBlock({ id: "e1", kind: "sticky", x: 0, y: 600, w: 200, h: 200 });
  board.addBlock({ id: "l1", kind: "sticky", x: 0, y: 900, w: 200, h: 200, text: "kept" });
  board.setLocked("l1", true, { kind: "person", name: "Ana" });
  const format = (input: Record<string, unknown>) =>
    plan("board.blocks.format", {
      ids: ["s1", "t1", "n1", "e1", "l1"],
      mark: "bold",
      value: true,
      ...input,
    }, board);
  assertEquals(format({}), [
    { action: "mark", id: "s1", from: 0, to: 11, mark: "bold", value: true },
    { action: "mark", id: "t1", from: 0, to: 5, mark: "bold", value: true },
  ]);
  assertEquals(format({ value: false }).map((edit) => edit.action === "mark" ? edit.value : "?"), [
    null,
    null,
  ]);
  assertEquals(refusedWith(() => format({ ids: ["n1", "e1"] })), "bad_block");
  assertEquals(refusedWith(() => format({ ids: ["s1", "gone"] })), "missing");
  assertEquals(refusedWith(() => format({ ids: [] })), "input");
  assertEquals(refusedWith(() => format({ ids: ["s1", "s1"] })), "input");
  assertEquals(
    refusedWith(() => format({ mark: "link", value: "javascript:alert(1)" })),
    "invalid",
  );
  assertEquals(refusedWith(() => format({ mark: "__proto__" })), "input");
});
