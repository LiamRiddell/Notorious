/**
 * @module
 * Tests of choosing a color (#202): the hex field's reading at every edge and against hostile
 * text, the recent row, the grid's keys at its edges, each swatch's name, and the popover drawn
 * for a sticky, the board, a mixed selection, an empty brand section and fifty brand colors.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  BOARD_PALETTE_NAMES,
  gridMove,
  MAX_RECENT_COLORS,
  parseHexInput,
  rememberColor,
  STICKY_PALETTE_NAMES,
  SWATCHES_PER_ROW,
  swatchLabel,
} from "../module.ts";
import {
  BoardStylePopover,
  type BoardStylePopoverProps,
  opacityPercent,
  sliderAccepts,
  STYLE_PARTS,
  swatchFill,
  wholeThickness,
} from "../colors.ts";

Deno.test("hex field: three and six digits in any case, with or without # and spaces", () => {
  const read: readonly [string, string][] = [
    ["#abc", "#aabbcc"],
    ["ABC", "#aabbcc"],
    ["#AaBbCc", "#aabbcc"],
    ["  #1a2b3c  ", "#1a2b3c"],
    ["000", "#000000"],
    ["#FFFFFF", "#ffffff"],
  ];
  for (const [typed, stored] of read) assertEquals(parseHexInput(typed), stored, typed);
});

Deno.test("hex field: hostile: names, other lengths, markup and look-alikes are refused", () => {
  const refused: unknown[] = [
    "",
    "   ",
    "#",
    "red",
    "#12345",
    "#1234",
    "#11223344",
    "11223344",
    "<b>",
    "rgb(1, 2, 3)",
    "#ggg",
    "＃abc",
    "#аbс",
    "# abc",
    "a".repeat(10_000),
    `#${"a".repeat(10_000)}`,
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    null,
    7,
    {},
  ];
  for (const typed of refused) assertEquals(parseHexInput(typed), null, String(typed).slice(0, 40));
});

Deno.test("recent colors: newest first, none twice, at most eight, custom colors only", () => {
  let recent: readonly string[] = [];
  for (let index = 0; index < 12; index++) {
    recent = rememberColor(recent, `#0000${index.toString(16).padStart(2, "0")}`);
  }
  assertEquals(recent.length, MAX_RECENT_COLORS);
  assertEquals(recent[0], "#00000b");
  recent = rememberColor(recent, "#000008");
  assertEquals(recent.slice(0, 2), ["#000008", "#00000b"]);
  assertEquals(new Set(recent).size, recent.length);
  for (const value of ["pink", "#ABCDEF", "", "__proto__", null]) {
    assertEquals(rememberColor(recent, value), recent, String(value));
  }
});

Deno.test("swatch grid: the arrows wrap at every edge, Home and End go to the ends", () => {
  const count = 17;
  assertEquals(gridMove(0, count, "ArrowLeft"), 16);
  assertEquals(gridMove(16, count, "ArrowRight"), 0);
  assertEquals(gridMove(7, count, "ArrowRight"), 8);
  assertEquals(gridMove(3, count, "ArrowUp"), 3 - SWATCHES_PER_ROW + count);
  assertEquals(gridMove(12, count, "ArrowDown"), (12 + SWATCHES_PER_ROW) % count);
  assertEquals([gridMove(9, count, "Home"), gridMove(2, count, "End")], [0, 16]);
  assertEquals(gridMove(4, count, "Enter"), null);
  assertEquals(gridMove(0, 0, "ArrowRight"), null, "an empty grid moves nowhere");
  assertEquals(gridMove(Number.NaN, count, "ArrowRight"), 1, "a lost focus starts at the first");
  assertEquals(gridMove(99, count, "ArrowLeft"), 16);
  // Fifty brand colors: six full rows and a short one, walked all the way round.
  let at = 0;
  for (let step = 0; step < 50; step++) at = gridMove(at, 50, "ArrowRight") ?? -1;
  assertEquals(at, 0);
  assertEquals(gridMove(48, 50, "ArrowDown"), (48 + SWATCHES_PER_ROW) % 50);
});

Deno.test("swatches: each has a name a person reads and a fill from the theme's tokens", () => {
  assertEquals(swatchLabel("light_yellow"), "Light yellow");
  assertEquals(swatchLabel("#1a2b3c"), "Custom #1a2b3c");
  assertEquals(swatchLabel("none"), "No color");
  assertEquals(swatchFill("pink"), "var(--board-color-pink)");
  assertEquals(swatchFill("#1a2b3c"), "#1a2b3c");
  assertStringIncludes(swatchFill("none"), "var(--destructive)");
  assertEquals(swatchFill("__proto__"), "transparent");
  assertEquals(swatchFill("auto"), "transparent", "auto is no swatch of its own");
});

Deno.test("swatches: a sticky's colors are drawn as the papers its stickies are (ADR-0442)", () => {
  assertEquals(swatchFill("pink", "sticky"), "var(--board-sticky-pink)");
  assertEquals(swatchFill("light_yellow", "sticky"), "var(--board-sticky-light-yellow)");
  assertEquals(swatchFill("pink", "board"), "var(--board-color-pink)", "a shape keeps the palette");
  assertEquals(swatchFill("pink", "highlight"), "var(--board-color-pink)");
  // A brand or custom color is the same in either palette; anything else is no swatch.
  assertEquals(swatchFill("#1a2b3c", "sticky"), "#1a2b3c");
  assertStringIncludes(swatchFill("none", "sticky"), "var(--destructive)");
  for (const word of PROTOTYPE_WORDS) assertEquals(swatchFill(word, "sticky"), "transparent");
  assertEquals(swatchFill("pink​", "sticky"), "transparent", "a look-alike name");
  assertEquals(swatchFill("var(--x)", "sticky"), "transparent", "a script-shaped value");
});

Deno.test("sliders: thickness 1 to 24 and opacity in whole tens, anything else a default", () => {
  assertEquals([wholeThickness(30), wholeThickness(Number.NaN), wholeThickness(2.6)], [24, 1, 3]);
  assertEquals([wholeThickness(0), wholeThickness(-5), wholeThickness(Infinity)], [1, 1, 1]);
  assertEquals([opacityPercent(1), opacityPercent(0.64), opacityPercent(0.05)], [100, 60, 10]);
  assertEquals([opacityPercent(-1), opacityPercent(7), opacityPercent(Number.NaN)], [0, 100, 100]);
  // Brand colors first, then the colors, then the sliders and lines (#1708, 4.4.2).
  assertEquals(STYLE_PARTS, [
    "brand",
    "colors",
    "opacity",
    "line",
    "thickness",
    "corners",
    "shape",
    "jumps",
  ]);
});

/**
 * The popover drawn to markup with `changes` over a sticky's defaults.
 */
