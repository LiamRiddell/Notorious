/**
 * The board's background in the model (#222, ADR-0254): kept in the document's `meta` map as one
 * of eleven names, read leniently (anything stored that is not a name reads as none, and the read
 * never rewrites it), refused when it is not a name, merged as one value when two replicas set it
 * at once, and brought in by schema 38, whose migration changes nothing on a board of schema 37.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { BOARD_BACKGROUND_NAMES } from "@notorious/protocol";
import { BACKGROUND_KEY, Board, BoardError, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

Deno.test("background: none on a new board, then every name set, replaced and cleared", () => {
  const board = Board.create();
  assertEquals(board.background(), null);
  assertEquals(BOARD_BACKGROUND_NAMES.length, 11);
  for (const name of BOARD_BACKGROUND_NAMES) {
    board.setBackground(name);
    assertEquals(board.background(), name);
  }
  board.setBackground(null);
  assertEquals(board.background(), null);
  // Clearing none is no error.
  board.setBackground(null);
  assertEquals(board.background(), null);
});

Deno.test("background: a name that is not one of the eleven is refused and the background kept", () => {
  const board = Board.create();
  board.setBackground("dark_gray");
  const refused: unknown[] = [
    "",
    "Dark Gray",
    "dark-gray",
    "DARK_GRAY",
    " dark_gray",
    "dark_gray\u0000",
    "dark_gray​",
    "dаrk_gray",
    "__proto__",
    "constructor",
    "toString",
    "#000000",
    "red",
    "x".repeat(100_000),
    42,
    true,
    ["black"],
    { name: "black" },
    undefined,
  ];
  for (const name of refused) {
    // Each is what an unchecked caller might pass; the board checks it again.
    const error = assertThrows(() => Reflect.apply(board.setBackground, board, [name]), BoardError);
    assertEquals(error.problem, "bad_text");
  }
  assertEquals(board.background(), "dark_gray");
});

Deno.test("background: anything stored that is not a name reads as none, and is left as it is", () => {
  const board = Board.create();
  const meta = loroOf(board.document).getMap("meta");
  const stored: unknown[] = [
    "mauve",
    "Black",
    "",
    42,
    true,
    ["black"],
    { name: "black" },
    "__proto__",
  ];
  for (const value of stored) {
    meta.set(BACKGROUND_KEY, JSON.parse(JSON.stringify(value)));
    assertEquals(board.background(), null, JSON.stringify(value));
    assertEquals(meta.get(BACKGROUND_KEY), value, "the read does not rewrite it");
  }
});

Deno.test("background: the background is not a block, so it is no part of the blocks read", () => {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 });
  const before = board.blocks();
  board.setBackground("black");
  assertEquals(board.blocks(), before);
  assertEquals(board.startView(), null);
});

Deno.test("background: two replicas setting it at once settle on one name, whole", () => {
  const left = Board.create();
  const copy = CrdtDocument.create();
  copy.import(left.document.exportSince(null));
  const right = Board.open(copy);
  left.setBackground("black");
  left.document.commit("left");
  right.setBackground("light_blue");
  right.document.commit("right");
  left.document.import(right.document.exportSince(null));
  right.document.import(left.document.exportSince(null));
  const settled = left.background();
  assertEquals(right.background(), settled);
  assertEquals(["black", "light_blue"].includes(settled ?? ""), true);
});

Deno.test("background: one replica clearing while another sets it settles on one answer", () => {
  const left = Board.create();
  left.setBackground("gray");
  left.document.commit("set");
  const copy = CrdtDocument.create();
  copy.import(left.document.exportSince(null));
  const right = Board.open(copy);
  left.setBackground(null);
  left.document.commit("clear");
  right.setBackground("white");
  right.document.commit("white");
  left.document.import(right.document.exportSince(null));
  right.document.import(left.document.exportSince(null));
  assertEquals(left.background(), right.background());
});
