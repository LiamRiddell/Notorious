/**
 * The board's start view in the model (#158, ADR-0088): kept in the document's `meta` map, read
 * leniently (anything stored that is not a rectangle in range reads as none), refused when out of
 * range, merged as one value when two replicas set it at once, and brought in by schema 11, whose
 * migration changes nothing on a board of schema 10.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { Board, BoardError, CrdtDocument, START_VIEW_KEY } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

Deno.test("start view: none on a new board, then set, replaced and cleared", () => {
  const board = Board.create();
  assertEquals(board.startView(), null);
  board.setStartView({ x: -10.5, y: 20, w: 1600, h: 900 });
  assertEquals(board.startView(), { x: -10.5, y: 20, w: 1600, h: 900 });
  board.setStartView({ x: 0, y: 0, w: 1, h: 1 });
  assertEquals(board.startView(), { x: 0, y: 0, w: 1, h: 1 });
  board.setStartView(null);
  assertEquals(board.startView(), null);
  // Clearing none is no error.
  board.setStartView(null);
  assertEquals(board.startView(), null);
});

Deno.test("start view: a rectangle out of range is refused and the start view kept", () => {
  const board = Board.create();
  board.setStartView({ x: 0, y: 0, w: 100, h: 100 });
  const refused: unknown[] = [
    { x: Number.NaN, y: 0, w: 100, h: 100 },
    { x: 0, y: Number.POSITIVE_INFINITY, w: 100, h: 100 },
    { x: 1e10, y: 0, w: 100, h: 100 },
    { x: 0, y: 0, w: 0, h: 100 },
    { x: 0, y: 0, w: 100, h: 2e6 },
    { x: 0, y: 0, w: 100 },
  ];
  for (const rect of refused) {
    // Each is what an unchecked caller might pass; the board checks it again.
    const error = assertThrows(() => Reflect.apply(board.setStartView, board, [rect]), BoardError);
    assertEquals(error.problem, "bad_number");
  }
  assertEquals(board.startView(), { x: 0, y: 0, w: 100, h: 100 });
});

Deno.test("start view: anything stored that is not a rectangle reads as none", () => {
  const board = Board.create();
  const meta = loroOf(board.document).getMap("meta");
  const stored: unknown[] = [
    "1,2,3,4",
    42,
    true,
    [0, 0, 100, 100],
    { x: 0, y: 0, w: 100 },
    { x: "0", y: 0, w: 100, h: 100 },
    { x: 0, y: 0, w: -5, h: 100 },
    { x: 1e300, y: 0, w: 100, h: 100 },
  ];
  for (const value of stored) {
    meta.set(START_VIEW_KEY, JSON.parse(JSON.stringify(value)));
    assertEquals(board.startView(), null, JSON.stringify(value));
  }
});

Deno.test("start view: two replicas setting it at once settle on one, whole", () => {
  const left = Board.create();
  const copy = CrdtDocument.create();
  copy.import(left.document.exportSince(null));
  const right = Board.open(copy);
  left.setStartView({ x: 0, y: 0, w: 100, h: 100 });
  left.document.commit("left");
  right.setStartView({ x: 5, y: 5, w: 500, h: 500 });
  right.document.commit("right");
  left.document.import(right.document.exportSince(null));
  right.document.import(left.document.exportSince(null));
  const settled = left.startView();
  assertEquals(right.startView(), settled);
  // Never a mix of the two rectangles.
  const seen = JSON.stringify(settled);
  assertEquals(
    [JSON.stringify({ x: 0, y: 0, w: 100, h: 100 }), JSON.stringify({ x: 5, y: 5, w: 500, h: 500 })]
      .includes(seen),
    true,
  );
});
