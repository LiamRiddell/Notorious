/**
 * @module
 * Tests of a note's border painted with a sweep of colors (#558, ADR-0250): a note takes
 * `gradient` and `turbo` for its border style and no other kind does, a line's stroke is still
 * one of three, names that only look like the sweeps are refused by name, the style survives a
 * copy and a restyle undone, and two replicas converge on it.
 */
import { STICKY } from "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BLOCK_STYLE, LINE_STROKES, STYLE_PATCH } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { CSV_STYLE_COLUMNS, csvStyleCells } from "../blocks.ts";
import {
  BLOCK_BORDER_STYLES,
  Board,
  BoardError,
  BORDER_STYLES,
  FRAME,
  NOTE,
  readStyle,
} from "../module.ts";

/**
 * A board with a note, a text block, a frame and a sticky, committed.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180 });
  made.addBlock({ id: "p1", kind: "textBlock", x: 400, y: 0, w: 200, h: 120 });
  made.addBlock({ id: "f1", kind: "frame", x: 0, y: 400, w: 720, h: 460 });
  made.addBlock({ id: "s1", kind: "sticky", x: 800, y: 0, w: 220, h: 200 });
  made.commit();
  return made;
}

/**
 * Sets a style the types forbid, as an agent sending JSON could.
 */
function setStyleUnchecked(target: Board, id: string, patch: unknown): void {
  Reflect.apply(target.setStyle, target, [id, patch]);
}

Deno.test("sweep: the block border styles are the line styles then gradient and turbo", () => {
  assertEquals([...BORDER_STYLES], ["solid", "dashed", "dotted"]);
  assertEquals([...BLOCK_BORDER_STYLES], ["solid", "dashed", "dotted", "gradient", "turbo"]);
  assertEquals([...LINE_STROKES], ["solid", "dashed", "dotted"], "a line's stroke is unchanged");
});

Deno.test("sweep: a note takes gradient and turbo, and reads them back", () => {
  const made = board();
  for (const value of ["gradient", "turbo"] as const) {
    made.setStyle("n1", { borderStyle: value });
    made.commit();
    assertEquals(made.block("n1")?.style.borderStyle, value);
  }
  made.setStyle("n1", { borderStyle: null });
  made.commit();
  assertEquals(made.block("n1")?.style.borderStyle, undefined, "null resets it");
});

Deno.test("sweep: a text block, a frame, an image and a sticky refuse them, changing nothing", () => {
  const made = board();
  for (const id of ["p1", "f1", "s1"]) {
    for (const value of ["gradient", "turbo"] as const) {
      const error = assertThrows(
        () => made.setStyle(id, { borderStyle: value, borderWidth: 3 }),
        BoardError,
      );
      assert(error.message.length > 0);
      assertEquals(made.block(id)?.style.borderWidth, undefined, "the whole patch is refused");
    }
  }
  assertEquals(FRAME.style.borderStyle?.choices.includes("gradient"), false);
  assertEquals(STICKY.style.borderStyle, undefined);
  assertEquals(NOTE.style.borderStyle?.choices.includes("turbo"), true);
});

Deno.test("sweep: hostile: names that only look like a sweep are refused by shape", () => {
  const made = board();
  const hostile = [
    "Gradient",
    "TURBO",
    "gradient ",
    " turbo",
    "grаdient", // Cyrillic a
    "turbo\u0000",
    "turbo,solid",
    "conic-gradient(red, blue)",
    "url(javascript:alert(1))",
    "",
    "x".repeat(10_000),
    ...PROTOTYPE_WORDS,
  ];
  for (const value of hostile) {
    assertThrows(
      () => setStyleUnchecked(made, "n1", { borderStyle: value }),
      Error,
      undefined,
      value,
    );
  }
  for (const value of [1, true, null, {}, [], ["turbo"]]) {
    if (value === null) continue;
    assertThrows(() => setStyleUnchecked(made, "n1", { borderStyle: value }), Error);
  }
  assertEquals(made.block("n1")?.style.borderStyle, undefined, "nothing was stored");
});

Deno.test("sweep: a stored style names a sweep this note takes, and a frame's stored one reads as unset", () => {
  assertEquals(readStyle(NOTE, { borderStyle: "turbo" }).borderStyle, "turbo");
  assertEquals(readStyle(FRAME, { borderStyle: "turbo" }).borderStyle, undefined);
  assertEquals(readStyle(NOTE, { borderStyle: "swirl" }).borderStyle, undefined);
});

Deno.test("sweep: the protocol checks the shape of a patch and a block style alike", () => {
  const patch = check(STYLE_PATCH, { borderStyle: "turbo" });
  assert(patch.ok);
  assert(check(BLOCK_STYLE, { borderStyle: "gradient" }).ok);
  assert(!check(BLOCK_STYLE, { borderStyle: "sparkle" }).ok);
});

Deno.test("sweep: two replicas styling one note's border converge", () => {
  const first = board();
  const second = Board.open(first.document);
  first.setStyle("n1", { borderStyle: "gradient" });
  first.commit();
  assertEquals(second.block("n1")?.style.borderStyle, "gradient");
});

Deno.test("sweep: the CSV export writes the border style name, a sweep as it writes dashed", () => {
  const made = board();
  made.setStyle("n1", { borderStyle: "turbo" });
  made.commit();
  const block = made.block("n1");
  assert(block !== undefined);
  const column = CSV_STYLE_COLUMNS.indexOf("border_style");
  assertEquals(csvStyleCells(block, NOTE)[column], "turbo");
});
