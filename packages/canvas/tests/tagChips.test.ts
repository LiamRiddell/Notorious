/**
 * @module
 * Tests of a sticky's chips (#231, ADR-0123): the row along its bottom edge, whole chips while they
 * fit, the last cut with an ellipsis and the rest left out; nothing for a block with none or too
 * small to hold one; long, script-shaped and right-to-left names kept inside it; the room the row
 * takes from the sticky's text, on the canvas as on the page; and the copied image painting each
 * chip.
 */
import {
  STICKY_AUTHOR_ROOM,
  STICKY_DRAWING,
  STICKY_TAG_ROW,
  stickyFit,
  stickyTagRoom,
} from "#sticky-drawing";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock, SceneChip } from "../src/blockSprite/spriteTypes.ts";
import { CHIP_GAP, CHIP_HEIGHT, CHIP_PADDING, chipRow } from "../src/tagChips.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { type ImageContext, paintBlock } from "../src/selectionImage.ts";

/**
 * Every character 6 wide at the chip's size.
 */
const SIX = () => 6;

/**
 * A chip of `name` in red.
 */
function chip(name: string, id = name): SceneChip {
  return { id, name, color: "red" };
}

/**
 * A sticky with its defaults filled in.
 */
function sticky(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s1",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 240,
    h: 240,
    title: "",
    text: "Plan the launch",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("chips: whole chips along the bottom, the last cut with an ellipsis, the rest out", () => {
  const size = { w: 240, h: 240 };
  const row = chipRow([chip("Risk"), chip("Idea")], size, 12, SIX);
  assertEquals(row.map((one) => [one.x, one.y, one.w, one.text]), [
    [12, 240 - 12 - CHIP_HEIGHT, 4 * 6 + CHIP_PADDING * 2, "Risk"],
    [12 + 40 + CHIP_GAP, 240 - 12 - CHIP_HEIGHT, 4 * 6 + CHIP_PADDING * 2, "Idea"],
  ]);
  const long = chipRow([chip("Risk"), chip("x".repeat(100)), chip("Never")], size, 12, SIX);
  assertEquals(long.length, 2, "the third has no room");
  const cut = long[1];
  assert(cut !== undefined && cut.text.endsWith("…"), cut?.text);
  assertEquals(cut.x + cut.w, 240 - 12, "cut at the padding");
});

Deno.test("chips: none for no chips, an empty list or a block too small to hold one", () => {
  assertEquals(chipRow(undefined, { w: 240, h: 240 }, 12, SIX), []);
  assertEquals(chipRow([], { w: 240, h: 240 }, 12, SIX), []);
  assertEquals(chipRow([chip("Risk")], { w: 40, h: 240 }, 12, SIX), [], "too narrow");
  assertEquals(chipRow([chip("Risk")], { w: 240, h: 30 }, 12, SIX), [], "too short");
});

Deno.test("hostile: long, script-shaped and right-to-left names stay inside the sticky", () => {
  for (
    const name of [
      "x".repeat(10_000),
      "<script>alert(1)</script>",
      "שלום ‮reversed",
      "\u{1f4a1}".repeat(50),
    ]
  ) {
    const row = chipRow([chip(name)], { w: 240, h: 240 }, 12, SIX);
    assertEquals(row.length, 1, name.slice(0, 10));
    const only = row[0];
    assert(only !== undefined && only.x + only.w <= 240 - 12, name.slice(0, 10));
    // A cut never leaves half of a character made of two.
    assert(only.text.isWellFormed(), name.slice(0, 10));
  }
});

Deno.test("chips: the row takes its room from the sticky's text, on the canvas as on the page", () => {
  const plain = sticky();
  const tagged = sticky({ chips: [chip("Risk")] });
  assertEquals([stickyTagRoom(plain), stickyTagRoom(tagged)], [0, STICKY_TAG_ROW]);
  assertEquals(stickyTagRoom(sticky({ chips: [] })), 0, "an empty list is no row");
  // A text that just fits without tags is set smaller, or clipped, with them.
  const text = "Plan the launch with the whole team and every partner before the end of the month";
  const without = stickyFit({ ...plain, text }, FALLBACK_THEME);
  const withTags = stickyFit({ ...tagged, text }, FALLBACK_THEME);
  assert(withTags.fontSize <= without.fontSize, `${withTags.fontSize} ${without.fontSize}`);
  // The lines are placed in the room above the row, and above the author line too when shown.
  assertEquals(STICKY_DRAWING.textLook(plain, FALLBACK_THEME).box, undefined);
  assertEquals(STICKY_DRAWING.textLook(tagged, FALLBACK_THEME).box?.h, 240 - STICKY_TAG_ROW);
  const both = sticky({ chips: [chip("Risk")], style: { showAuthor: true } });
  const look = STICKY_DRAWING.textLook(both, FALLBACK_THEME);
  assertEquals(look.box?.h, 240 - STICKY_TAG_ROW - STICKY_AUTHOR_ROOM);
  assert(look.title !== null, "the author line still drawn");
});

Deno.test("chips: the copied image paints each chip, a pill and its name", () => {
  // A context that records each call as text, its fields kept as set.
  const calls: string[] = [];
  const record = (name: string) => (...values: unknown[]) =>
    void calls.push(`${name}(${values.map((value) => String(value)).join(",")})`);
  const context: ImageContext = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "top",
    beginPath: record("beginPath"),
    closePath: record("closePath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    quadraticCurveTo: record("quadraticCurveTo"),
    bezierCurveTo: record("bezierCurveTo"),
    rect: record("rect"),
    roundRect: record("roundRect"),
    arc: record("arc"),
    ellipse: record("ellipse"),
    fill: record("fill"),
    stroke: record("stroke"),
    fillRect: record("fillRect"),
    fillText: record("fillText"),
    // Every character eight pixels wide, as rich text's runs measure them (#170).
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: record("save"),
    restore: record("restore"),
    translate: record("translate"),
    rotate: record("rotate"),
    scale: record("scale"),
    clip: record("clip"),
  };
  paintBlock(context, sticky({ chips: [chip("Risk"), chip("Idea")] }), FALLBACK_THEME);
  assert(calls.some((entry) => entry.startsWith("fillText(Risk,")), calls.join(" "));
  assert(calls.some((entry) => entry.startsWith("fillText(Idea,")), "Idea painted");
  const pills = calls.filter((entry) => entry.startsWith(`roundRect(`) && entry.endsWith(",10)"));
  assertEquals(pills.length, 2, "a pill for each chip");
});
