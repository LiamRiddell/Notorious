/**
 * @module
 * Tests of a note's swept border on its card (#558, ADR-0250): `gradient` is a transparent
 * border over a conic sweep, painted from the border's color through violet and pink and back to
 * it; `turbo` is the same with a turning angle where the page can adopt a stylesheet and the
 * viewer has not asked for less motion; a border with no color, a thin one, a fill with an
 * opacity and hostile styles all read as a card, never as broken CSS.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { FRAME, NO_STYLE, NOTE } from "@notorious/model/blocks";
import { extraChoices } from "../src/blocks/shared/styleSections.ts";
import {
  forgetSweepMotion,
  MIN_SWEEP_WIDTH,
  SWEEP_ANGLE,
  sweepAnimation,
  sweepOf,
  sweepStops,
  sweptBorder,
} from "../src/blocks/shared/borderSweep.ts";
import { cardStyle } from "../src/blocks/shared/cardStyle.ts";

Deno.test("sweep card: gradient is a transparent border over a conic sweep", () => {
  const css = cardStyle(NOTE, { borderStyle: "gradient", border: "blue", borderWidth: 3 });
  assertEquals(css.borderStyle, "solid");
  assertEquals(css.borderColor, "transparent");
  assertEquals(css.borderWidth, "3px");
  const background = String(css.background);
  assertStringIncludes(background, "padding-box");
  assertStringIncludes(background, "conic-gradient(from var(--notorious-sweep-angle, 0deg)");
  assertStringIncludes(background, "border-box");
  assertEquals(css.animation, undefined, "gradient is still");
});

Deno.test("sweep card: the sweep runs from the border's color through violet and pink back", () => {
  assertEquals(
    sweepStops("var(--board-color-red)"),
    "var(--board-color-red), var(--board-color-violet), var(--board-color-pink), " +
      "var(--board-color-red)",
  );
  assertStringIncludes(sweepStops(undefined), "var(--board-color-blue), ");
  const css = cardStyle(NOTE, { borderStyle: "gradient", border: "#ff8800" });
  assertStringIncludes(String(css.background), "#ff8800, var(--board-color-violet)");
});

Deno.test("sweep card: a swept border is at least MIN_SWEEP_WIDTH wide", () => {
  assertEquals(cardStyle(NOTE, { borderStyle: "turbo" }).borderWidth, `${MIN_SWEEP_WIDTH}px`);
  assertEquals(
    cardStyle(NOTE, { borderStyle: "turbo", borderWidth: 0 }).borderWidth,
    `${MIN_SWEEP_WIDTH}px`,
  );
  assertEquals(cardStyle(NOTE, { borderStyle: "turbo", borderWidth: 9 }).borderWidth, "9px");
});

Deno.test("sweep card: the fill shows inside, at its opacity, else the kit's card color", () => {
  const filled = cardStyle(NOTE, { borderStyle: "gradient", fill: "pink", fillOpacity: 0.5 });
  assertStringIncludes(
    String(filled.background),
    "linear-gradient(color-mix(in srgb, var(--board-color-pink) 50%, transparent)",
  );
  assertStringIncludes(
    String(cardStyle(NOTE, { borderStyle: "gradient" }).background),
    "linear-gradient(var(--card), var(--card)) padding-box",
  );
});

Deno.test("sweep card: a border with no color is a plain solid line, not a sweep", () => {
  const css = cardStyle(NOTE, { borderStyle: "turbo", border: "none" });
  assertEquals(css.borderStyle, "solid");
  assertEquals(css.animation, undefined);
  assertEquals(String(css.background ?? "").includes("conic"), false);
});

Deno.test("sweep card: styles that are not sweeps are as before", () => {
  assertEquals(cardStyle(NOTE, { borderStyle: "dashed" }).borderStyle, "dashed");
  assertEquals(cardStyle(NOTE, { borderStyle: "dotted" }).borderStyle, "dotted");
  assertEquals(cardStyle(NOTE, {}).borderStyle, undefined);
  // A kind that does not take a sweep draws none.
  const frame = cardStyle(FRAME, { borderStyle: "turbo" });
  assertEquals(frame.borderColor, undefined);
  assertEquals(String(frame.background ?? "").includes("conic"), false);
});

Deno.test("sweep card: hostile border styles never reach the CSS", () => {
  for (const value of ["conic-gradient(red, blue)", "url(x)", "Turbo", ...PROTOTYPE_WORDS, 7, {}]) {
    const css = cardStyle(NOTE, { borderStyle: value });
    assertEquals(css.borderStyle, undefined, String(value));
    assertEquals(css.background, undefined, String(value));
  }
  assertEquals(sweepOf("turbo"), "turbo");
  assertEquals(sweepOf("solid"), undefined);
  assertEquals(sweepOf(undefined), undefined);
});

/**
 * A block of a kind with its defaults.
 */
function made(id: string, kind: string): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

Deno.test("sweep menu: the border's sweeps are offered for notes only, and for every block", () => {
  assertEquals(extraChoices("borderStyle", [made("n1", "note")]), ["gradient", "turbo"]);
  assertEquals(extraChoices("borderStyle", [made("n1", "note"), made("n2", "note")]).length, 2);
  assertEquals(extraChoices("borderStyle", [made("n1", "note"), made("p1", "shape")]), []);
  assertEquals(extraChoices("borderStyle", [made("n1", "note"), made("x1", "unknown")]), []);
  assertEquals(extraChoices("borderStyle", []), []);
  assertEquals(extraChoices("borderWidth", [made("n1", "note")]), []);
});

Deno.test("sweep card: turbo turns only where the page can adopt a stylesheet", () => {
  forgetSweepMotion();
  // The test runtime has no document, so a turning border stays still and says nothing wrong.
  assertEquals(sweepAnimation(), undefined);
  const css = sweptBorder("turbo", undefined, "var(--card)", 2);
  assertEquals(css.animation, undefined);
  assert(String(css.background).includes(SWEEP_ANGLE));
  forgetSweepMotion();
});
