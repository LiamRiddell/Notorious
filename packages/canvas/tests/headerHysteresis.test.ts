/**
 * @module
 * Tests for the hysteresis of a block header's form and the fade of a title that comes back
 * (design specification 3.2 and 3.9): a slow zoom across a threshold never flickers.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { HEADER_FULL_LEAST, HEADER_GAP_PIXELS, HEADER_HIDE_WIDTH } from "../src/blockHeaders.ts";
import { forgetForms, MAX_REMEMBERED_FORMS, steadyForm } from "../src/headerHysteresis.ts";

const HIDE = HEADER_HIDE_WIDTH;

Deno.test("header form: growing waits a step past the threshold, shrinking does not (§3.2)", () => {
  forgetForms();
  // Shrinking: full until it falls under the full width, then chip, then hidden under 32.
  assertEquals(steadyForm("a", 300, HIDE), "full");
  assertEquals(steadyForm("a", HEADER_FULL_LEAST, HIDE), "full");
  assertEquals(steadyForm("a", HEADER_FULL_LEAST - 1, HIDE), "chip");
  // Growing back: still the chip until the width reaches the full width plus the step.
  assertEquals(steadyForm("a", HEADER_FULL_LEAST, HIDE), "chip");
  assertEquals(steadyForm("a", HEADER_FULL_LEAST + HEADER_GAP_PIXELS - 1, HIDE), "chip");
  assertEquals(steadyForm("a", HEADER_FULL_LEAST + HEADER_GAP_PIXELS, HIDE), "full");
  // And the chip goes under the hide width, and returns a step past it.
  assertEquals(steadyForm("b", 60, HIDE), "chip");
  assertEquals(steadyForm("b", HIDE - 1, HIDE), null);
  assertEquals(steadyForm("b", HIDE, HIDE), null);
  assertEquals(steadyForm("b", HIDE + HEADER_GAP_PIXELS - 1, HIDE), null);
  assertEquals(steadyForm("b", HIDE + HEADER_GAP_PIXELS, HIDE), "chip");
});

Deno.test("header form: a header seen first, or a jump, takes the plain form", () => {
  forgetForms();
  assertEquals(steadyForm("c", HEADER_FULL_LEAST, HIDE), "full", "first seen at the threshold");
  assertEquals(steadyForm("d", HIDE, HIDE), "chip");
  // Hidden to full in one step (a fit) is no growth of a step: it is full.
  assertEquals(steadyForm("e", 5, HIDE), null);
  assertEquals(steadyForm("e", 400, HIDE), "full");
  // Each block remembers its own form.
  assertEquals(steadyForm("f", 40, HIDE), "chip");
  assertEquals(steadyForm("g", 95, HIDE), "full");
  assertEquals(steadyForm("f", 40, HIDE), "chip");
});

Deno.test("header form: widths that are not numbers show none, and hostile ids are only keys (adversarial)", () => {
  forgetForms();
  for (const width of [Number.NaN, Number.NEGATIVE_INFINITY, -1, 0]) {
    assertEquals(steadyForm("n", width, HIDE), null, String(width));
  }
  for (const edge of NUMERIC_EDGES) {
    const form = steadyForm("n", edge, HIDE);
    assertEquals(form === null || edge >= HIDE, true, String(edge));
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(steadyForm(word, 300, HIDE), "full", word);
    assertEquals(steadyForm(word, 60, HIDE), "chip", word);
  }
  assertEquals(Object.hasOwn(Object.prototype, "full"), false);
});

Deno.test("header form: the memory starts again past its bound, never growing without end", () => {
  forgetForms();
  for (let at = 0; at < MAX_REMEMBERED_FORMS + 10; at++) steadyForm(`b${at}`, 300, HIDE);
  // After the clear a header seen at the threshold takes the plain form, as a new one does.
  assertEquals(steadyForm("b0", HEADER_FULL_LEAST, HIDE), "full");
  forgetForms();
});
