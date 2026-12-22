/**
 * @module
 * `board.text.check` (#1742): a note's task line turned on or off by changing its one character,
 * refused honestly for a block that is no note, a line that is no task item or a line past the
 * text, and always one change that undoes to the text it was.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "../module.ts";

const registry = createRegistry();

/**
 * A board with a note holding `text`, and a sticky.
 */
function boardWith(text: string): Board {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180, text });
  board.addBlock({ id: "s1", kind: "sticky", x: 400, y: 0, w: 200, h: 200, text: "- [ ] no" });
  board.addBlock({
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 300,
    w: 180,
    h: 42,
    text: "Trip\nBook seats\nPay\nnotes",
  });
  board.setList("t1", 5, 5, "check", 0);
  board.setList("t1", 16, 16, "checked", 1);
  return board;
}

/**
 * The edits `board.text.check` plans for `input`.
 */
function plan(input: unknown, board: Board): readonly BoardOperation[] {
  const command = registry.edit("board.text.check");
  assert(command !== undefined, "the command is registered");
  return command.plan(command.input.read(input, "input"), board, { board: null });
}

/**
 * The code a plan was refused with, or "planned".
 */
function refusedWith(input: unknown, board: Board): string {
  try {
    plan(input, board);
  } catch (error) {
    if (error instanceof CommandError) return error.reason;
    if (error instanceof InputError) return "input";
    throw error;
  }
  return "planned";
}

/**
 * Applies the edits to the board's note.
 */
function apply(board: Board, edits: readonly BoardOperation[]): string {
  for (const edit of edits) {
    if (edit.action === "delete") board.deleteText(edit.id, edit.at, edit.length);
    if (edit.action === "insert") board.insertText(edit.id, edit.at, edit.text, {});
  }
  return board.wordsOf("n1")?.text ?? "";
}

Deno.test("board.text.check: a task line is checked, unchecked and flipped", () => {
  const board = boardWith("Plan\n- [ ] Book seats\n  - [x] Pay");
  assertEquals(
    apply(board, plan({ id: "n1", line: 1 }, board)),
    "Plan\n- [x] Book seats\n  - [x] Pay",
  );
  assertEquals(
    apply(board, plan({ id: "n1", line: 2, checked: false }, board)),
    "Plan\n- [x] Book seats\n  - [ ] Pay",
  );
  assertEquals(
    apply(board, plan({ id: "n1", line: 1, checked: false }, board)),
    "Plan\n- [ ] Book seats\n  - [ ] Pay",
  );
});

Deno.test("board.text.check: a line already in the state asked for plans nothing", () => {
  const board = boardWith("- [x] Done");
  assertEquals(plan({ id: "n1", line: 0, checked: true }, board), []);
});

Deno.test("board.text.check: one change that the inverse puts back", () => {
  const board = boardWith("- [ ] a\n- [ ] b");
  const edits = plan({ id: "n1", line: 1 }, board);
  assertEquals(edits.length, 2);
  assertEquals(apply(board, edits), "- [ ] a\n- [x] b");
  // The undo: the character put back where it was taken.
  const at = 11;
  board.deleteText("n1", at, 1);
  board.insertText("n1", at, " ", {});
  assertEquals(board.wordsOf("n1")?.text, "- [ ] a\n- [ ] b");
});

Deno.test("board.text.check: refusals are honest", () => {
  const board = boardWith("- [ ] a\nplain\n- bullet");
  assertEquals(refusedWith({ id: "ghost", line: 0 }, board), "missing");
  assertEquals(refusedWith({ id: "s1", line: 0 }, board), "bad_block");
  assertEquals(refusedWith({ id: "n1", line: 1 }, board), "invalid");
  assertEquals(refusedWith({ id: "n1", line: 2 }, board), "invalid");
  assertEquals(refusedWith({ id: "n1", line: 99 }, board), "invalid");
  assertEquals(refusedWith({ id: "n1", line: -1 }, board), "input");
  assertEquals(refusedWith({ id: "n1", line: 1.5 }, board), "input");
  assertEquals(refusedWith({ id: "n1", line: 0, checked: "yes" }, board), "input");
});

Deno.test("board.text.check: hostile input is refused or planned plainly, never run", () => {
  const board = boardWith("- [ ] <script>alert(1)</script>");
  for (const word of PROTOTYPE_WORDS) {
    assert(["input", "missing"].includes(refusedWith({ id: word, line: 0 }, board)), word);
  }
  for (const value of NUMERIC_EDGES) {
    const code = refusedWith({ id: "n1", line: value }, board);
    assert(["input", "invalid", "planned"].includes(code), `${value}: ${code}`);
  }
  // Windows line ends and an empty note.
  assertEquals(plan({ id: "n1", line: 0 }, boardWith("- [ ] a\r\n- [ ] b")).length, 2);
  assertEquals(refusedWith({ id: "n1", line: 0 }, boardWith("")), "invalid");
});

Deno.test("board.text.check: a text block's line flips between check and checked, indent kept", () => {
  const board = boardWith("");
  const text = board.block("t1")?.text ?? "";
  const book = text.indexOf("Book");
  const pay = text.indexOf("Pay");
  assertEquals(plan({ id: "t1", line: 1 }, board), [
    { action: "list", id: "t1", from: book, to: book, list: "checked", indent: 0 },
  ]);
  assertEquals(plan({ id: "t1", line: 2 }, board), [
    { action: "list", id: "t1", from: pay, to: pay, list: "check", indent: 1 },
  ]);
  // Already in the state asked for: nothing to change.
  assertEquals(plan({ id: "t1", line: 1, checked: false }, board), []);
  assertEquals(plan({ id: "t1", line: 2, checked: true }, board), []);
});

Deno.test("board.text.check: a text block's press is one change the board applies and undoes", () => {
  const board = boardWith("");
  const [edit] = plan({ id: "t1", line: 1 }, board);
  assert(edit !== undefined && edit.action === "list");
  board.setList(edit.id, edit.from, edit.to, edit.list, edit.indent);
  assertEquals(board.block("t1")?.lines?.find((line) => line.line === 1)?.list, "checked");
  board.setList(edit.id, edit.from, edit.to, "check", edit.indent);
  assertEquals(board.block("t1")?.lines?.find((line) => line.line === 1)?.list, "check");
});

Deno.test("board.text.check: a text block refuses a plain line, a bullet and a line past the text", () => {
  const board = boardWith("");
  board.setList("t1", 20, 20, "bullet", 0);
  assertEquals(refusedWith({ id: "t1", line: 0 }, board), "invalid");
  assertEquals(refusedWith({ id: "t1", line: 3 }, board), "invalid");
  assertEquals(refusedWith({ id: "t1", line: 99 }, board), "invalid");
  assertEquals(refusedWith({ id: "t1", line: 1 }, board), "planned");
  assertEquals(refusedWith({ id: "t1", line: -1 }, board), "input");
  for (const word of PROTOTYPE_WORDS) {
    assert(["input", "missing"].includes(refusedWith({ id: word, line: 1 }, board)), word);
  }
});
