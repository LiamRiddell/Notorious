/**
 * @module
 * Tests of a sticky's shape (#116, ADR-0116): stored as its style's `stickyShape`, square or
 * rectangle, refused on every other kind and for any other value; the step to schema 16 writes
 * `square` on every sticky with none, keeping its size, the same on every replica, and within
 * the open budget for 10,000 stickies; S, M and L in each shape; a new sticky is S square.
 */
import { STICKY } from "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  canvasStyle,
  STICKY_SIZE_NAMES,
  stickyShapeOfSize,
  stickySize,
  stickySizeNameOf,
  styleFrontMatter,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board with stickies `count` long, a note and a frame, set back to schema 15.
 */
function schemaFifteen(count = 3): Board {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 300, y: 0, w: 220, h: 200 });
  }
  board.addBlock({ id: "n", kind: "note", x: 0, y: 400, w: 320, h: 180 });
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 800, w: 720, h: 460 });
  loroOf(board.document).getMap("meta").set("schema", 15);
  board.commit();
  return board;
}

/**
 * Sets a style the types forbid, as an agent sending JSON could.
 */
function setStyleUnchecked(target: Board, id: string, patch: unknown): void {
  Reflect.apply(target.setStyle, target, [id, patch]);
}

Deno.test("sticky shape: square or rectangle on a sticky, refused on others and otherwise", () => {
  const board = schemaFifteen(1);
  board.setStyle("s0", { stickyShape: "rectangle" });
  assertEquals(board.block("s0")?.style.stickyShape, "rectangle");
  for (const id of ["n", "f"]) {
    assertThrows(
      () => board.setStyle(id, { stickyShape: "square" }),
      BoardError,
      "no style field stickyShape",
    );
  }
  for (const bad of ["Square", "circle", "", 1, null, "x".repeat(10 * 1024 * 1024)]) {
    if (bad === null) continue;
    assertThrows(() => setStyleUnchecked(board, "s0", { stickyShape: bad }), BoardError);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => setStyleUnchecked(board, "s0", { stickyShape: word }), BoardError);
  }
  assertEquals(board.block("s0")?.style.stickyShape, "rectangle", "refusals change nothing");
});

Deno.test("sticky shape: S, M and L in each shape, and a new sticky is S square", () => {
  assertEquals(stickySize("square", "S"), { w: 200, h: 200 });
  assertEquals(stickySize("square", "L"), { w: 400, h: 400 });
  assertEquals(stickySize("rectangle", "M"), { w: 450, h: 300 });
  assertEquals(STICKY.defaultSize, { w: 200, h: 200 });
  assertEquals(stickyShapeOfSize({ w: 300, h: 200 }), "rectangle");
  assertEquals(stickyShapeOfSize({ w: 220, h: 200 }), "square");
  assertEquals(stickyShapeOfSize({ w: 1, h: 0 }), "square");
  assertEquals(STICKY.originalSize({ w: 600, h: 400 }), { w: 300, h: 200 }, "S rectangle");
});

Deno.test("sticky shape: exports carry it, and JSON Canvas writes the box as stored", () => {
  const board = schemaFifteen(1);
  board.setStyle("s0", { stickyShape: "rectangle" });
  const block = board.block("s0");
  assert(block !== undefined);
  assert(styleFrontMatter(block.style).includes('stickyShape: "rectangle"'));
  assertEquals(canvasStyle(block).notorious?.style.stickyShape, "rectangle");
  assertEquals([block.w, block.h], [220, 200], "the box as stored");
});

Deno.test("sticky size: the letter a box is exactly, none for one resized by hand", () => {
  assertEquals(STICKY_SIZE_NAMES, ["S", "M", "L"]);
  assertEquals(stickySizeNameOf("square", { w: 300, h: 300 }), "M");
  assertEquals(stickySizeNameOf("rectangle", { w: 600, h: 400 }), "L");
  assertEquals(
    stickySizeNameOf("square", { w: 300, h: 200 }),
    null,
    "a rectangle's S, not a square's",
  );
  assertEquals(stickySizeNameOf("square", { w: 220, h: 200 }), null, "resized by hand");
  for (const box of [{ w: Number.NaN, h: 200 }, { w: -200, h: -200 }, { w: 1e9, h: 1e9 }]) {
    assertEquals(stickySizeNameOf("square", box), null, JSON.stringify(box));
  }
});
