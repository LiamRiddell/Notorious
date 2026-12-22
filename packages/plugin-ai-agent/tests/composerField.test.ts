/**
 * @module
 * The composer's field rules (agent chat step 5, section 5.18): Enter against Shift+Enter and an
 * input method, the paste cut to 4,000 characters, the counter past 3,600 and the cut that never
 * splits a character. Includes a paste of ten million characters, which must not be slow.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  COUNTER_FROM,
  counterFor,
  cutToLimit,
  FIELD_LIMIT,
  isPlainEnter,
  pasteResult,
} from "../src/composerField.ts";
import { assertFasterThan } from "#test-kit";

const press = (key: string, shiftKey: boolean, isComposing: boolean) =>
  isPlainEnter({ key, shiftKey, nativeEvent: { isComposing } });

Deno.test("Enter is plain only without Shift and outside an input method's composition", () => {
  assert(press("Enter", false, false));
  assertFalse(press("Enter", true, false), "Shift+Enter adds a line");
  assertFalse(press("Enter", false, true), "Enter that ends a composition does neither");
  assertFalse(press("Enter", true, true));
  assertFalse(press("a", false, false));
  assertFalse(press("NumpadEnter", false, false));
});

Deno.test("the limit is the longest question the core reads, and the counter starts 400 before it", () => {
  assertEquals(FIELD_LIMIT, 4_000);
  assertEquals(COUNTER_FROM, 3_600);
  assertEquals(counterFor(0), null);
  assertEquals(counterFor(3_599), null);
  assertEquals(counterFor(3_600), { left: 400, reached: false });
  assertEquals(counterFor(3_999), { left: 1, reached: false });
  assertEquals(counterFor(4_000), { left: 0, reached: true });
  assertEquals(counterFor(9_999), { left: 0, reached: true });
});

Deno.test("a paste that fits goes in whole at the caret and moves the caret after it", () => {
  assertEquals(pasteResult("ab", 1, 1, "XY"), { value: "aXYb", caret: 3, cut: false });
  assertEquals(pasteResult("abcd", 1, 3, "X"), { value: "aXd", caret: 2, cut: false });
  assertEquals(pasteResult("", 0, 0, ""), { value: "", caret: 0, cut: false });
});

Deno.test("a paste past the limit is cut to fit and says so; what was already there is kept", () => {
  const field = "a".repeat(3_990);
  const result = pasteResult(field, 3_990, 3_990, "b".repeat(50));
  assertEquals(result.value.length, FIELD_LIMIT);
  assertEquals(result.value.slice(-10), "b".repeat(10));
  assertEquals(result.caret, FIELD_LIMIT);
  assert(result.cut);
  const full = pasteResult("a".repeat(FIELD_LIMIT), 5, 5, "zzz");
  assertEquals(full.value, "a".repeat(FIELD_LIMIT));
  assert(full.cut);
  assertEquals(full.caret, 5);
});

Deno.test("pasting over a selection makes room with what the selection held", () => {
  const field = "a".repeat(FIELD_LIMIT);
  const result = pasteResult(field, 0, 10, "b".repeat(20));
  assertEquals(result.value.length, FIELD_LIMIT);
  assertEquals(result.value.slice(0, 10), "b".repeat(10));
  assert(result.cut);
});

Deno.test("a cut never splits a character: an emoji at the edge is kept whole or left out", () => {
  const emoji = "\u{1F600}";
  const result = pasteResult("a".repeat(FIELD_LIMIT - 1), FIELD_LIMIT - 1, FIELD_LIMIT - 1, emoji);
  assertEquals(result.value, "a".repeat(FIELD_LIMIT - 1));
  assert(result.cut);
  const fits = pasteResult("a".repeat(FIELD_LIMIT - 2), FIELD_LIMIT - 2, FIELD_LIMIT - 2, emoji);
  assertEquals(fits.value.length, FIELD_LIMIT);
  assertFalse(fits.cut);
  assertEquals(cutToLimit("x".repeat(FIELD_LIMIT - 1) + emoji).length, FIELD_LIMIT - 1);
  assertEquals(cutToLimit("short"), "short");
});

Deno.test("a selection that is reversed or out of range is read as the nearest valid one", () => {
  assertEquals(pasteResult("abcd", 3, 1, "X").value, "aXd");
  assertEquals(pasteResult("abcd", -5, 99, "X").value, "X");
  assertEquals(pasteResult("abcd", 99, 99, "X").value, "abcdX");
  assertEquals(pasteResult("abcd", Number.NaN, 2, "X").value.length <= FIELD_LIMIT, true);
});

Deno.test("a paste of ten million characters is cut at once, not read through", () => {
  const huge = "x".repeat(10_000_000);
  const started = performance.now();
  const result = pasteResult("", 0, 0, huge);
  assertEquals(result.value.length, FIELD_LIMIT);
  assert(result.cut);
  assertFasterThan(performance.now() - started, 200, "cutting a huge paste is cheap");
});

Deno.test("script shaped and look-alike text is kept as typed, never changed or run", () => {
  const text = "</textarea><script>alert(1)</script> Рlаn \u202e";
  assertEquals(pasteResult("", 0, 0, text).value, text);
});
