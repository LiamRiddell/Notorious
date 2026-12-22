/**
 * @module
 * Tests for the context toolbar half of the performance probe (../scripts/toolbarProbe.ts): the
 * mean of the placement times, and a report that passes only when the toolbar's React draws were
 * counted at all, the pan, the zoom and the moves drew it not once, the toolbar was there before
 * and after, enough placements were timed and their mean is inside the budget; a keystroke
 * reading with the bar shown that passes only with no React draw while typing; and the probe's
 * verdict taking both in.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { everyBudgetPasses } from "../scripts/performanceProbe/performanceProbe.ts";
import { KEYSTROKES } from "../scripts/keystrokeProbe.ts";
import {
  drawsBetween,
  KEYSTROKE_BUDGET,
  keystrokeReport,
  meanOf,
  PLACEMENTS,
  TOOLBAR_BUDGET,
  type ToolbarMeasurement,
  toolbarReport,
  typingDraws,
} from "../scripts/toolbarProbe.ts";

/**
 * The budgets file with only the toolbar's budgets.
 */
const BUDGETS = {
  version: 1,
  budgets: [{
    id: TOOLBAR_BUDGET,
    description: "Place the toolbar",
    unit: "ms",
    limit: 0.2,
    kind: "max",
    source: "docs/architecture/canvas.md",
  }, {
    id: KEYSTROKE_BUDGET,
    description: "Keystroke to screen in a note",
    unit: "ms",
    limit: 16,
    kind: "max",
    source: "docs/architecture/canvas.md",
  }],
};

/**
 * A measurement that passes, changed by `fields`.
 */
function measured(
  fields: Partial<ToolbarMeasurement> = {},
): ToolbarMeasurement {
  return {
    rendersCounted: true,
    rendersDuringPan: 0,
    pan: undefined,
    rendersDuringZoom: 0,
    zoom: undefined,
    shownAround: true,
    placementMs: 0.05,
    longestPlacementMs: 0.1,
    placements: PLACEMENTS,
    rendersDuringMoves: 0,
    typing: { keystrokes: KEYSTROKES, p95Ms: 9, longestMs: 10 },
    rendersWhileTyping: 0,
    shownWhileTyping: { before: true, after: true },
    ...fields,
  };
}

/**
 * Whether a report's budget passed.
 */
function passes(report: Record<string, unknown>): boolean {
  return Reflect.get(Object(report["budget"]), "passes") === true;
}

/**
 * The keystroke reading of a measurement changed by `fields`.
 */
function keystroke(
  fields: Partial<ToolbarMeasurement>,
): { passes: unknown; reading: unknown } | null {
  const report = keystrokeReport(BUDGETS, measured(fields));
  return report === null ? null : { passes: report["passes"], reading: report["reading"] };
}

Deno.test("toolbar probe: the mean leaves out times that are not times", () => {
  assertEquals(meanOf([0.1, 0.3]), 0.2);
  assertEquals(meanOf([]), Number.POSITIVE_INFINITY);
  assertEquals(meanOf([Number.NaN, -1, 0.4]), 0.4);
  for (const value of NUMERIC_EDGES) {
    const mean = meanOf([value]);
    assert(mean === Number.POSITIVE_INFINITY || mean >= 0, String(value));
  }
});

Deno.test("toolbar probe: the report passes only for a reading that measured what it names", () => {
  assert(passes(toolbarReport(BUDGETS, measured())));
  assert(!passes(toolbarReport(BUDGETS, measured({ placementMs: 0.21 }))));
  assert(
    !passes(toolbarReport(BUDGETS, measured({ rendersDuringPan: 1 }))),
    "a React draw",
  );
  assert(
    !passes(toolbarReport(BUDGETS, measured({ rendersDuringZoom: 1 }))),
    "drawn zooming",
  );
  assert(
    !passes(toolbarReport(BUDGETS, measured({ rendersDuringMoves: 60 }))),
    "drawn per move",
  );
  const unknown = Number.POSITIVE_INFINITY;
  assert(
    !passes(toolbarReport(BUDGETS, measured({ rendersDuringMoves: unknown }))),
    "no reading",
  );
  // A build whose React draws are never counted (production React has no Profiler timings)
  // reads 0 draws whatever happens: that reading proves nothing.
  assert(
    !passes(toolbarReport(BUDGETS, measured({ rendersCounted: false }))),
    "draws uncounted",
  );
  assert(
    !passes(toolbarReport(BUDGETS, measured({ shownAround: false }))),
    "no toolbar",
  );
  assert(
    !passes(toolbarReport(BUDGETS, measured({ placements: 10 }))),
    "too few placements",
  );
  assert(
    !passes(toolbarReport(BUDGETS, measured({ placementMs: Number.NaN }))),
  );
  assertEquals(
    toolbarReport({ version: 1, budgets: [] }, measured())["budget"],
    null,
  );
});