function popover(changes: Partial<BoardStylePopoverProps> = {}): string {
  return renderToStaticMarkup(
    <BoardStylePopover
      label="Sticky color"
      parts={["colors"]}
      color="pink"
      palette="sticky"
      onPreview={() => {}}
      onCommit={() => {}}
      {...changes}
    />,
  );
}

/**
 * How many swatches a popover's markup draws.
 */
function swatches(html: string): number {
  return html.split("data-swatch=").length - 1;
}

Deno.test("popover: a sticky's sixteen colors, the current one checked, no custom and no none", () => {
  const html = popover();
  assertEquals(swatches(html), STICKY_PALETTE_NAMES.length);
  assertStringIncludes(html, `aria-label="Pink"`);
  assertStringIncludes(html, `aria-checked="true"`);
  assertStringIncludes(html, "nui-style-popover__check", "the color now carries a check");
  assert(!html.includes("No color") && !html.includes("Add a custom color"));
  assert(!html.includes("Brand colors") && !html.includes("Opacity"), "colors alone");
  // Each swatch is the paper a sticky of its color is drawn on, never the board palette's.
  assertStringIncludes(html, "var(--board-sticky-pink)");
  assert(!html.includes("--board-color-"), "no board palette token in a sticky's popover");
  assertStringIncludes(popover({ palette: "board" }), "var(--board-color-pink)");
});

