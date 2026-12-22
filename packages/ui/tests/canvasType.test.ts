/**
 * @module
 * Tests for the canvas faces' tokens and their scope on the board (ADR-0415): `font-canvas` and
 * `font-canvas-mono` name Noto Sans and Noto Sans Mono and no face of the system, the token sheet
 * declares them, and inside a board card the chrome's family tokens are pointed at them.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import {
  canvasTypeCss,
  CARD_BLOCK_ATTRIBUTE,
  FONT_FAMILIES,
  SELECTION_SCOPE,
  tokensCss,
} from "../module.ts";

Deno.test("canvas type: the kit's canvas families name Noto Sans and Noto Sans Mono and no system face", () => {
  assertEquals(FONT_FAMILIES["canvas"], '"Noto Sans", sans-serif');
  assertEquals(FONT_FAMILIES["canvas-mono"], '"Noto Sans Mono", "Noto Sans", monospace');
  for (const stack of [FONT_FAMILIES["canvas"], FONT_FAMILIES["canvas-mono"]]) {
    for (const system of ["system-ui", "Segoe UI", "-apple-system", "ui-", "Menlo", "Consolas"]) {
      assertFalse(stack.includes(system), system);
    }
  }
  assert(FONT_FAMILIES.sans.startsWith('"Bricolage Grotesque"'), "the chrome keeps its face");
});

Deno.test("canvas type: the token sheet declares both canvas tokens", () => {
  const sheet = tokensCss();
  assertStringIncludes(sheet, '--font-canvas: "Noto Sans", sans-serif;');
  assertStringIncludes(sheet, '--font-canvas-mono: "Noto Sans Mono", "Noto Sans", monospace;');
});

Deno.test("canvas type: inside each board card the chrome's tokens name the canvas faces, and nowhere else", () => {
  const rule = canvasTypeCss();
  assert(rule.startsWith(`[${SELECTION_SCOPE}] [${CARD_BLOCK_ATTRIBUTE}] {`), rule);
  assertStringIncludes(rule, "--font-sans: var(--font-canvas);");
  assertStringIncludes(rule, "--font-mono: var(--font-canvas-mono);");
  assertStringIncludes(rule, "font-family: var(--font-canvas);");
  assertFalse(rule.includes(":root"), "the chrome keeps its own tokens");
  assertEquals(rule.match(/\{/g)?.length, 1, "one rule");
  assertFalse(/[<>\\]/.test(rule), "nothing that could end the style element");
});
