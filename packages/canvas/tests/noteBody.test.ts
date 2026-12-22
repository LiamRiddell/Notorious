/**
 * @module
 * Where a note's lines start in the middle drawing (#1838): the same place the kit's close card
 * starts them (inside the 1 pixel border, `card-padding-board` from the side, `space-2` from the
 * top), so the 35% level of detail swap moves no line, whatever the note holds.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { lineLayout } from "../src/blockSprite/lineLayout.ts";
import { type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { CARD_PADDING } from "../src/blocks/drawing.ts";
import { NOTE_BODY_INSET, noteTextStyle } from "../src/blocks/note.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A note of `text`, `w` by `h`, titled `title`.
 */
function note(text: string, w = 320, h = 180, title = ""): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w,
    h,
    title,
    text,
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * The layout of `block`'s lines as the middle drawing places them.
 */
function layoutOf(block: SceneBlock) {
  const look = drawingOf("note").textLook(block, FALLBACK_THEME);
  return lineLayout(block, [], look, noteTextStyle(block, FALLBACK_THEME), FALLBACK_THEME);
}

Deno.test("note body: the card padding is the kit's card-padding-board, 16", () => {
  // The token's value; the app's tests hold the token itself to it (tools/tests/tokens.test.ts).
  assertEquals(CARD_PADDING, 16);
});

Deno.test("note body: the first line starts inside the border and the padding, as the kit's card does", () => {
  const layout = layoutOf(note("Flights\nHotel"));
  assertEquals(layout.inset, CARD_PADDING + 1);
  assertEquals(layout.top, 8 + 1);
  assertEquals(layout.lineHeight, 24);
  assert(layout.halfLeading === true, "each glyph sits in the middle of its 24 row");
  assertEquals(NOTE_BODY_INSET.bottom, NOTE_BODY_INSET.top);
});

Deno.test("note body: a title never moves the lines, the header above the card carries it", () => {
  assertEquals(layoutOf(note("a", 320, 180, "Budget")).top, layoutOf(note("a")).top);
});

Deno.test("note body: the lines that fit are counted from the same top and bottom", () => {
  // 180 high: 9 above, 9 below, so 6 rows of 24 fit.
  const text = Array.from({ length: 12 }, (_, index) => `line ${index}`).join("\n");
  assertEquals(layoutOf(note(text, 320, 180)).lines.count, 6);
});

Deno.test("note body: a block with no usable size or text lays out without a crash", () => {
  for (const size of NUMERIC_EDGES) {
    const layout = layoutOf(note("x", size, size));
    assert(Number.isFinite(layout.top) && layout.lines.count >= 0);
  }
  for (const text of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    const layout = layoutOf(note(text));
    assertEquals(layout.inset, NOTE_BODY_INSET.x);
  }
});
