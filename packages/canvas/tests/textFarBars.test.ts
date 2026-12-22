/**
 * @module
 * A text block far out (`textFarBars.ts`, #1743, text.md section 18 item 2): one bar for each line,
 * 40% of the line's height and centered in it, as long as its words and never past the block's
 * room, a blank line without one. Boundary: no text, a block too short for its lines, a size that is
 * not a number. Hostile: a million lines, a million characters in one line, script and prototype
 * words, right to left text.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { NO_STYLE, TEXT_INSET } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { noteTextStyle } from "../src/blocks/note.ts";
import type { TextStyle } from "../src/blocks/drawing.ts";
import { FAR_BAR_SHARE, MAX_FAR_BARS, textFarBars } from "../src/textFarBars.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A text block of `text`, `w` by `h`.
 */
function textBlock(text: string, w = 300, h = 400): SceneBlock {
  return {
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w,
    h,
    title: "",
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
 * A text style at `size`, from a note's, which has every field a text drawing reads.
 */
function body(size: number): TextStyle {
  return { ...noteTextStyle(textBlock(""), FALLBACK_THEME), fontSize: size };
}

Deno.test("far bars: one bar a line, 40% of its height and centered in it", () => {
  const bars = textFarBars(textBlock("Big idea\nsecond"), body(20), "auto");
  assertEquals(bars.length, 2);
  const lineHeight = 20 * 1.4;
  assertEquals(bars[0]?.h, lineHeight * FAR_BAR_SHARE);
  assertEquals(bars[0]?.x, TEXT_INSET.x);
  assertEquals(bars[0]?.y, TEXT_INSET.y + (lineHeight - lineHeight * FAR_BAR_SHARE) / 2);
  assertEquals((bars[1]?.y ?? 0) - (bars[0]?.y ?? 0), lineHeight);
  // The longer words have the longer bar.
  assert((bars[0]?.w ?? 0) > 0 && (bars[0]?.w ?? 0) !== (bars[1]?.w ?? 0));
});

Deno.test("far bars: a blank line has none, and no text has none", () => {
  assertEquals(textFarBars(textBlock("one\n\nthree"), body(20), "auto").length, 2);
  assertEquals(textFarBars(textBlock(""), body(20), "auto"), []);
  assertEquals(textFarBars(textBlock("   \n  "), body(20), "auto"), []);
});

Deno.test("far bars: a bar is never longer than the room, and a fixed width wraps into more lines", () => {
  const words = "word ".repeat(40);
  const wide = textFarBars(textBlock(words, 200), body(20), "auto");
  assert(wide.every((bar) => bar.w <= 200 - TEXT_INSET.x * 2));
  const wrapped = textFarBars(textBlock(words, 200), body(20), "fixed");
  assert(wrapped.length > wide.length, "a fixed width wraps the paragraph into lines");
});

Deno.test("far bars: only the lines that fit the block's height have a bar", () => {
  const bars = textFarBars(textBlock("a\nb\nc\nd\ne\nf", 300, 60), body(20), "auto");
  assert(bars.length >= 1 && bars.length < 6);
  assert(bars.every((bar) => bar.y + bar.h <= 60));
});

Deno.test("far bars: a size that is not a number gives no bar", () => {
  for (const size of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(textFarBars(textBlock("text"), body(size), "auto"), []);
  }
});

Deno.test("far bars: hostile text is bars or none, a million lines cost only a screenful", () => {
  for (
    const text of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "<script>alert(1)</script>", "שלום עולם"]
  ) {
    for (const bar of textFarBars(textBlock(text), body(20), "auto")) {
      assert(bar.w >= 0 && bar.h > 0 && Number.isFinite(bar.y));
    }
  }
  const started = performance.now();
  const many = textFarBars(textBlock("x\n".repeat(1_000_000), 300, 100_000), body(20), "auto");
  assert(many.length <= MAX_FAR_BARS);
  const long = textFarBars(textBlock("x".repeat(1_000_000)), body(20), "auto");
  assertEquals(long.length, 1);
  assert((long[0]?.w ?? 0) <= 300 - TEXT_INSET.x * 2);
  assertFasterThan(performance.now() - started, 1_000, "huge texts cost only the lines that fit");
});