Deno.test("toolbar probe: a keystroke with the bar shown passes only with no React draw", () => {
  assertEquals(keystroke({})?.passes, true);
  assertEquals(keystroke({})?.reading, 9);
  // A draw per key, draws that were never counted, or a slow key each fail the reading.
  assertEquals(
    keystroke({ rendersWhileTyping: 30 })?.passes,
    false,
    "drawn once per key",
  );
  assertEquals(
    keystroke({ rendersCounted: false })?.passes,
    false,
    "draws never counted",
  );
  const slow = { keystrokes: KEYSTROKES, p95Ms: 16.1, longestMs: 20 };
  assertEquals(keystroke({ typing: slow })?.passes, false, "over the budget");
  assertEquals(
    keystroke({ typing: undefined })?.passes,
    false,
    "nothing typed",
  );
  // Too few measured keys, or no budget in the file, is not a pass.
  const few = { keystrokes: 3, p95Ms: 1, longestMs: 1 };
  assertEquals(
    keystroke({ typing: few })?.passes,
    false,
    "most keys never measured",
  );
  assertEquals(keystrokeReport({ version: 1, budgets: [] }, measured()), null);
  // Non-finite timings never pass, and finite ones pass only within the 16 ms budget.
  for (const value of NUMERIC_EDGES) {
    const typing = { keystrokes: KEYSTROKES, p95Ms: value, longestMs: value };
    assertEquals(
      keystroke({ typing })?.passes,
      Number.isFinite(value) && value <= 16,
      `${value}`,
    );
  }
});

Deno.test("toolbar probe: draws between two readings, and none counted without a reading", () => {
  assertEquals(
    drawsBetween({ shown: true, renders: 2 }, { shown: true, renders: 5 }),
    3,
  );
  const infinite = Number.POSITIVE_INFINITY;
  assertEquals(drawsBetween(null, { shown: true, renders: 5 }), infinite);
  assertEquals(drawsBetween({ shown: true, renders: 5 }, null), infinite);
  assertEquals(
    drawsBetween({ shown: true, renders: 5 }, { shown: true, renders: 1 }),
    infinite,
  );
  const broken = { shown: true, renders: Number.NaN };
  assertEquals(drawsBetween(broken, broken), infinite);
});

Deno.test("toolbar probe: keys typed without the bar shown never count", () => {
  const shown = (renders: number) => ({ shown: true, renders });
  const hidden = (renders: number) => ({ shown: false, renders });
  assertEquals(typingDraws(shown(1), shown(1)), 0);
  assertEquals(typingDraws(shown(1), shown(4)), 3);
  const infinite = Number.POSITIVE_INFINITY;
  assertEquals(
    typingDraws(hidden(1), shown(1)),
    infinite,
    "hidden before the keys",
  );
  assertEquals(
    typingDraws(shown(1), hidden(1)),
    infinite,
    "hidden after the keys",
  );
  assertEquals(typingDraws(null, shown(1)), infinite, "no harness before");
  assertEquals(typingDraws(shown(1), null), infinite, "no harness after");
  assertEquals(
    typingDraws(shown(5), shown(1)),
    infinite,
    "a count that went back",
  );
  for (const value of NUMERIC_EDGES) {
    const draws = typingDraws(shown(0), shown(value));
    assert(
      draws === infinite || (Number.isFinite(draws) && draws >= 0),
      `${value}`,
    );
  }
  // A keystroke reading with the bar hidden does not pass, however fast the keys were.
  const unseen = measured({
    rendersWhileTyping: typingDraws(hidden(1), shown(1)),
    shownWhileTyping: { before: false, after: true },
  });
  assertEquals(keystrokeReport(BUDGETS, unseen)?.["passes"], false);
});

Deno.test("toolbar probe: the probe's verdict takes the toolbar's budget in", () => {
  const blocks = { budgets: [{ passes: true }] };
  const base = { budget: { passes: true }, blocksMeasured: blocks };
  assert(
    everyBudgetPasses({ ...base, toolbar: toolbarReport(BUDGETS, measured()) }),
  );
  const drawn = toolbarReport(BUDGETS, measured({ rendersDuringPan: 3 }));
  assert(!everyBudgetPasses({ ...base, toolbar: drawn }));
  const typed = toolbarReport(BUDGETS, measured({ rendersWhileTyping: 1 }));
  assert(
    !everyBudgetPasses({ ...base, toolbar: typed }),
    "a React draw while typing",
  );
  assert(
    everyBudgetPasses({ ...base, toolbar: null }),
    "a build without the story",
  );
});
