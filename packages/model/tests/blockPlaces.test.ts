/**
 * @module
 * Tests of the board's spatial index (#192, #224): which blocks a rectangle overlaps and
 * which frame holds a point, kept right as blocks are added, moved, resized and removed, as a
 * change arrives from another replica, and as a refused command is reverted; a huge frame and a
 * board of thousands of blocks answer without reading every block again.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument, rectsOverlap } from "../module.ts";

/**
 * A board with a frame holding a sticky, and a note beside it.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "frame", kind: "frame", x: 0, y: 0, w: 1000, h: 600 });
  made.addBlock({ id: "sticky", kind: "sticky", x: 100, y: 100, w: 220, h: 200, parent: "frame" });
  made.addBlock({ id: "note", kind: "note", x: 1200, y: 0, w: 320, h: 180 });
  made.commit();
  return made;
}

Deno.test("block places: rectangles overlap with area, not along an edge", () => {
  const unit = { x: 0, y: 0, w: 10, h: 10 };
  assertEquals(rectsOverlap(unit, { x: 5, y: 5, w: 10, h: 10 }), true);
  assertEquals(rectsOverlap(unit, { x: 10, y: 0, w: 10, h: 10 }), false);
  assertEquals(rectsOverlap(unit, { x: -10, y: -10, w: 10, h: 10 }), false);
});

Deno.test("block places: what a rectangle overlaps, and the innermost frame at a point", () => {
  const made = board();
  assertEquals(made.blocksOverlapping({ x: 150, y: 150, w: 10, h: 10 }).sort(), [
    "frame",
    "sticky",
  ]);
  assertEquals(made.blocksOverlapping({ x: 150, y: 150, w: 10, h: 10 }, new Set(["frame"])), [
    "sticky",
  ]);
  assertEquals(made.blocksOverlapping({ x: 1100, y: 0, w: 60, h: 60 }), []);
  assertEquals(made.frameAt(500, 500), "frame");
  assertEquals(made.frameAt(1300, 50), null, "a note is no frame");
  assertEquals(made.frameAt(500, 500, new Set(["frame"])), null);
  made.addBlock({ id: "inner", kind: "frame", x: 400, y: 300, w: 200, h: 200, parent: "frame" });
  made.commit();
  assertEquals(made.frameAt(500, 400), "inner", "the smaller frame inside the larger");
});

Deno.test("block places: follow moves, resizes and removals", () => {
  const made = board();
  assertEquals(made.blocksOverlapping({ x: 1300, y: 50, w: 1, h: 1 }), ["note"]);
  made.moveBlock("note", 5000, 5000);
  made.commit();
  assertEquals(made.blocksOverlapping({ x: 1300, y: 50, w: 1, h: 1 }), []);
  assertEquals(made.blocksOverlapping({ x: 5100, y: 5100, w: 1, h: 1 }), ["note"]);
  made.resizeBlock("frame", 2000, 2000);
  made.commit();
  assertEquals(made.frameAt(1900, 1900), "frame");
  made.removeBlock("frame");
  made.commit();
  assertEquals(made.frameAt(500, 500), null);
  assertEquals(made.blocksOverlapping({ x: 150, y: 150, w: 10, h: 10 }), ["sticky"]);
});

Deno.test("block places: follow a change from another replica and a reverted command", () => {
  const made = board();
  // Asked once, so the index exists before the changes below arrive.
  assertEquals(made.frameAt(500, 500), "frame");
  const document = CrdtDocument.create();
  document.import(made.document.exportSince(null));
  const replica = Board.open(document);
  replica.moveBlock("frame", 8000, 8000);
  replica.commit();
  made.document.import(replica.document.exportSince(null));
  assertEquals(made.frameAt(500, 500), null);
  assertEquals(made.frameAt(8500, 8500), "frame");
  const mark = made.document.mark();
  made.addBlock({ id: "late", kind: "note", x: 0, y: 0, w: 50, h: 50 });
  assertEquals(made.blocksOverlapping({ x: 10, y: 10, w: 1, h: 1 }).includes("late"), true);
  made.document.revertTo(mark);
  assertEquals(made.blocksOverlapping({ x: 10, y: 10, w: 1, h: 1 }).includes("late"), false);
});

Deno.test("block places: a huge frame and thousands of blocks", () => {
  const made = Board.create();
  made.addBlock({ id: "huge", kind: "frame", x: -500_000, y: -500_000, w: 1e6, h: 1e6 });
  for (let index = 0; index < 5_000; index++) {
    const x = (index % 100) * 300;
    const y = Math.floor(index / 100) * 300;
    made.addBlock({ id: `s${index}`, kind: "sticky", x, y, w: 220, h: 200 });
  }
  made.commit();
  assertEquals(made.frameAt(0, 0), "huge");
  const started = performance.now();
  for (let index = 0; index < 1_000; index++) {
    made.blocksOverlapping({ x: (index % 100) * 300 + 10, y: 10, w: 20, h: 20 });
  }
  const elapsed = performance.now() - started;
  assertEquals(made.blocksOverlapping({ x: 310, y: 10, w: 20, h: 20 }).sort(), ["huge", "s1"]);
  // A thousand questions on 5,000 blocks read only the cells they cover.
  assertEquals(elapsed < 500, true, `${elapsed} ms`);
  // A rectangle past any grid is still answered, by every block.
  assertEquals(made.blocksOverlapping({ x: -1e9, y: -1e9, w: 2e9, h: 2e9 }).length, 5_001);
});

Deno.test("block places: hostile ids and places are no answer", () => {
  const made = board();
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(made.descendantsOf([word]), []);
  }
  for (const point of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(made.frameAt(point, point), null);
    assertEquals(made.blocksOverlapping({ x: point, y: 0, w: 1, h: 1 }), []);
  }
});

Deno.test("block places: what frames hold, at any depth, parents first", () => {
  const made = board();
  made.addBlock({ id: "inner", kind: "frame", x: 400, y: 300, w: 200, h: 200, parent: "frame" });
  made.addBlock({ id: "deep", kind: "sticky", x: 420, y: 320, w: 50, h: 50, parent: "inner" });
  made.commit();
  const held = made.descendantsOf(["frame"]);
  assertEquals([...held].sort(), ["deep", "inner", "sticky"]);
  assertEquals(held.indexOf("inner") < held.indexOf("deep"), true, "a frame before what it holds");
  assertEquals(made.descendantsOf(["inner", "frame"]), ["deep", "sticky"]);
  assertEquals(made.descendantsOf(["note"]), []);
});
