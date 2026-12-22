/**
 * @module
 * Tests of a card's ink (#130): a fill of the block's own, or a text color, sets the card's text
 * color, and every kit text token inside it (the title, muted words, Solve's highlighting and its
 * results) takes it, so all of it reads on the fill; a card with neither keeps the kit's own; a
 * custom fill's ink is whichever of black and white contrasts more.
 */
import { STICKY } from "#sticky-page";
import { contrastRatio } from "@notorious/common";
import { assert, assertEquals } from "@std/assert";
import { NOTE } from "@notorious/model/blocks";
import { cardStyle, cssInk } from "../src/blocks/shared/cardStyle.ts";

Deno.test("card ink: a fill of its own inks every text token inside the card", () => {
  const css = cardStyle(NOTE, { fill: "dark_gray" });
  assertEquals(css.color, "var(--board-color-dark-gray-ink)");
  for (const token of ["--foreground", "--card-foreground", "--muted-foreground", "--result"]) {
    assertEquals(css[`--${token.slice(2)}`], css.color, token);
  }
  assertEquals(css["--hl-unit"], css.color);
  assertEquals(css["--subtle-foreground"], undefined, "placeholders keep their own");
  assertEquals(css["--hl-error"], undefined, "an error keeps its red");
});

Deno.test("card ink: a text color inks the tokens too, at its opacity", () => {
  const css = cardStyle(NOTE, { textColor: "blue", textOpacity: 0.5 });
  assertEquals(css.color, "color-mix(in srgb, var(--board-color-blue) 50%, transparent)");
  assertEquals(css["--card-foreground"], css.color);
});

Deno.test("card ink: a card with no fill or text color keeps the kit's own", () => {
  const css = cardStyle(NOTE, {});
  assertEquals(css.color, undefined);
  assertEquals(css["--foreground"], undefined);
  assertEquals(cardStyle(NOTE, { fill: "none" })["--foreground"], undefined);
  // A sticky's own color is the kit's own, inked by the kit.
  assertEquals(cardStyle(STICKY, {})["--foreground"], undefined);
});

Deno.test("card ink: a custom fill's ink reads at 4.5:1, black or white", () => {
  for (const fill of ["#1a2b3c", "#f0e6d2", "#777777", "#757575", "#ffffff", "#000000"]) {
    const ink = cssInk(fill);
    assert(ink === "#000000" || ink === "#ffffff", `${fill}: ${ink}`);
    assert(contrastRatio(fill, ink) >= 4.5, `${fill} with ${ink}`);
  }
  // Hostile fills set no ink at all.
  for (const fill of ["url(x)", "red;", "#fff", "__proto__"]) {
    assertEquals(cssInk(fill), undefined, fill);
  }
});
