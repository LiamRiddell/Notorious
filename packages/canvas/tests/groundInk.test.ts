/**
 * @module
 * The ink drawn straight on a board that has a background of its own (#222, ADR-0254): a text
 * block's words and a pen stroke with no color take the theme's `groundInk` when it has one, so
 * they read on a black ground, and the card foreground when it has none; a color the block names
 * wins over both, and a block that sits on a fill of its own (a note, a sticky) keeps the card's
 * ink.
 */
import { assert, assertEquals } from "@std/assert";
import { colorToHex, contrastRatio } from "@notorious/common";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { BLOCK_DRAWINGS } from "../src/blocks/registry.ts";
import { paletteInk, strokePaint } from "../src/inkPaint.ts";
import { type SceneTheme } from "../src/sceneTheme.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A block of `kind` at the origin with `style`.
 */
function block(kind: string, style: SceneBlock["style"] = NO_STYLE): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 60,
    title: "",
    text: "Words",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style,
  };
}

/**
 * The fallback theme on a black ground, with white ink.
 */
const ON_BLACK: SceneTheme = { ...FALLBACK_THEME, canvas: 0x000000, groundInk: 0xffffff };

/**
 * The color a text block's words are drawn in, in `theme`.
 */
function textInk(theme: SceneTheme, style?: SceneBlock["style"]): number | undefined {
  const drawing = BLOCK_DRAWINGS.textBlock;
  return drawing.textLook(block("textBlock", style), theme).body?.color;
}

Deno.test("ground ink: a text block's words take the ground's ink, and the card's without one", () => {
  assertEquals(textInk(ON_BLACK), 0xffffff);
  assertEquals(textInk(FALLBACK_THEME), FALLBACK_THEME.cardForeground);
  assertEquals(FALLBACK_THEME.groundInk, undefined);
});

Deno.test("ground ink: a color the text block names wins over the ground's ink", () => {
  assertEquals(textInk(ON_BLACK, { ...NO_STYLE, textColor: "#ff0000" }), 0xff0000);
});

Deno.test("ground ink: a pen stroke with no color takes it, one with a color keeps its own", () => {
  assertEquals(strokePaint(block("stroke"), ON_BLACK).color, 0xffffff);
  assertEquals(strokePaint(block("stroke"), FALLBACK_THEME).color, FALLBACK_THEME.cardForeground);
  assertEquals(
    strokePaint(block("stroke", { ...NO_STYLE, border: "#00ff00" }), ON_BLACK).color,
    0x00ff00,
  );
});

Deno.test("ground ink: a note keeps the card's ink, since it sits on a fill of its own", () => {
  const drawing = BLOCK_DRAWINGS.note;
  assertEquals(
    drawing.textLook(block("note"), ON_BLACK).body?.color,
    FALLBACK_THEME.cardForeground,
  );
});

Deno.test("stroke ink: a neutral palette color takes its fill or its ink, whichever stands out more, a hue keeps its own (parity_16, #3404)", () => {
  // The dark theme: the card color is near black, so "White" as a fill would vanish.
  const dark: SceneTheme = {
    ...FALLBACK_THEME,
    canvas: 0x111113,
    palette: new Map([["white", { fill: 0x151517, ink: 0xf4f4f1 }], [
      "yellow",
      { fill: 0x574414, ink: 0xffe7a3 },
    ]]),
  };
  const white = block("stroke", { ...NO_STYLE, border: "white" });
  assertEquals(strokePaint(white, dark).color, 0xf4f4f1);
  // A hue keeps its own: the dark theme's deep yellow, lightened only as far as it takes to stand
  // out, is still a yellow (red and green over blue), not the pale ink.
  const yellow = paletteInk("yellow", dark) ?? 0;
  assert((yellow >> 16) > (yellow & 255) && (yellow >> 8 & 255) > (yellow & 255), "a yellow");
  assert(contrastRatio(colorToHex(yellow), colorToHex(dark.canvas)) >= 3, "it stands out");
  // On a light board a fill that stands out stays the fill.
  const light: SceneTheme = {
    ...FALLBACK_THEME,
    canvas: 0xfbfbfa,
    palette: new Map([["red", { fill: 0xd92d20, ink: 0xffffff }]]),
  };
  assertEquals(paletteInk("red", light), 0xd92d20);
  // No palette color: none, so the stroke falls to a hex, auto or the theme's ink.
  for (const color of [undefined, "auto", "#00ff00", "__proto__", "Yellow"]) {
    assertEquals(paletteInk(color, dark), undefined, String(color));
  }
});
