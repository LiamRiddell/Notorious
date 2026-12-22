/**
 * @module
 * Tests of the style popover's layout under a short popover and beside the field: the Thickness
 * presets each keep the hit target and the row's share of its width (#1317), the colors
 * scroller keeps two full rows however short it is held (#1320), and where it scrolls to show the
 * checked swatch with its ring, at every edge and for numbers that are not measurements.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NUMERIC_EDGES } from "#test-kit";
import {
  BoardStylePopover,
  revealScrollTop,
  STYLE_SWATCH_COLUMNS,
  SWATCH_RING_REACH,
  SWATCH_ROWS_KEPT,
  SwatchScroll,
  swatchScrollFloor,
  ThicknessPresets,
} from "../colors.ts";

const IGNORE = () => {};

Deno.test("thickness presets: the group takes the row, each preset the hit target and the field's height", () => {
  const html = renderToStaticMarkup(
    createElement(ThicknessPresets, { value: 4, onPreview: IGNORE, onCommit: IGNORE }),
  );
  assertStringIncludes(html, 'class="flex min-w-0 flex-1 gap-1" role="group"');
  const presets = html.match(/<button[^>]*data-thickness="[0-9]+"[^>]*>/g) ?? [];
  assertEquals(presets.length, 4);
  for (const preset of presets) {
    assertStringIncludes(preset, "min-width:var(--hit-target-min)");
    assertStringIncludes(preset, "height:var(--control-sm)");
    // No hit area wider than the preset itself, which would reach over its neighbor.
    assert(!/class="[^"]*\bnui-hit\b/.test(preset), preset);
  }
  assertStringIncludes(html, 'data-thickness="4" data-state="on"');
});

Deno.test("colors scroller: two full rows kept, fewer when there are fewer", () => {
  assertEquals(SWATCH_ROWS_KEPT, 2);
  const two = "calc(var(--swatch-lg) * 2 + var(--space-3) * 1 + var(--space-1) * 2)";
  assertEquals(swatchScrollFloor(17), two, "the board's sixteen and No color");
  assertEquals(swatchScrollFloor(STYLE_SWATCH_COLUMNS + 1), two);
  const one = "calc(var(--swatch-lg) * 1 + var(--space-3) * 0 + var(--space-1) * 2)";
  assertEquals(swatchScrollFloor(STYLE_SWATCH_COLUMNS), one);
  assertEquals(swatchScrollFloor(1), one);
});

Deno.test("hostile: a count that is no number of cells keeps no rows, an infinite one two", () => {
  const none = "calc(var(--swatch-lg) * 0 + var(--space-3) * 0 + var(--space-1) * 2)";
  for (const count of [0, -0, -1, Number.NaN, -Infinity]) {
    assertEquals(swatchScrollFloor(count), none, `${count}`);
  }
  assertEquals(swatchScrollFloor(Infinity), swatchScrollFloor(100));
  for (const count of NUMERIC_EDGES) assert(!swatchScrollFloor(count).includes("NaN"), `${count}`);
});

Deno.test("colors scroller: marked for the toolbar's popup, its floor written on it", () => {
  const html = renderToStaticMarkup(
    createElement(SwatchScroll, { count: 21, current: "red", children: "swatches" }),
  );
  assertStringIncludes(html, 'class="nui-style-popover__scroll" data-popup-scroll=""');
  assertStringIncludes(html, "min-height:calc(var(--swatch-lg) * 2");
  const popover = renderToStaticMarkup(
    createElement(BoardStylePopover, {
      label: "Border",
      parts: ["colors"],
      palette: "board",
      color: "red",
      allowNone: true,
      allowCustom: true,
      onPreview: IGNORE,
      onCommit: IGNORE,
    }),
  );
  assertEquals(popover.match(/data-popup-scroll/g)?.length, 1, "one scroller");
});

/**
 * A scroller 84 tall whose top is at 100, scrolled to `scrollTop`, and a 32 pixel swatch at
 * `itemTop` in the window.
 */
function frame(itemTop: number, scrollTop = 0) {
  return { viewTop: 100, viewHeight: 84, scrollTop, itemTop, itemHeight: 32 };
}

Deno.test("reveal: a swatch and its ring in view stay where they are", () => {
  assertEquals(SWATCH_RING_REACH, 4);
  assertEquals(revealScrollTop(frame(104), SWATCH_RING_REACH), 0, "the top row, ring on padding");
  assertEquals(revealScrollTop(frame(148, 40), SWATCH_RING_REACH), 40, "its ring's bottom at 184");
});

Deno.test("reveal: below the view, scrolled just far enough; above it, scrolled back", () => {
  // The fifth row, at 280: its ring ends at 316, 132 past the view's bottom at 184.
  assertEquals(revealScrollTop(frame(280), SWATCH_RING_REACH), 132);
  // Scrolled past it: the ring's top at 98 is 2 above the view.
  assertEquals(revealScrollTop(frame(102, 50), SWATCH_RING_REACH), 48);
  // Taller than the view: its top first.
  const tall = { ...frame(300), itemHeight: 200 };
  assertEquals(revealScrollTop(tall, SWATCH_RING_REACH), 196);
  // Never above the scroller's top.
  assertEquals(revealScrollTop(frame(-500, 10), SWATCH_RING_REACH), 0);
});

Deno.test("hostile: numbers that are not measurements leave the scroller where it is", () => {
  for (const edge of [Number.NaN, Infinity, -Infinity]) {
    assertEquals(revealScrollTop({ ...frame(280, 12), viewTop: edge }, 4), 12, `${edge}`);
    assertEquals(revealScrollTop({ ...frame(280, 12), itemHeight: edge }, 4), 12, `${edge}`);
    assertEquals(revealScrollTop(frame(280, 12), edge), 12, `${edge}`);
    assertEquals(revealScrollTop(frame(280, edge), 4), 0, `scrolled to ${edge}`);
  }
  for (const edge of NUMERIC_EDGES) {
    const next = revealScrollTop({ ...frame(edge), viewHeight: edge }, edge);
    assert(Number.isFinite(next) && next >= 0, `${edge}`);
  }
  // A negative margin or height counts as none.
  assertEquals(revealScrollTop({ ...frame(150), itemHeight: -50 }, -4), 0);
});
