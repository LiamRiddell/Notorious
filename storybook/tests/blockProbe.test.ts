/**
 * @module
 * Tests for the block half of the performance probe (../scripts/blockProbe.ts and the gestures
 * and keystrokes it is made of): the arithmetic of the gestures, which readings count, the
 * keystroke statistics, the scripts that run in the page, and the probe's flags.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  type BlockGesture,
  blockReport,
  KEYSTROKE_ZOOMS,
  lowestOf,
  readingPasses,
  slowestKeystroke,
} from "../scripts/blockProbe.ts";
import { KEYSTROKES, keystrokeStatistics } from "../scripts/keystrokeProbe.ts";
import {
  blockChanged,
  blockPointScript,
  circlePoint,
  nearestBlockScript,
  pullShare,
  showBlockScript,
} from "../scripts/probeGestures.ts";
import { cpuSlowdownOf, PROBE_BLOCKS } from "../scripts/performanceProbe/probeSetup.ts";
import { everyBudgetPasses } from "../scripts/performanceProbe/performanceProbe.ts";

/**
 * Frame statistics of a steady run at `fps`.
 */
function frames(fps: number) {
  return {
    frames: fps * 3,
    durationMs: 3_000,
    meanFps: fps,
    lowestFps: fps,
    p95FrameMs: 1_000 / fps,
    p99FrameMs: 1_000 / fps,
    longestFrameMs: 1_000 / fps,
  };
}

/**
 * A gesture at `fps` that did what it should, or did not.
 */
function gesture(fps: number, changed = true): BlockGesture {
  return { frames: frames(fps), changed };
}

/**
 * The budgets file the probe reads, with the three block budgets.
 */
const BUDGETS = {
  budgets: [
    { id: "canvas.drag.fps", limit: 60, kind: "min", unit: "fps" },
    { id: "canvas.resize.fps", limit: 60, kind: "min", unit: "fps" },
    { id: "canvas.keystroke", limit: 16, kind: "max", unit: "ms" },
  ],
};

Deno.test("block probe: a circle starts where the drag pressed and comes back round", () => {
  const center = { x: 100, y: 100 };
  assertEquals(circlePoint(center, 10, 0), { x: 110, y: 100 });
  assertEquals(circlePoint(center, 10, Math.PI / 2), { x: 100, y: 110 });
  assertEquals(circlePoint(center, 10, Math.PI * 2), { x: 110, y: 100 });
  for (
    const number of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))
  ) {
    assertEquals(circlePoint(center, number, 1), center);
    assertEquals(circlePoint(center, 10, number), center);
  }
});

Deno.test("block probe: a resize pulls out for half a second and back for the next", () => {
  assertEquals([0, 250, 500, 750, 1_000, 1_250].map(pullShare), [
    0,
    0.5,
    1,
    0.5,
    0,
    0.5,
  ]);
  for (const number of [...NUMERIC_EDGES, -1, Number.NaN]) {
    const share = pullShare(number);
    assert(share >= 0 && share <= 1, String(number));
  }
});

Deno.test("block probe: a gesture counts only when it moved or resized the block", () => {
  const block = { x: 0, y: 0, w: 260, h: 220 };
  assert(blockChanged(block, { ...block, x: 4 }, "drag"));
  assert(!blockChanged(block, block, "drag"));
  assert(!blockChanged(block, { ...block, x: 4 }, "resize"));
  assert(blockChanged(block, { ...block, w: 300 }, "resize"));
  assert(!blockChanged(null, block, "drag"));
  assert(!blockChanged(block, null, "resize"));
});

Deno.test("block probe: the lowest rate counts only gestures that each did their job", () => {
  assertEquals(lowestOf([gesture(119), gesture(90)]), 90);
  assertEquals(lowestOf([gesture(119), gesture(119, false)]), 0);
  assertEquals(lowestOf([{ frames: undefined, changed: true }]), 0);
  assertEquals(lowestOf([]), 0);
});

Deno.test("block probe: keystrokes read as their 95th percentile and longest, honestly", () => {
  const times = Array.from({ length: 20 }, (_, index) => index + 1);
  assertEquals(keystrokeStatistics(times), {
    keystrokes: 20,
    p95Ms: 19,
    longestMs: 20,
  });
  assertEquals(keystrokeStatistics([]), undefined);
  const hostile = [
    ...VALUE_EDGES.filter((value) => typeof value !== "number"),
    Number.NaN,
  ];
  assertEquals(keystrokeStatistics([...hostile, Infinity, -1, 20_000, 3, 5]), {
    keystrokes: 2,
    p95Ms: 5,
    longestMs: 5,
  });
  assertEquals(keystrokeStatistics("not a list"), undefined);
});

