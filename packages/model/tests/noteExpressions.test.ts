/**
 * @module
 * Which of a note's lines read as sums (#1875), the one rule the card, the canvas and the editor
 * share.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { looksLikeExpression, readsAsExpression } from "../blocks.ts";

Deno.test("note expressions: a sum by what follows the list marker", () => {
  assertEquals(readsAsExpression("flights = 2 * 340"), true);
  assertEquals(readsAsExpression("12. step"), false, "a number's digits are its marker");
  assertEquals(readsAsExpression("- 2 + 3"), true);
  assertEquals(readsAsExpression("Costs £40"), true, "a currency sign");
  assertEquals(readsAsExpression("We land early"), false);
  assertEquals(readsAsExpression(""), false);
  assertEquals(readsAsExpression("x".repeat(100_000)), false, "a long line reads quickly");
});

Deno.test("note expressions: digits, operators and currency signs, never a prototype word", () => {
  for (const sign of ["1", "=", "+", "*", "/", "^", "%", "$", "£", "€", "¥"]) {
    assertEquals(looksLikeExpression(`a ${sign} b`), true, sign);
  }
  for (const word of PROTOTYPE_WORDS) assertEquals(readsAsExpression(word), false, word);
  assertEquals(readsAsExpression("<script>alert</script>"), true, "its slash reads as a sum");
  assertEquals(readsAsExpression("١٢"), false, "other digits are prose here");
});
