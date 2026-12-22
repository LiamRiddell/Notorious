/**
 * @module
 * Tests of a swept border as the canvas reads it (#558, ADR-0250): `gradient` and `turbo` read
 * as a solid line with an effect named, so the canvas draws the border solid, in its color, at
 * every zoom; a border style a kind does not take, or one that is no style, reads as plain.
 */
import { assertEquals } from "@std/assert";
import { Graphics } from "pixi.js";
import { PROTOTYPE_WORDS } from "#test-kit";
import { FRAME, NOTE } from "@notorious/model/blocks";
import { BLOCK_DRAWINGS } from "../src/blocks/registry.ts";
import { dashOf, effectOf, shapeLook } from "../src/blocks/styleLook.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";

/**
 * A note with a style.
 */
function note(style: unknown): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 200,
    h: 120,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: Object.freeze(Object(style)),
  };
}

const OWN = {
  fill: FALLBACK_THEME.card,
  border: FALLBACK_THEME.border,
  borderWidth: 1,
  radius: 14,
  foreground: FALLBACK_THEME.border,
  font: "sans",
  textSize: 14,
} as const;

Deno.test("sweep look: gradient and turbo read as a solid line with the effect named", () => {
  for (const style of ["gradient", "turbo"] as const) {
    const look = shapeLook(NOTE, { borderStyle: style }, FALLBACK_THEME, OWN);
    assertEquals(look.borderStyle, "solid", style);
    assertEquals(look.borderEffect, style);
  }
  for (const style of ["solid", "dashed", "dotted"] as const) {
    const look = shapeLook(NOTE, { borderStyle: style }, FALLBACK_THEME, OWN);
    assertEquals(look.borderStyle, style);
    assertEquals(look.borderEffect, "none");
  }
  assertEquals(shapeLook(NOTE, {}, FALLBACK_THEME, OWN).borderEffect, "none");
});

Deno.test("sweep look: a kind that does not take a sweep reads it as plain", () => {
  const look = shapeLook(FRAME, { borderStyle: "turbo" }, FALLBACK_THEME, OWN);
  assertEquals(look.borderEffect, "none");
  assertEquals(look.borderStyle, "solid");
});

Deno.test("sweep look: hostile border styles read as plain", () => {
  for (const value of ["Turbo", "turbo ", 7, null, {}, ["turbo"], ...PROTOTYPE_WORDS]) {
    const look = shapeLook(NOTE, { borderStyle: value }, FALLBACK_THEME, OWN);
    assertEquals(look.borderEffect, "none", String(value));
    assertEquals(look.borderStyle, "solid", String(value));
  }
  assertEquals(dashOf(undefined), "solid");
  assertEquals(effectOf(undefined), "none");
  assertEquals(effectOf("dashed"), "none");
});

Deno.test("sweep look: a swept border is drawn as one solid stroke, near and far", () => {
  const plain = new Graphics();
  const swept = new Graphics();
  const shown = note({ borderStyle: "turbo", border: "blue", borderWidth: 3 });
  const reference = note({ borderStyle: "solid", border: "blue", borderWidth: 3 });
  BLOCK_DRAWINGS.note.drawShape(swept, shown, shown.h, FALLBACK_THEME, false);
  BLOCK_DRAWINGS.note.drawShape(plain, reference, reference.h, FALLBACK_THEME, false);
  const actions = (card: Graphics) => card.context.instructions.map((each) => each.action);
  assertEquals(actions(swept), actions(plain));
  assertEquals(actions(swept).filter((each) => each === "stroke").length, 1);
  swept.destroy();
  plain.destroy();
  const far = new Graphics();
  BLOCK_DRAWINGS.note.drawShape(far, shown, shown.h, FALLBACK_THEME, true);
  far.destroy();
});
