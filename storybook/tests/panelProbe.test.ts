/**
 * Tests for the navigation panel half of the performance probe (ADR-0462, ../scripts/panelProbe.ts):
 * a run counts only when the board held 10,000 blocks, the panel was toggled open, closed and open,
 * it was seen sliding, it ended open, both pans moved the camera and the board's card changed width
 * at most once per toggle; its readings are held to `canvas.pan-zoom.nav-panel.fps` and
 * `canvas.pan-zoom.fps`; what the page answers is read without trusting its shape.
 */
import { assert, assertEquals, assertMatch } from "@std/assert";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import {
  cardWatchOf,
  DOCKED_BUDGET,
  PANEL_BUDGET,
  PANEL_LEAST_BLOCKS,
  PANEL_STORY,
  panelCameraOf,
  type PanelMeasurement,
  panelReport,
  panelRunCounts,
  TOGGLE_AT_MS,
} from "../scripts/panelProbe.ts";
import { everyBudgetPasses, scenariosPass } from "../scripts/performanceProbe/performanceProbe.ts";

const BUDGETS = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

/**
 * Frame statistics at `fps`.
 */
function frames(fps: number) {
  return {
    frames: 480,
    durationMs: 4_000,
    meanFps: fps,
    lowestFps: fps,
    p95FrameMs: 1_000 / fps,
    p99FrameMs: 1_000 / fps,
    longestFrameMs: 1_000 / fps,
  };
}

/**
 * A pan that moved the camera, at `fps`.
 */
function pan(fps: number) {
  return {
    frames: frames(fps),
    before: { x: 0, y: 0, zoom: 0.5 },
    after: { x: 240, y: -80, zoom: 0.5 },
  };
}

/**
 * A pan that left the camera where it was.
 */
function stillPan() {
  return { frames: frames(120), before: { x: 1, y: 2, zoom: 1 }, after: { x: 1, y: 2, zoom: 1 } };
}

/**
 * A run that counts, the sliding pan at `sliding` fps and the docked one at `docked`, with `over`
 * changed.
 */
function run(sliding = 120, docked = 120, over: Partial<PanelMeasurement> = {}): PanelMeasurement {
  return {
    blocks: PANEL_LEAST_BLOCKS,
    toggles: [true, false, true],
    sliding: pan(sliding),
    watch: { changes: 3, slideFrames: 90 },
    endPhase: "open",
    docked: pan(docked),
    ...over,
  };
}

/**
 * Whether the report's budget `id` passed.
 */
function passed(report: Record<string, unknown>, id: string): boolean {
  const budgets = report["budgets"];
  const entry = Array.isArray(budgets)
    ? budgets.find((one) => Reflect.get(Object(one), "id") === id)
    : undefined;
  return Reflect.get(Object(entry), "passes") === true;
}

Deno.test("panel probe: the slide and the docked pan are held to their budgets", () => {
  const budget = BUDGETS.budgets.find((one: { id: string }) => one.id === PANEL_BUDGET);
  assertEquals(budget?.limit, 60);
  assertEquals(budget?.kind, "min");
  assertMatch(budget?.source ?? "", /^docs\/.+\.md$/);
  const report = panelReport(BUDGETS, run());
  assertEquals(report["story"], PANEL_STORY);
  assert(passed(report, PANEL_BUDGET));
  assert(passed(report, DOCKED_BUDGET));
  assert(scenariosPass(report));
  assert(!passed(panelReport(BUDGETS, run(59, 120)), PANEL_BUDGET), "a slide under 60 fails");
  assert(!passed(panelReport(BUDGETS, run(120, 59)), DOCKED_BUDGET), "a docked pan under 60 fails");
  assert(!scenariosPass(panelReport(BUDGETS, run(30))));
  assert(!everyBudgetPasses({ panel: panelReport(BUDGETS, run(30)) }));
});

Deno.test("panel probe: a run that did not measure what it says never passes", () => {
  const broken: Partial<PanelMeasurement>[] = [
    { blocks: PANEL_LEAST_BLOCKS - 1 },
    { blocks: 0 },
    { toggles: [] },
    { toggles: [true, false] },
    { toggles: [true, true, true] },
    { toggles: [null, null, null] },
    { toggles: [true, false, true, false] },
    { watch: null },
    { watch: { changes: 3, slideFrames: 0 } },
    { watch: { changes: 0, slideFrames: 90 } },
    // The card resized more often than the panel was toggled: the layout did not commit once.
    { watch: { changes: TOGGLE_AT_MS.length + 1, slideFrames: 90 } },
    { endPhase: "opening" },
    { endPhase: null },
    { sliding: { frames: frames(120), before: null, after: null } },
    { docked: stillPan() },
    { sliding: { ...pan(120), frames: undefined } },
  ];
  for (const over of broken) {
    const measured = run(240, 240, over);
    assert(!panelRunCounts(measured), JSON.stringify(over));
    const report = panelReport(BUDGETS, measured);
    assert(!passed(report, PANEL_BUDGET), JSON.stringify(over));
    assert(!passed(report, DOCKED_BUDGET), JSON.stringify(over));
    assertEquals(report["counts"], false);
  }
  assert(panelRunCounts(run()));
});

Deno.test("panel probe: what the page answers is read without trusting its shape", () => {
  assertEquals(cardWatchOf({ changes: 3, slideFrames: 90 }), { changes: 3, slideFrames: 90 });
  assertEquals(cardWatchOf({ changes: -4, slideFrames: 2.9 }), { changes: 0, slideFrames: 2 });
  assertEquals(cardWatchOf(null), null);
  assertEquals(cardWatchOf("changes"), null);
  assertEquals(panelCameraOf({ x: 1, y: 2, zoom: 0.5 }), { x: 1, y: 2, zoom: 0.5 });
  assertEquals(panelCameraOf({ x: 1, y: "2", zoom: 0.5 }), null);
  assertEquals(panelCameraOf({ x: Number.NaN, y: 2, zoom: 0.5 }), null);
  assertEquals(panelCameraOf(null), null);
  for (const [at, value] of [...VALUE_EDGES, null, "x", [], { changes: "3" }].entries()) {
    const read = cardWatchOf(value);
    assert(read === null || (Number.isInteger(read.changes) && read.changes >= 0), `value ${at}`);
    const camera = panelCameraOf(value);
    assert(camera === null || Number.isFinite(camera.x), `camera ${at}`);
  }
  for (const edge of NUMERIC_EDGES) {
    const read = cardWatchOf({ changes: edge, slideFrames: edge });
    assert(read !== null && Number.isFinite(read.changes) && read.changes >= 0, String(edge));
  }
});

Deno.test("panel probe: the toggles come at rising times, each after the last slide settled", () => {
  assertEquals(TOGGLE_AT_MS.length, 3);
  for (let index = 1; index < TOGGLE_AT_MS.length; index++) {
    const gap = (TOGGLE_AT_MS[index] ?? 0) - (TOGGLE_AT_MS[index - 1] ?? 0);
    assert(gap >= 800, `toggle ${index} comes ${gap} ms after the one before`);
  }
});
