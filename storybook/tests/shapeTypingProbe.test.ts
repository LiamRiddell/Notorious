/**
 * @module
 * Tests for the shape's keystroke reading (../scripts/shapeTypingProbe.ts, #1824): the text the
 * probe's shape starts with leaves room for every key typed at every zoom, the scripts the page
 * runs add and select one shape of the right kind, and the report holds the slowest zoom to
 * `canvas.keystroke` and refuses a reading made of too few keys, or on a board that is too small.
 */
import { assert, assertEquals } from "@std/assert";
import { KEYSTROKE_ZOOMS } from "../scripts/blockProbe.ts";
import { KEYSTROKES } from "../scripts/keystrokeProbe.ts";
import {
  PROBE_SHAPE,
  probeShapeText,
  SHAPE_TEXT_LIMIT,
  shapeAddScript,
  shapeSelectScript,
  shapeTypingReport,
  START_CHARACTERS,
} from "../scripts/shapeTypingProbe.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

/**
 * Typing at `zoom` with `keystrokes` keys read at a 95th percentile of `p95Ms`.
 */
function typed(zoom: number, p95Ms: number, keystrokes = KEYSTROKES) {
  return { zoom, statistics: { keystrokes, p95Ms, longestMs: p95Ms } };
}

/**
 * Whether the report's first budget row passes, or undefined when it has none.
 */
function passes(report: Record<string, unknown>): unknown {
  const rows = report["budgets"];
  if (!Array.isArray(rows)) return undefined;
  const first: unknown = rows[0];
  return typeof first === "object" && first !== null ? Reflect.get(first, "passes") : undefined;
}

Deno.test("shape text: exactly the room left for every key at every zoom, and never past the limit", () => {
  const text = probeShapeText();
  assertEquals(text.length, START_CHARACTERS);
  assertEquals(START_CHARACTERS + KEYSTROKES * KEYSTROKE_ZOOMS.length, SHAPE_TEXT_LIMIT);
  assert(text.length < SHAPE_TEXT_LIMIT);
  assert([...text].every((character) => character.charCodeAt(0) >= 32), "no control characters");
});

Deno.test("add script: one shape of kind shape, the probe's id, the text, as an agent", () => {
  const script = shapeAddScript();
  assert(script.includes(JSON.stringify(PROBE_SHAPE)));
  assert(script.includes(`kind: "shape"`));
  assert(script.includes(JSON.stringify(probeShapeText())));
  assert(script.includes(`board.block.add`));
  assert(script.includes(`"Agent"`));
});

Deno.test("select script: selects the probe's shape alone and refuses a missing one", () => {
  const script = shapeSelectScript();
  assert(script.includes(JSON.stringify(PROBE_SHAPE)));
  assert(script.includes("harness.select([block.id])"));
  assert(script.includes("return false"));
});

Deno.test("report: the slowest zoom is the reading, held to canvas.keystroke", () => {
  const report = shapeTypingReport(
    BUDGETS,
    { blocks: 10_000, typing: [typed(0.05, 12.5), typed(4, 15.9)] },
    10_000,
  );
  assertEquals(report["budgets"], [{
    id: "canvas.keystroke",
    limit: 16,
    kind: "max",
    unit: "ms",
    reading: 15.9,
    passes: true,
  }]);
});

Deno.test("report: a slow zoom misses, a run of too few keys or too small a board does not count", () => {
  const miss = shapeTypingReport(BUDGETS, {
    blocks: 10_000,
    typing: [typed(0.05, 33.3), typed(4, 10)],
  }, 10_000);
  assertEquals(passes(miss), false);
  const few = shapeTypingReport(BUDGETS, {
    blocks: 10_000,
    typing: [typed(0.05, 5, 3), typed(4, 5)],
  }, 10_000);
  assertEquals(passes(few), false);
  const small = shapeTypingReport(
    BUDGETS,
    { blocks: 100, typing: [typed(0.05, 5), typed(4, 5)] },
    10_000,
  );
  assertEquals(passes(small), false);
  const none = shapeTypingReport(BUDGETS, { blocks: 10_000, typing: [] }, 10_000);
  assertEquals(passes(none), false);
});

Deno.test("report: a missing budget file entry gives no budget row, never a crash", () => {
  const report = shapeTypingReport(
    {},
    { blocks: 10_000, typing: [typed(0.05, 5), typed(4, 5)] },
    10_000,
  );
  assertEquals(report["budgets"], []);
  assertEquals(shapeTypingReport(null, { blocks: 1, typing: [] }, 10_000)["budgets"], []);
});