Deno.test("popover: brand colors first, then all colors, opacity, lines and thickness, no hex (#1708)", () => {
  const html = popover({
    parts: ["colors", "brand", "opacity", "thickness", "line"],
    palette: "board",
    allowNone: true,
    allowCustom: true,
    line: "dashed",
    thickness: 4,
    opacity: 1,
    recent: ["#1a2b3c", "pink", "#ABCDEF"],
  });
  const order = ["Brand colors", "All colors", "Opacity", "Line style", "Thickness"];
  const places = order.map((words) => html.indexOf(words));
  assert(
    places.every((place, index) => place >= 0 && place > (places[index - 1] ?? -1)),
    order.join(),
  );
  assertStringIncludes(html, ">100%<", "Opacity reads 100%");
  assertStringIncludes(html, "Add colors");
  assertStringIncludes(html, `aria-pressed="true" aria-label="Dashed"`);
  assertEquals(swatches(html), BOARD_PALETTE_NAMES.length + 1 + 1, "the palette, none, recent");
  assertStringIncludes(html, `aria-label="No color"`);
  assertStringIncludes(html, `aria-label="Custom #1a2b3c"`);
  assertStringIncludes(html, `aria-label="Add a custom color"`);
  assert(!html.includes(`aria-label="Custom color"`), "no hex field until + is pressed");
  assertStringIncludes(html, "nui-style-popover__grid", "the kit's four column grid");
});

Deno.test("popover: a mixed selection checks nothing and its sliders read Mixed", () => {
  const html = popover({
    color: "mixed",
    palette: "board",
    parts: ["line", "thickness", "opacity", "colors"],
    line: "mixed",
    thickness: "mixed",
    opacity: "mixed",
  });
  assert(!html.includes(`aria-checked="true"`));
  assert(!html.includes(`aria-pressed="true"`));
  assertEquals(html.split(">Mixed<").length - 1, 2);
  assertStringIncludes(html, `data-mixed="true"`);
});

Deno.test("popover: brand colors when the vault has some, hostile values left out", async () => {
  assert(!popover({ parts: ["brand"], brand: [] }).includes("data-swatch"));
  const brand = Array.from({ length: 51 }, (_, index) => ({
    id: `b${index}`,
    name: `Brand ${index}`,
    hex: `#${index.toString(16).padStart(6, "0")}`,
  }));
  const stray = [{ id: "x", name: "Odd", hex: "not a color" }, {
    id: "y",
    name: "Twin",
    hex: "#000000",
  }];
  const html = popover({ parts: ["brand", "colors"], brand: [...brand, ...stray] });
  assertStringIncludes(html, "Brand colors");
  // Fifty at most, a color that is no hex and a second of one hex left out, each named.
  assertEquals(swatches(html), STICKY_PALETTE_NAMES.length + 50);
  // A swatch names itself in the one tooltip (data-tip), never a native title.
  assertStringIncludes(html, `data-tip="Brand 0, #000000"`);
  assert(!html.includes("Twin") && !html.includes("Brand 50,"));
  await expectPrototypeUntouched(() =>
    popover({
      parts: ["brand", "colors"],
      brand: PROTOTYPE_WORDS.map((word) => ({ id: word, name: word, hex: word })),
      color: "__proto__",
    })
  );
  // Parts from code written in JavaScript: an unknown part, a prototype name and a number.
  const odd = renderToStaticMarkup(
    Reflect.apply(createElement, undefined, [BoardStylePopover, {
      label: "Color",
      parts: ["__proto__", "colors", 7],
      color: "pink",
      palette: "sticky",
      onPreview: () => {},
      onCommit: () => {},
    }]),
  );
  assertEquals(swatches(odd), STICKY_PALETTE_NAMES.length, "unknown parts draw nothing");
});

Deno.test("sliders: hostile: NaN, infinities, values past either end and text are never taken", () => {
  for (const value of [Number.NaN, Infinity, -Infinity, -1, 25, 1e308, "5", null, undefined, {}]) {
    assertEquals(sliderAccepts(value, 1, 24), false, String(value));
  }
  for (const value of [1, 12, 24, 12.5]) assertEquals(sliderAccepts(value, 1, 24), true);
  assertEquals(sliderAccepts(0, 0, 100), true, "the low end is a value");
});

Deno.test("popover: opened with the pointer it leaves the keyboard where it was", () => {
  const props: BoardStylePopoverProps = {
    label: "Fill",
    parts: ["opacity", "colors"],
    palette: "board",
    color: "pink",
    opacity: 1,
    onPreview: () => {},
    onCommit: () => {},
  };
  // Both draw the same popover; which one takes the keyboard is an effect, not markup.
  const keyboard = renderToStaticMarkup(createElement(BoardStylePopover, props));
  const pointer = renderToStaticMarkup(
    createElement(BoardStylePopover, { ...props, autoFocus: false }),
  );
  assertEquals(pointer, keyboard);
});
