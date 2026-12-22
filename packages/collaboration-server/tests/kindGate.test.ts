/**
 * @module
 * The board worker keeps every edit but a move, a lock, a key, a frame and (for a hidden kind) a
 * deletion away from a block the page shows as a placeholder (#1570): a block of a kind whose plugin
 * is off, refused with `not_allowed` naming the plugin, and a later version's block, refused by
 * name and never deleted. The edits it allows go through and keep every other byte. Until the core
 * says which plugins are on, every kind is shown. Kinds named like inherited properties and
 * script-shaped kinds are data and never reach the message.
 */
import "./tableStandIn.ts";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { laterVersionBoard } from "#later-version-board";
import { Board, CrdtDocument, foreignBlock } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { applyOperations } from "../src/applyOperations.ts";
import { OperationError } from "../src/operationBlocks.ts";
import { kindRefusal, showEveryKind, useKindPlugins } from "../src/kindGate.ts";

const PERSON = { kind: "person" as const, name: "Sam" };

/**
 * Every plugin a public build has on but tables, as the core tells the worker.
 */
const TABLES_OFF: ReadonlySet<string> = new Set(["notes", "stickies", "frames", "shapes"]);

/**
 * The later version's board, opened.
 */
function laterBoard(): Board {
  const document = CrdtDocument.create();
  document.import(laterVersionBoard());
  return Board.open(document);
}

/**
 * A board holding a table, written while its plugin was on.
 */
function tableBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "t1", kind: "table", x: 0, y: 0, w: 400, h: 200, title: "Costs" });
  board.addBlock({ id: "f1", kind: "frame", x: -100, y: -100, w: 2_000, h: 2_000 });
  board.commit();
  return board;
}

/**
 * The refusal `operations` meet on `board`, or null when they went in.
 */
function refusalOf(board: Board, operations: readonly BoardOperation[]): OperationError | null {
  try {
    applyOperations(board, operations, "test", PERSON);
    return null;
  } catch (error) {
    if (error instanceof OperationError) return error;
    throw error;
  }
}

Deno.test("a hidden kind's block takes a move, a lock, a key, a frame and a deletion", () => {
  useKindPlugins(TABLES_OFF);
  try {
    const board = tableBoard();
    const kept: readonly BoardOperation[][] = [
      [{ action: "move", id: "t1", x: 10, y: 20 }],
      [{ action: "lock", id: "t1", locked: true }],
      [{ action: "lock", id: "t1", locked: false }],
      [{ action: "z", item: "block", id: "t1", z: "b0" }],
      [{ action: "parent", id: "t1", parent: "f1" }],
      [{ action: "remove", id: "t1" }],
    ];
    for (const operations of kept) assertEquals(refusalOf(board, operations), null);
    assertEquals(board.block("t1"), undefined, "deleted");
  } finally {
    showEveryKind();
  }
});

Deno.test("any other edit of a hidden kind's block is refused, naming the plugin, from anyone", () => {
  useKindPlugins(TABLES_OFF);
  try {
    const board = tableBoard();
    const before = board.document.exportCanonicalSnapshot();
    const refused: readonly BoardOperation[][] = [
      [{ action: "title", id: "t1", title: "Renamed" }],
      [{ action: "style", id: "t1", style: { fill: "#ff0000" } }],
      [{ action: "resize", id: "t1", w: 10, h: 10 }],
      [{ action: "flip", id: "t1", flipX: true }],
      // A move with a rename in the same run is refused whole.
      [{ action: "move", id: "t1", x: 1, y: 1 }, { action: "title", id: "t1", title: "x" }],
    ];
    for (const operations of refused) {
      const refusal = refusalOf(board, operations);
      assertEquals(refusal?.reason, "not_allowed", JSON.stringify(operations));
      assertStringIncludes(refusal?.message ?? "", "needs the tables plugin, which is off");
    }
    assertEquals(board.document.exportCanonicalSnapshot(), before, "nothing changed");
  } finally {
    showEveryKind();
  }
});

