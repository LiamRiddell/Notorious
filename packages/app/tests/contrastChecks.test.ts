/**
 * @module
 * Tests of the style popover's contrast checks (#130): every palette fill's own ink reads at
 * 4.5:1 in both themes; an explicit text color is read against each selected block's fill in
 * light and in dark, a border against the board, a fill at an opacity over the board; the warning
 * names both ratios and never reads higher than they are; anything that is no color warns of
 * nothing.
 */
import { contrastRatio } from "@notorious/common";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { BOARD_COLORS, NO_STYLE } from "@notorious/model/blocks";
import { BOARD_PALETTE, color } from "@notorious/ui";
import {
  backgroundOf,
  borderContrast,
  contrastWarning,
  drawnColor,
  TEXT_CONTRAST,
  textContrast,
} from "../src/contrastChecks.ts";

/**
 * A block with its defaults filled in, a note unless it says.
 */
function block(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b",
    kind: "note",
    x: 0,
    y: 0,
    w: 300,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("contrast: every fill's own ink reads at 4.5:1 in both themes", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const name of BOARD_COLORS) {
      const { fill, ink } = BOARD_PALETTE[theme][name];
      const ratio = contrastRatio(fill, ink);
      assert(ratio >= TEXT_CONTRAST, `${name} in ${theme}: ${ratio}`);
    }
  }
});

Deno.test("contrast: a color is read in each theme's value, a custom one as it is", () => {
  assertEquals(drawnColor("pink", "light"), BOARD_PALETTE.light.pink.fill);
  assertEquals(drawnColor("pink", "dark"), BOARD_PALETTE.dark.pink.fill);
  assertEquals(drawnColor("#123456", "dark"), "#123456");
  for (const value of ["auto", "none", "mixed", "#fff", 0, null, ...PROTOTYPE_WORDS]) {
    assertEquals(drawnColor(value, "light"), undefined, String(value));
  }
});

Deno.test("contrast: text sits on the block's fill at its opacity over the board", () => {
  assertEquals(backgroundOf(block(), "light"), BOARD_PALETTE.light.white.fill, "a note's own");
  assertEquals(backgroundOf(block({ style: { fill: "none" } }), "dark"), color("canvas", "dark"));
  assertEquals(backgroundOf(block({ kind: "textBlock" }), "light"), color("canvas", "light"));
  const half = backgroundOf(block({ style: { fill: "#000000", fillOpacity: 0.5 } }), "light");
  assert(half !== "#000000" && /^#[0-9a-f]{6}$/.test(half), half);
});

Deno.test("contrast: text is read on every selected block, the lowest in each theme", () => {
  const white = block({ id: "w", style: { fill: "white" } });
  const yellow = block({ id: "y", style: { fill: "yellow" } });
  const both = textContrast([white, yellow], "yellow");
  assert(both !== null);
  assert(both.light < 1.5, "yellow on yellow is the lowest in light");
  assertEquals(textContrast([white], "auto"), null);
  assertEquals(textContrast([], "red"), null);
  // Black on white reads in light; on the dark theme's white, a deep fill, it does not.
  const black = textContrast([white], "#000000");
  assert(black !== null && black.light > 15 && black.dark < 2);
});

Deno.test("contrast: a border is read against the board in each theme", () => {
  const faint = borderContrast("light_gray");
  assert(faint !== null && faint.light < 3, `${faint?.light}`);
  const strong = borderContrast("#000000");
  assert(strong !== null && strong.light > 15);
  assertEquals(borderContrast("auto"), null);
  assertEquals(borderContrast("none"), null);
});

Deno.test("contrast: the warning names both ratios, cut to a tenth, and only when one is low", () => {
  const note = [block({ style: { fill: "white" } })];
  const warning = contrastWarning("textColor", "light_gray", note);
  assert(warning !== null && warning.startsWith("Low contrast: "), `${warning}`);
  assert(/in light, \d+\.\d:1 in dark\. Text reads at 4\.5:1\.$/.test(warning), warning);
  // A named black on a named white flips with it and reads in both; a custom black does not.
  assertEquals(contrastWarning("textColor", "black", note), null);
  assert(contrastWarning("textColor", "#000000", note)?.includes("in dark") === true);
  assertEquals(
    contrastWarning("textColor", "dark_blue", [block({ style: { fill: "light_blue" } })]),
    null,
  );
  assertEquals(contrastWarning("border", "dark_gray", []), null);
  assert(contrastWarning("border", "light_gray", [])?.endsWith("A border reads at 3:1.") === true);
  // 4.48 is written 4.4, never rounded up to read as enough.
  const words = contrastWarning("textColor", "#777777", [block({ style: { fill: "white" } })]);
  assert(words?.includes("4.4:1 in light") === true, `${words}`);
  assertEquals(contrastWarning("fill", "light_gray", note), null);
  assertEquals(contrastWarning(null, "light_gray", note), null);
});
