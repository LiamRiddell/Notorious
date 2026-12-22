/// <reference lib="dom" />
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { focusKeptProblem, focusLostProblems, type FocusSample } from "../harness/focusKept.ts";

/**
 * A sample: focus held by a control in a dialog, on the page.
 */
function sample(step: number, overrides: Partial<FocusSample> = {}): FocusSample {
  return {
    step,
    onBody: false,
    last: '<button id="ok">',
    lastInSurface: true,
    lastConnected: true,
    ...overrides,
  };
}

Deno.test("focus kept: focus that stays on a control, or moves on, passes", () => {
  assertEquals(focusLostProblems([sample(1), sample(2), sample(3, { last: "<input>" })]), []);
  assertEquals(focusLostProblems([]), []);
});

Deno.test("focus kept: a surface that unmounts its focused control is named with the step", () => {
  const found = focusLostProblems([
    sample(1),
    sample(2),
    sample(3, { onBody: true, lastConnected: false }),
  ]);
  assertEquals(found.length, 1);
  assertStringIncludes(found[0] ?? "", "step 3");
  assertStringIncludes(found[0] ?? "", '<button id="ok">');
  assertStringIncludes(found[0] ?? "", "fallback region");
});

Deno.test("focus kept: the same control is named once however long the body keeps focus", () => {
  const lost = [4, 5, 6, 7].map((step) => sample(step, { onBody: true, lastConnected: false }));
  assertEquals(focusLostProblems(lost).length, 1);
});

Deno.test("focus kept: a blur on purpose, a control outside any surface and a start on the body pass", () => {
  assertEquals(focusLostProblems([sample(1, { onBody: true, lastConnected: true })]), []);
  assertEquals(
    focusLostProblems([sample(1, { onBody: true, lastConnected: false, lastInSurface: false })]),
    [],
  );
  assertEquals(
    focusLostProblems([sample(1, { onBody: true, last: null, lastConnected: false })]),
    [],
  );
});

Deno.test("focus kept: the opener holds the keyboard while it is on the page, a fallback when it is gone", () => {
  const base = { onBody: false, onOpener: true, openerConnected: true, inFallback: false };
  assertEquals(focusKeptProblem(base, "the menu"), null);
  assertStringIncludes(
    focusKeptProblem({ ...base, onOpener: false, inFallback: true }, "the menu") ?? "",
    "not back on the opener",
  );
  const gone = { ...base, onOpener: false, openerConnected: false };
  assertEquals(focusKeptProblem({ ...gone, inFallback: true }, "the palette"), null);
  assertStringIncludes(focusKeptProblem(gone, "the palette") ?? "", "outside the fallback region");
  assertStringIncludes(
    focusKeptProblem({ ...base, onBody: true }, "the dialog") ?? "",
    "page body",
  );
});

Deno.test("focus kept: hostile control paths are only text", () => {
  for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>"]) {
    const found = focusLostProblems([
      sample(1, { last: word, onBody: true, lastConnected: false }),
    ]);
    assertStringIncludes(found[0] ?? "", word);
  }
});