Deno.test("with the plugin on again, or before the core says, every edit goes through", () => {
  const board = tableBoard();
  assertEquals(refusalOf(board, [{ action: "title", id: "t1", title: "Before" }]), null);
  useKindPlugins(new Set([...TABLES_OFF, "tables"]));
  try {
    assertEquals(refusalOf(board, [{ action: "title", id: "t1", title: "On" }]), null);
    assertEquals(board.block("t1")?.title, "On");
  } finally {
    showEveryKind();
  }
});

Deno.test("a later version's block takes a move, a lock, a key and a frame, keeping every other byte", () => {
  const board = laterBoard();
  const operations: BoardOperation[] = [
    { action: "move", id: "later", x: 500, y: 60 },
    { action: "lock", id: "proto", locked: true },
    { action: "z", item: "block", id: "script", z: "c0" },
    { action: "parent", id: "later", parent: "f1" },
  ];
  assertEquals(refusalOf(board, operations), null);
  const later = foreignBlock(board, "later");
  assertEquals([later?.x, later?.y, later?.parent], [500, 60, "f1"]);
  assertEquals(foreignBlock(board, "proto")?.locked, true);
  assertEquals(foreignBlock(board, "script")?.z, "c0");
  // Nothing but the move's own fields was written: no stamp, no title, no text.
  const reread = laterBoard();
  reread.document.import(board.document.exportSince(reread.document.version()));
  assertEquals(foreignBlock(reread, "later")?.x, 500);
});

Deno.test("every other edit of a later version's block is refused by name, a deletion too", () => {
  const board = laterBoard();
  const before = board.document.exportCanonicalSnapshot();
  for (const id of ["later", "proto", "script"]) {
    const refused: readonly BoardOperation[] = [
      { action: "title", id, title: "Renamed" },
      { action: "insert", id, at: 0, text: "x" },
      { action: "style", id, style: { fill: "#ff0000" } },
      { action: "resize", id, w: 10, h: 10 },
      { action: "remove", id },
    ];
    for (const operation of refused) {
      const refusal = refusalOf(board, [operation]);
      assertEquals(refusal?.reason, "not_allowed", `${id} ${operation.action}`);
      const message = refusal?.message ?? "";
      assertStringIncludes(message, "a kind this version of Notorious does not know");
      // The stored kind never reaches the words.
      assertFalse(message.includes("onerror") || message.includes("hologram"), message);
    }
  }
  assertEquals(board.document.exportCanonicalSnapshot(), before, "nothing changed");
});

Deno.test("the gate reads nothing for an edit that names no block or a block that is not there", () => {
  useKindPlugins(TABLES_OFF);
  try {
    const kindOf = (id: string) => (id === "t1" ? "table" : undefined);
    const title: BoardOperation = { action: "title", id: "t1", title: "x" };
    assertEquals(kindRefusal(title, undefined, 0, kindOf), null);
    assertEquals(kindRefusal(title, "gone", 0, kindOf), null);
    assert(kindRefusal(title, "t1", 2, kindOf)?.startsWith("edit 3: block t1"));
    // A kind named like an inherited property is a later version's kind, not a lookup.
    const prototypeKind = () => "constructor";
    assertStringIncludes(kindRefusal(title, "t1", 0, prototypeKind) ?? "", "does not know");
  } finally {
    showEveryKind();
  }
});

Deno.test("a hostile plugin list hides nothing a core plugin owns", () => {
  useKindPlugins(new Set(["__proto__", "<script>"]));
  try {
    const board = Board.create();
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 100 });
    board.commit();
    assertEquals(refusalOf(board, [{ action: "title", id: "n1", title: "Mine" }]), null);
    // The tables plugin is not among the names, so its kind is hidden.
    const table = refusalOf(tableBoard(), [{ action: "title", id: "t1", title: "x" }]);
    assertEquals(table?.reason, "not_allowed");
  } finally {
    showEveryKind();
  }
});