Deno.test("block probe: the slowest keystroke counts only zooms that measured most keys", () => {
  const typed = (p95Ms: number, keystrokes = KEYSTROKES) => ({
    zoom: 1,
    statistics: { keystrokes, p95Ms, longestMs: p95Ms },
  });
  assertEquals(slowestKeystroke([typed(9), typed(12)]), 12);
  assertEquals(
    slowestKeystroke([typed(9), typed(12, 3)]),
    Number.POSITIVE_INFINITY,
  );
  assertEquals(
    slowestKeystroke([{ zoom: 1, statistics: undefined }]),
    Number.POSITIVE_INFINITY,
  );
  assertEquals(slowestKeystroke([]), Number.POSITIVE_INFINITY);
  assertEquals(KEYSTROKE_ZOOMS, [0.05, 4]);
});

Deno.test("block probe: a note's keystroke counts only when Solve answered at every zoom (#1502)", () => {
  const answered = { sent: 30, answers: 12, overtaken: 18, failures: 0 };
  const typed = (zoom: number, solve?: typeof answered) => ({
    zoom,
    statistics: { keystrokes: KEYSTROKES, p95Ms: 11, longestMs: 12 },
    ...(solve === undefined ? {} : { solve }),
  });
  assertEquals(slowestKeystroke([typed(0.05, answered), typed(4, answered)], true), 11);
  // Typing that never reached Solve, or whose answers never came back, never passes.
  assertEquals(
    slowestKeystroke([typed(0.05, answered), typed(4)], true),
    Number.POSITIVE_INFINITY,
  );
  assertEquals(
    slowestKeystroke([typed(0.05, answered), typed(4, { ...answered, answers: 0 })], true),
    Number.POSITIVE_INFINITY,
  );
  // A work-out that failed is not a pass either.
  assertEquals(
    slowestKeystroke([typed(0.05, { ...answered, failures: 1 }), typed(4, answered)], true),
    Number.POSITIVE_INFINITY,
  );
  // The cells and diagrams, which Solve does not work out, need no answer.
  assertEquals(slowestKeystroke([typed(0.05), typed(4)]), 11);
});

Deno.test("block probe: a reading passes only on the budget's board and within it", () => {
  const minimum = { limit: 60, kind: "min" as const };
  const maximum = { limit: 16, kind: "max" as const };
  assert(readingPasses(minimum, 60, PROBE_BLOCKS, PROBE_BLOCKS));
  assert(!readingPasses(minimum, 59, PROBE_BLOCKS, PROBE_BLOCKS));
  assert(readingPasses(maximum, 16, PROBE_BLOCKS, PROBE_BLOCKS));
  assert(!readingPasses(maximum, 16.1, PROBE_BLOCKS, PROBE_BLOCKS));
  assert(!readingPasses(minimum, 119, 1_000, PROBE_BLOCKS));
  assert(!readingPasses(undefined, 119, PROBE_BLOCKS, PROBE_BLOCKS));
  for (
    const number of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))
  ) {
    assert(
      !readingPasses(maximum, number, PROBE_BLOCKS, PROBE_BLOCKS),
      String(number),
    );
    assert(!readingPasses(minimum, 119, number, PROBE_BLOCKS), String(number));
  }
});

