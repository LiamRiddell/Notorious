/// <reference lib="dom" />
import { assertEquals, assertStringIncludes } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { type MeasuredText, textClippedProblems } from "../harness/textClipped.ts";

/**
 * A text that fits: 80 by 20 in 100 by 24, hiding overflow, with no tooltip and no reason.
 */
function text(overrides: Partial<MeasuredText> = {}): MeasuredText {
  return {
    path: "<button>",
    hidesOverflow: true,
    scrollsItself: false,
    scrollWidth: 80,
    clientWidth: 100,
    scrollHeight: 20,
    clientHeight: 24,
    hasTooltip: false,
    reason: null,
    ...overrides,
  };
}

Deno.test("text clipped: text that fits, or is off by rounding, passes", () => {
  assertEquals(textClippedProblems([text(), text({ scrollWidth: 101, clientWidth: 100 })]), []);
  assertEquals(textClippedProblems([]), []);
});

Deno.test("text clipped: a button label cut by its box is named with the sizes", () => {
  const found = textClippedProblems([
    text({ path: '<button data-slot="button">', scrollWidth: 120, clientWidth: 100 }),
  ]);
  assertEquals(found.length, 1);
  assertStringIncludes(
    found[0] ?? "",
    '<button data-slot="button"> cuts its text (120 by 20 in 100 by 24)',
  );
  assertStringIncludes(found[0] ?? "", "data-clip-reason");
});

Deno.test("text clipped: a line clamp that cuts the height is named", () => {
  assertEquals(textClippedProblems([text({ scrollHeight: 60, clientHeight: 40 })]).length, 1);
});

Deno.test("text clipped: a cut with the full text in a tooltip or a reason passes", () => {
  assertEquals(textClippedProblems([text({ scrollWidth: 300, hasTooltip: true })]), []);
  assertEquals(
    textClippedProblems([text({ scrollWidth: 300, reason: "header title" })]),
    [],
  );
  assertEquals(textClippedProblems([text({ scrollWidth: 300, reason: " " })]).length, 1);
});

Deno.test("text clipped: text that spills out of a box that shows overflow is named, tooltip or not", () => {
  const spill = text({ hidesOverflow: false, scrollWidth: 160, hasTooltip: true });
  const found = textClippedProblems([spill]);
  assertEquals(found.length, 1);
  assertStringIncludes(found[0] ?? "", "spill past its box");
});

Deno.test("text clipped: a hostile long word in a narrow box is cut and named once", () => {
  const found = textClippedProblems([
    text({ path: "<p>", scrollWidth: 4_000, clientWidth: 60, hasTooltip: false }),
  ]);
  assertEquals(found.length, 1);
});

Deno.test("text clipped: sizes that are not numbers never raise a problem or crash", () => {
  for (const value of NUMERIC_EDGES) {
    const found = textClippedProblems([text({ scrollWidth: value, clientWidth: 100 })]);
    assertEquals(found.length <= 1, true, String(value));
  }
});

Deno.test("text clipped: paths with prototype names and script are only text", () => {
  for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>"]) {
    const found = textClippedProblems([text({ path: word, scrollWidth: 999 })]);
    assertStringIncludes(found[0] ?? "", word);
  }
});

Deno.test("text clipped: an element that scrolls its own text is neither cut nor spilling", () => {
  assertEquals(textClippedProblems([text({ scrollWidth: 900, scrollsItself: true })]), []);
  assertEquals(
    textClippedProblems([text({ hidesOverflow: false, scrollHeight: 900, scrollsItself: true })]),
    [],
  );
});

Deno.test("text clipped: text drawn for a screen reader alone in a 1 by 1 clipped box is skipped", () => {
  const hidden = text({ scrollWidth: 160, clientWidth: 1, scrollHeight: 24, clientHeight: 1 });
  assertEquals(textClippedProblems([hidden]), []);
  // A thin sliver that is not 1 by 1 is still a cut, and so is a 1 pixel wide box that is tall.
  assertEquals(textClippedProblems([{ ...hidden, clientHeight: 24 }]).length, 1);
  assertEquals(textClippedProblems([{ ...hidden, clientWidth: 2 }]).length, 1);
  // A box that shows its overflow at 1 by 1 is a spill, not the screen-reader pattern.
  assertEquals(textClippedProblems([{ ...hidden, hidesOverflow: false }]).length, 1);
});

Deno.test("text clipped: a box trimmed to the glyphs is judged on its width alone", () => {
  const trimmed = text({ trimsLines: true, scrollHeight: 13, clientHeight: 9 });
  assertEquals(textClippedProblems([trimmed]), []);
  assertEquals(textClippedProblems([{ ...trimmed, hidesOverflow: false }]), []);
  // The width still counts, and an untrimmed box with the same sizes is a cut.
  assertEquals(textClippedProblems([{ ...trimmed, scrollWidth: 120 }]).length, 1);
  assertEquals(textClippedProblems([{ ...trimmed, trimsLines: false }]).length, 1);
  const { trimsLines: _unset, ...plain } = trimmed;
  assertEquals(textClippedProblems([plain]).length, 1);
});
