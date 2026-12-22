/**
 * The context toolbar's frame scenarios (#94): their counters read per frame, and each reading
 * held to `canvas.pan-zoom.fps` and `canvas.context-toolbar.frame`, a pan or a zoom failing on
 * any React draw of the toolbar and a reading without the toolbar shown never passing.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  FPS_BUDGET,
  type OverlayCounters,
  overlayOfPeers,
  overlayPerPeerFrame,
  perFrame,
  TOOLBAR_FRAME_BUDGET,
  TOOLBAR_SCENARIOS,
  toolbarScenarioBudgets,
  type ToolbarScenarioReading,
} from "../scripts/toolbarScenarios.ts";
import type { FrameStatistics } from "../scripts/frameStatistics.ts";

const BUDGETS = {
  version: 1,
  budgets: [
    { id: FPS_BUDGET, unit: "fps", kind: "min", limit: 60 },
    { id: TOOLBAR_FRAME_BUDGET, unit: "ms", kind: "max", limit: 0.5 },
  ],
};

/**
 * Frames drawn at `fps` at the slowest second.
 */
function frames(lowestFps: number, count = 100): FrameStatistics {
  return {
    frames: count,
    durationMs: 1_000,
    meanFps: lowestFps,
    lowestFps,
    p95FrameMs: 10,
    p99FrameMs: 11,
    longestFrameMs: 12,
  };
}

/**
 * A reading for `scenario`, passing unless a field says otherwise.
 */
function reading(
  scenario: ToolbarScenarioReading["scenario"],
  fields: Partial<ToolbarScenarioReading> = {},
): ToolbarScenarioReading {
  return {
    scenario,
    frames: frames(100),
    rendersPerFrame: 0,
    toolbarMsPerFrame: 0.01,
    shownBefore: true,
    ...(scenario === "all-selected-peers" ? { overlay: LEFT_ALONE } : {}),
    ...fields,
  };
}

/**
 * The overlay left alone in 120 frames the cursors alone asked for.
 */
const LEFT_ALONE = { peerOnlyFrames: 120, buildsPerPeerFrame: 0, paintsPerPeerFrame: 0 };

/**
 * The scene's counters before a scenario.
 */
const COUNTERS: OverlayCounters = {
  boardFrames: 10,
  overlayFrames: 12,
  overlayPaints: 11,
  peerFrames: 3,
};

/**
 * Whether every budget for `scenario` passes.
 */
function passes(
  readings: readonly ToolbarScenarioReading[],
  scenario: string,
): boolean {
  return toolbarScenarioBudgets(BUDGETS, readings)
    .filter((budget) => budget["scenario"] === scenario)
    .every((budget) => budget["passes"] === true);
}

Deno.test("toolbar scenarios: counters are read per frame, and nothing measured never passes", () => {
  const before = { renders: 4, renderMs: 2, workMs: 1 };
  assertEquals(perFrame(before, { renders: 6, renderMs: 3, workMs: 2 }, 100), {
    rendersPerFrame: 0.02,
    toolbarMsPerFrame: 0.02,
  });
  const none = { rendersPerFrame: Infinity, toolbarMsPerFrame: Infinity };
  assertEquals(perFrame(null, before, 100), none);
  assertEquals(perFrame(before, null, 100), none);
  for (const count of [0, -1, Number.NaN, Infinity]) {
    assertEquals(perFrame(before, before, count), none);
  }
  // Counters that went back (a harness mounted again) or broke are nothing measured.
  assertEquals(
    perFrame(before, { renders: 1, renderMs: 2, workMs: 1 }, 100),
    none,
  );
  assertEquals(
    perFrame(before, { renders: 4, renderMs: Number.NaN, workMs: 1 }, 100),
    none,
  );
});

Deno.test("toolbar scenarios: every scenario is held to the frame rate and the toolbar's time", () => {
  const readings = TOOLBAR_SCENARIOS.map((scenario) => reading(scenario));
  const budgets = toolbarScenarioBudgets(BUDGETS, readings);
  assertEquals(budgets.length, TOOLBAR_SCENARIOS.length * 2);
  assert(budgets.every((budget) => budget["passes"] === true));
  assertEquals(
    budgets.filter((budget) => budget["id"] === TOOLBAR_FRAME_BUDGET).length,
    7,
  );
});

Deno.test("toolbar scenarios: a slow frame rate or a toolbar over half a millisecond fails", () => {
  assertEquals(
    passes([reading("arrow-held", { frames: frames(59) })], "arrow-held"),
    false,
  );
  assertEquals(
    passes([reading("arrow-held", { toolbarMsPerFrame: 0.51 })], "arrow-held"),
    false,
  );
  assertEquals(
    passes([reading("arrow-held", { toolbarMsPerFrame: 0.5 })], "arrow-held"),
    true,
  );
  assertEquals(
    passes([reading("arrow-held", { frames: frames(60) })], "arrow-held"),
    true,
  );
});