Deno.test("block probe: the report holds the three budgets beside their readings", () => {
  const cellTyping = KEYSTROKE_ZOOMS.map((zoom) => ({
    zoom,
    statistics: { keystrokes: KEYSTROKES, p95Ms: 9, longestMs: 10 },
  }));
  // The note's keys also say what Solve did meanwhile (#1502).
  const typing = cellTyping.map((zoom) => ({
    ...zoom,
    solve: { sent: 30, answers: 14, overtaken: 16, failures: 0 },
  }));
  const measured = {
    dragFar: gesture(119),
    dragNear: gesture(100),
    resizeNear: gesture(80),
    typing,
    tableTyping: cellTyping,
    tableCardTyping: cellTyping,
    mermaidTyping: { typing: cellTyping, pausing: { zoom: 1, statistics: undefined } },
  };
  const report = blockReport(BUDGETS, measured, PROBE_BLOCKS, PROBE_BLOCKS);
  // The report is plain JSON: each budget's fields are read back by name.
  const budgets: unknown = report["budgets"];
  assert(Array.isArray(budgets));
  const fields = (budget: unknown) =>
    ["id", "reading", "passes"].map((name) => Reflect.get(Object(budget), name));
  assertEquals(budgets.map(fields), [
    ["canvas.drag.fps", 100, true],
    ["canvas.resize.fps", 80, true],
    ["canvas.keystroke", 9, true],
  ]);
  // A Mermaid source slower than the budget, or typing that never reached it, fails it (#1412).
  const slowSource = cellTyping.map((zoom) => ({
    ...zoom,
    statistics: { keystrokes: KEYSTROKES, p95Ms: 21, longestMs: 30 },
  }));
  for (const source of [slowSource, []]) {
    const slow = blockReport(
      BUDGETS,
      { ...measured, mermaidTyping: { typing: source, pausing: measured.mermaidTyping.pausing } },
      PROBE_BLOCKS,
      PROBE_BLOCKS,
    );
    const read: unknown = slow["budgets"];
    assert(Array.isArray(read));
    assertEquals(fields(read[2]).slice(2), [false]);
  }
  // A card's field typed into slower than the budget, or never reached, fails it too (#1428).
  for (const cards of [slowSource, []]) {
    const slow = blockReport(
      BUDGETS,
      { ...measured, tableCardTyping: cards },
      PROBE_BLOCKS,
      PROBE_BLOCKS,
    );
    const read: unknown = slow["budgets"];
    assert(Array.isArray(read));
    assertEquals(fields(read[2]).slice(2), [false]);
  }
  assertEquals(report["tableCardTyping"], cellTyping);
  // A note typed into without one answer from Solve fails the keystroke budget (#1502).
  const unanswered = blockReport(
    BUDGETS,
    { ...measured, typing: cellTyping },
    PROBE_BLOCKS,
    PROBE_BLOCKS,
  );
  const unansweredBudgets: unknown = unanswered["budgets"];
  assert(Array.isArray(unansweredBudgets));
  assertEquals(fields(unansweredBudgets[2]).slice(2), [false]);
  const missing = blockReport({}, measured, PROBE_BLOCKS, PROBE_BLOCKS);
  assertEquals(missing["budgets"], [null, null, null]);
  assert(
    everyBudgetPasses({ budget: { passes: true }, blocksMeasured: report }),
  );
  assert(
    !everyBudgetPasses({ budget: { passes: false }, blocksMeasured: report }),
  );
  assert(
    !everyBudgetPasses({ budget: { passes: true }, blocksMeasured: missing }),
  );
  assert(!everyBudgetPasses({ budget: { passes: true } }));
  // The styled board counts when it was measured, and only then.
  const styled = (passes: boolean) => ({ budget: { passes } });
  assert(
    everyBudgetPasses({
      budget: { passes: true },
      blocksMeasured: report,
      styled: null,
    }),
  );
  assert(
    everyBudgetPasses({
      budget: { passes: true },
      blocksMeasured: report,
      styled: styled(true),
    }),
  );
  assert(
    !everyBudgetPasses({
      budget: { passes: true },
      blocksMeasured: report,
      styled: styled(false),
    }),
  );
  // So do the 1,000 board link cards (#417).
  const passing = {
    budget: { passes: true },
    blocksMeasured: report,
    styled: styled(true),
  };
  assert(everyBudgetPasses({ ...passing, links: styled(true) }));
  assert(everyBudgetPasses({ ...passing, links: null }));
  assert(!everyBudgetPasses({ ...passing, links: styled(false) }));
});

Deno.test("block probe: page scripts carry names from outside as data, never as code", () => {
  for (
    const name of [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES.slice(0, 14),
      "`); alert(1); (`",
    ]
  ) {
    for (const script of [nearestBlockScript(name), showBlockScript(name, 1)]) {
      // The name appears only as a JSON string literal.
      assert(script.includes(JSON.stringify(name)), name);
    }
    assert(blockPointScript(name, "middle").includes(JSON.stringify(name)));
  }
  assert(nearestBlockScript(null).includes("const kind = null;"));
  assert(showBlockScript("b", Number.NaN).includes("const zoom = null;"));
});

Deno.test("block probe: the processor slowdown is a whole number from 1 to 20", () => {
  assertEquals(cpuSlowdownOf([]), 1);
  assertEquals(cpuSlowdownOf(["--cpu-slowdown=4"]), 4);
  assertEquals(cpuSlowdownOf(["--headed", "--cpu-slowdown=20"]), 20);
  for (
    const given of ["0", "21", "-4", "4.5", "x", "", "1e1", "__proto__", "04x"]
  ) {
    assertEquals(cpuSlowdownOf([`--cpu-slowdown=${given}`]), 1, given);
  }
});

Deno.test("block probe: the right handle is the overlay's east handle, else its south east corner, else the side", () => {
  const handle = blockPointScript("block-1", "right-handle");
  // A note draws four corners and no side handle, so the corner is pressed, never the empty side.
  assert(handle.includes('handle === "e"'));
  assert(handle.includes('handle === "se"'));
  assert(handle.includes("harness.overlay()?.handles"));
  // Only the right handle reads the overlay; the middle of a block never does.
  assert(blockPointScript("block-1", "middle").includes('"middle" === "right-handle"'));
});
