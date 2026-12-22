/**
 * @module
 * Solve's answers are green from the kit's own tokens (kit 27, piece 4b-11), readable on a card
 * in both themes, with a soft green behind a tinted strip, and string highlights are magenta so
 * they never read as an answer.
 */
import { contrastRatio } from "@notorious/common";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { COLOR_TOKENS } from "../module.ts";

Deno.test("result tokens: the kit's answer green, readable on a card in both themes", () => {
  assertEquals(COLOR_TOKENS.result, { light: "#2f7a1f", dark: "#86d96b" });
  assertEquals(COLOR_TOKENS["result-soft"], { light: "#eaf6e4", dark: "#14260f" });
  assert(contrastRatio(COLOR_TOKENS.result.light, "#ffffff") >= 4.5);
  assert(contrastRatio(COLOR_TOKENS.result.dark, "#18181b") >= 4.5);
  assert(contrastRatio(COLOR_TOKENS.result.light, COLOR_TOKENS["result-soft"].light) >= 4.5);
  assert(contrastRatio(COLOR_TOKENS.result.dark, COLOR_TOKENS["result-soft"].dark) >= 4.5);
});

Deno.test("result tokens: a string highlight is never the answer's green", () => {
  assertEquals(COLOR_TOKENS["hl-string"], { light: "#a0337f", dark: "#f29bd0" });
  assertNotEquals(COLOR_TOKENS["hl-string"].light, COLOR_TOKENS.result.light);
  assertNotEquals(COLOR_TOKENS["hl-string"].dark, COLOR_TOKENS.result.dark);
});
