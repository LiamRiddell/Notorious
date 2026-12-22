import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { Board, generateBoard } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { inverseOf } from "../module.ts";

/**
 * Applies one edit through the board's own methods.
 */
function apply(board: Board, operation: BoardOperation): void {
  // One board method for each kind of edit, as the board actor applies them.
  switch (operation.action) {
    case "add":
      return board.addBlock(operation.block);
    case "move":
      return board.moveBlock(operation.id, operation.x, operation.y);
    case "resize":
      return board.resizeBlock(operation.id, operation.w, operation.h);
    case "title":
      return board.setTitle(operation.id, operation.title);
    case "collapse":
      return board.setCollapsed(operation.id, operation.collapsed);
    case "fold":
      return board.setFolded(operation.id, operation.folded);
    case "parent":
      return board.setParent(operation.id, operation.parent);
    case "insert":
      return board.insertText(operation.id, operation.at, operation.text);
    case "delete":
      return board.deleteText(operation.id, operation.at, operation.length);
    case "remove":
      return board.removeBlock(operation.id);
    case "connect":
      return board.addConnector(
        operation.id,
        operation.from,
        operation.to,
        operation.label,
        operation.z,
        operation,
      );
    case "disconnect":
      return board.removeConnector(operation.id);
    case "waypoints":
      return board.setConnectorWaypoints(operation.id, operation.points);
    case "style":
      return board.setStyle(operation.id, operation.style);
    case "z":
      return board.setZ(operation.item, operation.id, operation.z);
    case "lock":
      return board.setLocked(operation.id, operation.locked, ANA);
    case "format": {
      const { action: _action, id, ...options } = operation;
      return board.setFrameOptions(id, options);
    }
  }
}

/**
 * Who locks in these tests: every lock edit is written in her name, as the actor writes the
 * writer's.
 */
const ANA = Object.freeze({ kind: "person", name: "Ana" } as const);

/**
 * Applies `operations` with their inverses worked out one by one, then the inverses, and
 * checks the board is back exactly as it was.
 */
function roundTrip(board: Board, operations: readonly BoardOperation[]): void {
  const before = { blocks: board.blocks(), connectors: board.connectors() };
  const inverses: BoardOperation[][] = [];
  for (const operation of operations) {
    inverses.push(inverseOf(board, operation));
    apply(board, operation);
  }
  for (const operation of inverses.reverse().flat()) apply(board, operation);
  assertEquals({ blocks: board.blocks(), connectors: board.connectors() }, before);
}

/**
 * A small board: a frame holding a note with emoji in its text, a second note, a connector.
 */
function smallBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 640, h: 400, title: "Trip" });
  board.addBlock({
    id: "n1",
    kind: "note",
    x: 10,
    y: 20,
    w: 320,
    h: 120,
    text: "a𝒳b",
    parent: "f1",
  });
  board.addBlock({ id: "n2", kind: "sticky", x: 400, y: 20, w: 220, h: 180, collapsed: true });
  board.addConnector("c1", "n1", "n2", "then");
  board.commit();
  return board;
}

Deno.test("inverse: each kind of edit is undone exactly", () => {
  const cases: BoardOperation[] = [
    { action: "add", block: { id: "n3", kind: "note", x: 1, y: 2, w: 3, h: 4, parent: "f1" } },
    { action: "move", id: "n1", x: -5, y: 5 },
    { action: "resize", id: "n1", w: 1, h: 1 },
    { action: "title", id: "n1", title: "New" },
    { action: "collapse", id: "n2", collapsed: false },
    { action: "fold", id: "n1", folded: true },
    { action: "parent", id: "n1", parent: null },
    { action: "parent", id: "n2", parent: "f1" },
    { action: "insert", id: "n1", at: 1, text: "xyz" },
    { action: "delete", id: "n1", at: 1, length: 2 },
    { action: "remove", id: "n1" },
    { action: "remove", id: "f1" },
    { action: "connect", id: "c2", from: "n2", to: "n1" },
    { action: "disconnect", id: "c1" },
  ];
  for (const operation of cases) roundTrip(smallBoard(), [operation]);
});

Deno.test("inverse: a fold is undone by unfolding, and a folded block removed comes back folded", () => {
  const board = smallBoard();
  board.setFolded("n1", true);
  board.commit();
  roundTrip(board, [{ action: "fold", id: "n1", folded: false }]);
  roundTrip(board, [{ action: "remove", id: "n1" }]);
  assertEquals(board.block("n1")?.folded, true);
  // Folding a block already folded is undone by leaving it folded.
  assertEquals(inverseOf(board, { action: "fold", id: "n1", folded: true }), [
    { action: "fold", id: "n1", folded: true },
  ]);
});

Deno.test("inverse: edits that build on each other in one command are undone in turn", () => {
  roundTrip(smallBoard(), [
    { action: "add", block: { id: "f2", kind: "frame", x: 0, y: 0, w: 9, h: 9 } },
    { action: "parent", id: "n2", parent: "f2" },
    { action: "move", id: "n2", x: 1, y: 1 },
    { action: "move", id: "n2", x: 2, y: 2 },
    { action: "insert", id: "n1", at: 0, text: "JR " },
    { action: "delete", id: "n1", at: 0, length: 4 },
    { action: "remove", id: "f1" },
    { action: "connect", id: "c2", from: "n2", to: "f2" },
    { action: "remove", id: "n2" },
  ]);
});