Deno.test("toolbar scenarios: a pan or a zoom fails on any React draw of the toolbar", () => {
  for (const scenario of ["one-selected-pan", "all-selected-zoom"] as const) {
    assertEquals(
      passes([reading(scenario, { rendersPerFrame: 0.01 })], scenario),
      false,
      scenario,
    );
  }
  // Someone else's moves may draw it, as long as its time stays inside the budget.
  assertEquals(
    passes([reading("remote-moves", { rendersPerFrame: 0.2 })], "remote-moves"),
    true,
  );
});

Deno.test("toolbar scenarios: no toolbar before, no frames or no budget never passes", () => {
  assertEquals(
    passes([reading("remote-moves", { shownBefore: false })], "remote-moves"),
    false,
  );
  assertEquals(
    passes([reading("remote-moves", { frames: undefined })], "remote-moves"),
    false,
  );
  assertEquals(
    passes(
      [reading("remote-moves", { frames: frames(100, 0) })],
      "remote-moves",
    ),
    false,
  );
  const budgets = toolbarScenarioBudgets({}, [reading("remote-moves")]);
  assert(budgets.every((budget) => budget["passes"] === false));
  for (const word of PROTOTYPE_WORDS) {
    const hostile = toolbarScenarioBudgets(JSON.parse(`{"${word}": []}`), [
      reading("arrow-held"),
    ]);
    assert(hostile.every((budget) => budget["passes"] === false), word);
  }
});

Deno.test("toolbar scenarios: the overlay's cost is read per frame the cursors alone asked for (#1312)", () => {
  // 120 cursor frames, 2 of them board frames, which build and paint the overlay once each.
  const left = { boardFrames: 12, overlayFrames: 14, overlayPaints: 13, peerFrames: 123 };
  assertEquals(overlayPerPeerFrame(COUNTERS, left), {
    peerOnlyFrames: 118,
    buildsPerPeerFrame: 0,
    paintsPerPeerFrame: 0,
  });
  // Every cursor frame rebuilding and painting it, as before #1312: one of each per frame.
  const rebuilt = { boardFrames: 10, overlayFrames: 132, overlayPaints: 131, peerFrames: 123 };
  assertEquals(overlayPerPeerFrame(COUNTERS, rebuilt), {
    peerOnlyFrames: 120,
    buildsPerPeerFrame: 1,
    paintsPerPeerFrame: 1,
  });
});

Deno.test("toolbar scenarios: no cursor frames, a missing or broken reading is nothing measured", () => {
  const none = {
    peerOnlyFrames: 0,
    buildsPerPeerFrame: Infinity,
    paintsPerPeerFrame: Infinity,
  };
  assertEquals(overlayPerPeerFrame(null, COUNTERS), none);
  assertEquals(overlayPerPeerFrame(COUNTERS, null), none);
  assertEquals(overlayPerPeerFrame(COUNTERS, COUNTERS), none, "no frame drew the cursors");
  // Counters that went back, a harness mounted again, or are no number.
  for (const key of ["boardFrames", "overlayFrames", "overlayPaints", "peerFrames"] as const) {
    for (const value of [0, Number.NaN, Infinity, -Infinity]) {
      const broken = { ...COUNTERS, peerFrames: 200, [key]: value };
      assertEquals(overlayPerPeerFrame(COUNTERS, broken), none, `${key} ${value}`);
    }
  }
});

Deno.test("toolbar scenarios: the cursors' scenario fails when their frames drew the overlay (#1312)", () => {
  const scenario = "all-selected-peers";
  assertEquals(passes([reading(scenario)], scenario), true);
  for (
    const overlay of [
      { ...LEFT_ALONE, paintsPerPeerFrame: 0.01 },
      { ...LEFT_ALONE, buildsPerPeerFrame: 1 },
      { ...LEFT_ALONE, peerOnlyFrames: 0 },
      { peerOnlyFrames: 0, buildsPerPeerFrame: Infinity, paintsPerPeerFrame: Infinity },
    ]
  ) {
    assertEquals(
      passes([reading(scenario, { overlay })], scenario),
      false,
      JSON.stringify(overlay),
    );
  }
  // Without the overlay's reading it proves nothing.
  const { overlay: _left, ...unread } = reading(scenario);
  assertEquals(passes([unread], scenario), false);
  // The other scenarios do not read it.
  assertEquals(passes([reading("remote-moves")], "remote-moves"), true);
});

Deno.test("toolbar scenarios: the page's answer to the cursors' script is read whole or not at all", () => {
  const after = { boardFrames: 10, overlayFrames: 12, overlayPaints: 11, peerFrames: 63 };
  assertEquals(overlayOfPeers({ before: COUNTERS, after }), {
    peerOnlyFrames: 60,
    buildsPerPeerFrame: 0,
    paintsPerPeerFrame: 0,
  });
  const none = { peerOnlyFrames: 0, buildsPerPeerFrame: Infinity, paintsPerPeerFrame: Infinity };
  // No harness on the page, or a counter read missing.
  assertEquals(overlayOfPeers(null), none);
  assertEquals(overlayOfPeers({ before: null, after }), none);
  assertEquals(overlayOfPeers({ before: COUNTERS, after: null }), none);
});
