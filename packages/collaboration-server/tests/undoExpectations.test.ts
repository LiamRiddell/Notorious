/**
 * @module
 * What an undo expects to find (#475), called directly: the fields each edit sets back and what
 * they read, an edit left out when someone changed its field since, a style edit trimmed to its
 * unchanged fields, a field moved away and back still undone, and edits that set no field kept
 * as they are.
 */
import "#sticky-kind";
import "./tableStandIn.ts";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import {
  expectationsOf,
  fieldKey,
  keepUnchanged,
  NO_EXPECTATIONS,
  readFields,
} from "../src/undoExpectations.ts";

/**
 * A board with a sticky s1 and a frame f1.
 */
function board(id = "s1"): Board {
  const created = Board.create();
  created.addBlock({ id, kind: "sticky", x: 10, y: 20, w: 200, h: 200, title: "Plan", text: "" });
  created.addBlock({
    id: "f1",
    kind: "frame",
    x: 0,
    y: 0,
    w: 1_000,
    h: 1_000,
    title: "",
    text: "",
  });
  return created;
}

Deno.test("undo expectations: each field edit reads the fields it sets", () => {
  const current = board();
  assertEquals(readFields(current, { action: "move", id: "s1", x: 0, y: 0 }), [
    [fieldKey("s1", "x"), 10],
    [fieldKey("s1", "y"), 20],
  ]);
  assertEquals(readFields(current, { action: "title", id: "s1", title: "" }), [
    [fieldKey("s1", "title"), "Plan"],
  ]);
  assertEquals(readFields(current, { action: "parent", id: "s1", parent: "f1" }), [
    [fieldKey("s1", "parent"), null],
  ]);
  assertEquals(readFields(current, { action: "lock", id: "s1", locked: true }), [
    [fieldKey("s1", "locked"), false],
  ]);
  assertEquals(readFields(current, { action: "remove", id: "s1" }), []);
  assertEquals(readFields(current, { action: "insert", id: "s1", at: 0, text: "x" }), []);
  // A block that is not there reads as gone.
  assertEquals(readFields(current, { action: "move", id: "gone", x: 0, y: 0 }), [
    [fieldKey("gone", "x"), undefined],
    [fieldKey("gone", "y"), undefined],
  ]);
});

Deno.test("undo expectations: a move someone changed since is left out, the rest is kept", () => {
  const current = board();
  const undo: BoardOperation[] = [
    { action: "move", id: "s1", x: 0, y: 0 },
    { action: "title", id: "s1", title: "Old" },
  ];
  const expected = expectationsOf(current, undo);
  assertEquals(keepUnchanged(current, undo, expected), undo);
  current.moveBlock("s1", 50, 50);
  assertEquals(keepUnchanged(current, undo, expected), [undo[1]]);
  // Moved back where the undo expects it, the move is undone again.
  current.moveBlock("s1", 10, 20);
  assertEquals(keepUnchanged(current, undo, expected), undo);
});

Deno.test("undo expectations: a style edit keeps only the fields nobody changed", () => {
  const current = board();
  current.setStyle("s1", { fill: "light_yellow", fontSize: 24 });
  const undo: BoardOperation[] = [{
    action: "style",
    id: "s1",
    style: { fill: null, fontSize: null },
  }];
  const expected = expectationsOf(current, undo);
  current.setStyle("s1", { fill: "light_green" });
  assertEquals(keepUnchanged(current, undo, expected), [
    { action: "style", id: "s1", style: { fontSize: null } },
  ]);
  current.setStyle("s1", { fontSize: 32 });
  assertEquals(keepUnchanged(current, undo, expected), []);
});

Deno.test("undo expectations: edits that set no field, and entries with none kept, pass whole", () => {
  const current = board();
  const undo: BoardOperation[] = [
    { action: "remove", id: "s1" },
    { action: "delete", id: "s1", at: 0, length: 0 },
    { action: "move", id: "s1", x: 0, y: 0 },
  ];
  current.moveBlock("s1", 99, 99);
  assertEquals(keepUnchanged(current, undo, NO_EXPECTATIONS), undo);
  // A block removed since is left to the board to refuse as missing, as before.
  const expected = expectationsOf(current, undo);
  current.removeBlock("s1");
  assertEquals(keepUnchanged(current, undo, expected), undo);
});

Deno.test("undo expectations: a stacking key someone changed since is left out", () => {
  const current = board();
  current.setZ("block", "s1", "a5");
  const undo: BoardOperation[] = [{ action: "z", item: "block", id: "s1", z: null }];
  const expected = expectationsOf(current, undo);
  assertEquals(keepUnchanged(current, undo, expected), undo);
  current.setZ("block", "s1", "b0");
  assertEquals(keepUnchanged(current, undo, expected), []);
});

Deno.test("undo expectations: hostile: block ids naming inherited properties are ordinary ids", () => {
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const current = board(word);
      const undo: BoardOperation[] = [{ action: "move", id: word, x: 0, y: 0 }];
      const expected = expectationsOf(current, undo);
      current.moveBlock(word, 1, 1);
      assertEquals(keepUnchanged(current, undo, expected), [], word);
    }
  });
});

Deno.test("undo expectations: hostile: an empty cell of a column named constructor reads empty", () => {
  const current = Board.create();
  current.addBlock({
    id: "t1",
    kind: "table",
    x: 0,
    y: 0,
    w: 400,
    h: 200,
    title: "",
    text: "",
    table: {
      columns: [{ id: "constructor", name: "Name", type: "text", order: "V1" }],
      rows: [{ id: "r1", order: "V1", cells: {} }],
    },
  });
  const cell: BoardOperation = {
    action: "tableEdit",
    id: "t1",
    edit: { change: "cell", row: "r1", column: "constructor", value: null },
  };
  // The empty cell reads as null, never as the function every object inherits.
  assertEquals(readFields(current, cell), [[fieldKey("t1", "table.cell.r1.constructor"), null]]);
  const expected = expectationsOf(current, [cell]);
  current.editTable("t1", { change: "cell", row: "r1", column: "constructor", value: "Theirs" });
  assertEquals(keepUnchanged(current, [cell], expected), []);
});