Deno.test("inverse: removing every block of a generated board is undone exactly", () => {
  const board = generateBoard({ blocks: 120, seed: 7 });
  const removals: BoardOperation[] = [...board.blocks().keys()].map((id) => ({
    action: "remove",
    id,
  }));
  roundTrip(board, removals);
});

Deno.test("inverse: an edit naming nothing has nothing to undo", () => {
  const board = smallBoard();
  const missing: BoardOperation[] = [
    { action: "move", id: "gone", x: 0, y: 0 },
    { action: "remove", id: "__proto__" },
    { action: "disconnect", id: "constructor" },
    { action: "delete", id: "gone", at: 0, length: 1 },
  ];
  for (const operation of missing) assertEquals(inverseOf(board, operation), []);
});

Deno.test("inverse: a frame's options and a resize that makes it custom are undone exactly", () => {
  const board = smallBoard();
  board.setFrameOptions("f1", { preset: "ratio_16_9", clip: true });
  board.resizeBlock("f1", 1280, 720);
  board.commit();
  const cases: BoardOperation[][] = [
    [{ action: "format", id: "f1", preset: "a4" }],
    [{ action: "format", id: "f1", contentHidden: true }],
    [{ action: "format", id: "f1", clip: false, preset: "custom" }],
    // A free resize drops the preset in the same change; its undo puts both back.
    [{ action: "resize", id: "f1", w: 500, h: 500 }],
    [{ action: "format", id: "f1", preset: "a4" }, { action: "resize", id: "f1", w: 794, h: 1123 }],
    [{ action: "remove", id: "f1" }],
  ];
  for (const operations of cases) {
    const copy = smallBoard();
    copy.setFrameOptions("f1", { preset: "ratio_16_9", clip: true });
    copy.resizeBlock("f1", 1280, 720);
    roundTrip(copy, operations);
  }
  assertEquals(inverseOf(board, { action: "format", id: "n1", clip: true }), []);
  assertEquals(inverseOf(board, { action: "format", id: "gone", clip: true }), []);
});

Deno.test("inverse: a lock is undone by unlocking, an unlock by locking again (#132)", () => {
  roundTrip(smallBoard(), [{ action: "lock", id: "n1", locked: true }]);
  const locked = smallBoard();
  locked.setLocked("n2", true, ANA);
  roundTrip(locked, [{ action: "lock", id: "n2", locked: false }]);
  // Locking what is locked puts it back locked; a lock naming nothing has nothing to undo.
  assertEquals(inverseOf(locked, { action: "lock", id: "n2", locked: true }), [
    { action: "lock", id: "n2", locked: true },
  ]);
  for (const id of ["gone", "__proto__", "constructor"]) {
    assertEquals(inverseOf(locked, { action: "lock", id, locked: false }), []);
  }
});

Deno.test("inverse: a collapse is undone from the one stored field, and names nothing for no block", () => {
  const board = Board.create();
  board.addBlock({ id: "open", kind: "note", x: 0, y: 0, w: 320, h: 240 });
  board.addBlock({ id: "shut", kind: "note", x: 0, y: 300, w: 320, h: 240, collapsed: true });
  assertEquals(inverseOf(board, { action: "collapse", id: "open", collapsed: true }), [
    { action: "collapse", id: "open", collapsed: false },
  ]);
  assertEquals(inverseOf(board, { action: "collapse", id: "shut", collapsed: false }), [
    { action: "collapse", id: "shut", collapsed: true },
  ]);
  // Hostile: no block, a block named like an inherited property, an id that is not one.
  for (const id of ["gone", "constructor", "__proto__", "", "a b"]) {
    assertEquals(inverseOf(board, { action: "collapse", id, collapsed: true }), []);
  }
});

Deno.test("inverse: a waypoints edit is undone by the whole list it replaced, and a removed block's line returns bent", () => {
  const bend = (points: { x: number; y: number }[]): BoardOperation => ({
    action: "waypoints",
    id: "c1",
    points,
  });
  // From none, to some, to others, to none again.
  roundTrip(smallBoard(), [bend([{ x: 5, y: 5 }])]);
  roundTrip(smallBoard(), [
    bend([{ x: 5, y: 5 }]),
    bend([{ x: 9, y: 9 }, { x: 1, y: 1 }]),
    bend([]),
  ]);
  // The inverse of the first bend is the empty list; of the next, the list it replaced.
  const board = smallBoard();
  assertEquals(inverseOf(board, bend([{ x: 5, y: 5 }])), [bend([])]);
  board.setConnectorWaypoints("c1", [{ x: 2, y: 3 }]);
  assertEquals(inverseOf(board, bend([])), [bend([{ x: 2, y: 3 }])]);
  // A line that is gone has nothing to put back.
  assertEquals(inverseOf(board, { action: "waypoints", id: "nope", points: [] }), []);
  // Removing a block takes its bent line, and the undo brings it back bent.
  roundTrip(board, [{ action: "remove", id: "n1" }]);
  assertEquals(board.connector("c1")?.waypoints, [{ x: 2, y: 3 }]);
});
