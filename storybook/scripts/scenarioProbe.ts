/**
 * @module
 * The level of detail half of the performance probe (performanceProbe.ts, #159): four scenarios
 * of SCENARIO_MS each on the mixed board of 10,000 blocks and 5,000 connectors
 * (storybook/harness/mixedBoard.ts), each driven from the page a frame at a time so every run
 * moves the camera the same way:
 *
 * - A: the whole board fitted to the screen (under 2% zoom), panned round a circle.
 * - B: a zoom sweep from the smallest zoom to 400% and back, about the middle of the densest
 *   part of the board.
 * - C: a pan at 100% across the densest part at 2,000 screen pixels a second.
 * - D: B while 15 other writers move a block each, every frame, delivered as one patch a frame
 *   as the core coalesces them.
 * - E: everything selected (Ctrl+A), then B with the pointer moving over the board every frame
 *   (#1105): the selection's boxes, handles and hover cost the size of the selection unless they
 *   are kept.
 *
 * While each runs the page records every frame's time, the WebGL draw calls between frames, the
 * kit cards mounted and every long task. `scenarioReading` turns that into the numbers the
 * budgets hold: the lowest frame rate over any second (canvas.pan-zoom.fps), the 99th percentile
 * frame (canvas.lod.p99-frame), the longest task (canvas.lod.long-task), the most draw calls in
 * a frame of A (canvas.lod.far-draw-calls) and the most cards mounted in one frame
 * (canvas.lod.cards-per-frame).
 */
import { budgetOf, type FrameStatistics, frameStatistics } from "./frameStatistics.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The story the scenarios run on: the mixed board of 10,000 blocks.
 */
export const MIXED_STORY = "canvas-board--largest-mixed-board";

/**
 * How long each scenario runs, in milliseconds.
 */
export const SCENARIO_MS = 10_000;

/**
 * The scenarios, by their letter in the issue.
 */
export const SCENARIOS = ["A", "B", "C", "D", "E"] as const;

/**
 * The scenarios of the level of detail budgets: the board with nothing selected.
 */
export const LOD_SCENARIOS = ["A", "B", "C", "D"] as const;

/**
 * One scenario's letter.
 */
export type Scenario = typeof SCENARIOS[number];

/**
 * How many other writers move blocks in scenario D.
 */
export const WRITERS = 15;

/**
 * The most frames a reading takes from the page, so a hostile page cannot hold the probe up:
 * a minute at 240 Hz.
 */
const MOST_FRAMES = 14_400;

/**
 * What the page sends back for one scenario: per frame, its time, the draw calls since the frame
 * before and the kit cards mounted; and the length of every long task.
 */
export interface ScenarioRecording {
  readonly times: readonly unknown[];
  readonly drawCalls: readonly unknown[];
  readonly cards: readonly unknown[];
  readonly longTasks: readonly unknown[];
  readonly cameraMoved: unknown;
  /**
   * The milliseconds each dispatched pointer move took to handle (scenario E), and how many
   * blocks were selected when it began.
   */
  readonly hoverMs?: readonly unknown[];
  readonly selected?: unknown;
}

/**
 * One scenario's numbers.
 */
export interface ScenarioReading {
  readonly scenario: Scenario;
  readonly frames: FrameStatistics | undefined;
  readonly longTasks: { readonly count: number; readonly longestMs: number };
  readonly drawCalls: { readonly most: number; readonly median: number };
  readonly cards: { readonly most: number; readonly mostAdded: number };
  readonly cameraMoved: boolean;
  /**
   * Scenario E: the 95th percentile of handling one pointer move, and the blocks selected.
   */
  readonly hover: { readonly p95Ms: number; readonly moves: number };
  readonly selected: number;
}

/**
 * The finite numbers of a list read back from the page, at most MOST_FRAMES of them; anything
 * else is dropped.
 */
export function finiteNumbers(values: readonly unknown[]): number[] {
  const numbers: number[] = [];
  for (const value of values.slice(0, MOST_FRAMES)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      numbers.push(value);
    }
  }
  return numbers;
}

/**
 * The most a count grows from one frame to the next; 0 for fewer than two frames or a count
 * that never grows.
 */
export function mostAdded(counts: readonly number[]): number {
  let most = 0;
  for (let index = 1; index < counts.length; index++) {
    most = Math.max(most, (counts[index] ?? 0) - (counts[index - 1] ?? 0));
  }
  return most;
}

/**
 * The value below which `share` of the list lies, nearest rank; 0 for none.
 */
export function percentile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((one, other) => one - other);
  const at = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(share * sorted.length) - 1),
  );
  return sorted[at] ?? 0;
}

/**
 * The middle value of a list of numbers; 0 for none.
 */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((one, other) => one - other);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle] ?? 0
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/**
 * A scenario's numbers from what the page recorded. A recording that is not one reads as
 * nothing measured: no frames, and a camera that never moved.
 */
export function scenarioReading(
  scenario: Scenario,
  recording: unknown,
): ScenarioReading {
  const field = (name: string): readonly unknown[] => {
    const value = typeof recording === "object" && recording !== null
      ? Reflect.get(recording, name)
      : undefined;
    return Array.isArray(value) ? value : [];
  };
  const calls = finiteNumbers(field("drawCalls"));
  const cards = finiteNumbers(field("cards"));
  const tasks = finiteNumbers(field("longTasks"));
  const moved = typeof recording === "object" && recording !== null &&
    Reflect.get(recording, "cameraMoved") === true;
  const hover = finiteNumbers(field("hoverMs"));
  const chosen = typeof recording === "object" && recording !== null
    ? Reflect.get(recording, "selected")
    : undefined;
  // Frames that drew nothing (the camera still between two of its steps) say nothing of cost.
  const drawn = calls.filter((count) => count > 0);
  return {
    scenario,
    frames: frameStatistics(field("times")),
    longTasks: { count: tasks.length, longestMs: Math.max(0, ...tasks) },
    drawCalls: { most: Math.max(0, ...calls), median: median(drawn) },
    cards: { most: Math.max(0, ...cards), mostAdded: mostAdded(cards) },
    cameraMoved: moved,
    hover: { p95Ms: percentile(hover, 0.95), moves: hover.length },
    selected: typeof chosen === "number" && Number.isFinite(chosen) ? chosen : 0,
  };
}

/**
 * The fewest blocks scenario E must have selected for its reading to count: the board's blocks
 * are 10,000.
 */
export const MOST_SELECTED_MIN = 9_000;

/**
 * The budgets the scenarios are held to, with the reading each takes from a scenario.
 */
const SCENARIO_BUDGETS: readonly {
  readonly id: string;
  readonly reading: (reading: ScenarioReading) => number;
  readonly scenarios: readonly Scenario[];
}[] = [
  {
    id: "canvas.pan-zoom.fps",
    reading: (entry) => entry.frames?.lowestFps ?? 0,
    scenarios: LOD_SCENARIOS,
  },
  {
    id: "canvas.lod.p99-frame",
    reading: (entry) => entry.frames?.p99FrameMs ?? Number.POSITIVE_INFINITY,
    scenarios: LOD_SCENARIOS,
  },
  {
    id: "canvas.lod.long-task",
    reading: (entry) => entry.longTasks.longestMs,
    scenarios: LOD_SCENARIOS,
  },
  {
    id: "canvas.lod.far-draw-calls",
    reading: (entry) => entry.drawCalls.most,
    scenarios: ["A"],
  },
  {
    id: "canvas.lod.cards-per-frame",
    reading: (entry) => entry.cards.mostAdded,
    scenarios: LOD_SCENARIOS,
  },
  {
    id: "canvas.selection.p95-frame",
    reading: (entry) =>
      entry.selected >= MOST_SELECTED_MIN
        ? entry.frames?.p95FrameMs ?? Number.POSITIVE_INFINITY
        : Number.POSITIVE_INFINITY,
    scenarios: ["E"],
  },
  {
    id: "canvas.selection.hover",
    reading: (entry) =>
      entry.selected >= MOST_SELECTED_MIN && entry.hover.moves > 0
        ? entry.hover.p95Ms
        : Number.POSITIVE_INFINITY,
    scenarios: ["E"],
  },
];

/**
 * Each budget's verdict over the scenarios it covers: the worst reading, and whether it passes.
 * A scenario whose camera never moved, or that drew no frames, fails every budget it is under.
 */
export function scenarioBudgets(
  budgets: unknown,
  readings: readonly ScenarioReading[],
): Record<string, unknown>[] {
  return SCENARIO_BUDGETS.map(({ id, reading, scenarios }) => {
    const budget = budgetOf(budgets, id);
    const covered = readings.filter((entry) => scenarios.includes(entry.scenario));
    const values = covered.map(reading);
    const worst = budget?.kind === "min" ? Math.min(...values) : Math.max(...values);
    const measured = covered.length === scenarios.length &&
      covered.every((entry) => entry.cameraMoved && entry.frames !== undefined);
    const passes = budget !== undefined && measured && Number.isFinite(worst) &&
      (budget.kind === "min" ? worst >= budget.limit : worst <= budget.limit);
    return {
      id,
      ...budget,
      reading: Number.isFinite(worst) ? worst : null,
      passes,
    };
  });
}

/**
 * Wraps every WebGL draw call once, counting them on `globalThis.notoriousDrawCalls`.
 */
export const COUNT_DRAW_CALLS = `(() => {
  if (globalThis.notoriousDrawCalls !== undefined) return true;
  const counter = { count: 0 };
  globalThis.notoriousDrawCalls = counter;
  const names = ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"];
  for (const kind of [globalThis.WebGL2RenderingContext, globalThis.WebGLRenderingContext]) {
    if (kind === undefined) continue;
    for (const name of names) {
      const original = kind.prototype[name];
      if (typeof original !== "function") continue;
      kind.prototype[name] = function (...args) {
        counter.count++;
        return original.apply(this, args);
      };
    }
  }
  return true;
})()`;

/**
 * The part of a scenario's script that finds where it happens: the middle of the densest part of
 * the board (the 2,000 unit square holding the most block middles), the camera centered there at
 * a zoom (`about`), and the blocks the writers move, the ones nearest it that are not frames.
 */
const ANCHOR_SCRIPT = `
    const cells = new Map();
    for (const block of harness.blocks()) {
      const key = Math.floor((block.x + block.w / 2) / 2000) + "," +
        Math.floor((block.y + block.h / 2) / 2000);
      cells.set(key, (cells.get(key) ?? 0) + 1);
    }
    let densest = "0,0";
    for (const [key, count] of cells) if (count > (cells.get(densest) ?? 0)) densest = key;
    const [column, row] = densest.split(",").map(Number);
    const anchor = { x: column * 2000 + 1000, y: row * 2000 + 1000 };
    const about = (zoom) => ({ x: anchor.x - width / 2 / zoom, y: anchor.y - height / 2 / zoom, zoom });
    const moved = harness.blocks().filter((block) => block.kind !== "frame")
      .map((block) => ({ block, distance: (block.x - anchor.x) ** 2 + (block.y - anchor.y) ** 2 }))
      .sort((one, other) => one.distance - other.distance).slice(0, writers)
      .map((entry) => entry.block);
`;

/**
 * The part that puts the camera where the scenario starts and lets it settle: A fits the board
 * and waits for the glide to end, C starts 10,000 units left of the anchor at 100%, B and D at
 * the smallest zoom about the anchor.
 */
const START_SCRIPT = `
    if (scenario === "A") {
      harness.fitBoard();
      let steady = 0, last = "";
      for (let wait = 0; wait < 600 && steady < 6; wait++) {
        await frame();
        const camera = harness.camera();
        const key = camera.x + "," + camera.y + "," + camera.zoom;
        steady = key === last ? steady + 1 : 0;
        last = key;
      }
    } else if (scenario === "C") {
      harness.setCamera({ ...about(1), x: anchor.x - width / 2 - 10000 });
    } else if (scenario === "E") {
      // Everything selected, as Ctrl+A on the empty board does, before the sweep begins.
      const keys = { key: "a", ctrlKey: true, bubbles: true, cancelable: true, composed: true };
      globalThis.dispatchEvent(new KeyboardEvent("keydown", keys));
      globalThis.dispatchEvent(new KeyboardEvent("keyup", keys));
      for (let wait = 0; wait < 300 && harness.selection().length < 9000; wait++) await frame();
      harness.setCamera(about(0.01));
    } else {
      harness.setCamera(about(0.01));
    }
    for (let settle = 0; settle < 30; settle++) await frame();
    const base = harness.camera();
`;

/**
 * The part that says where the camera is `elapsed` milliseconds in: A round a circle of 200
 * pixels once a second, C 2,000 pixels a second to the right, B and D from 1% to 400% and back,
 * evenly in doublings.
 */
const PLACE_SCRIPT = `
    const place = (elapsed) => {
      const share = Math.min(1, elapsed / duration);
      if (scenario === "A") {
        const angle = (elapsed / 1000) * Math.PI * 2;
        return {
          x: base.x + (Math.cos(angle) - 1) * 200 / base.zoom,
          y: base.y + Math.sin(angle) * 200 / base.zoom,
          zoom: base.zoom,
        };
      }
      if (scenario === "C") return { ...base, x: base.x + (2000 * elapsed) / 1000 };
      const there = share < 0.5 ? share * 2 : 2 - share * 2;
      return about(0.01 * (4 / 0.01) ** there);
    };
`;

/**
 * The part that watches the page: the kit cards are counted once a frame's work is done, after
 * every animation frame callback (the scene's and the card layer's own), by a message posted from
 * the probe's; long tasks are listened for where the browser reports them.
 */
const WATCH_SCRIPT = `
    const times = [], drawCalls = [], cards = [], longTasks = [], hoverMs = [];
    const pointer = harness.canvas.getBoundingClientRect();
    const channel = new MessageChannel();
    channel.port1.onmessage = () => cards.push(document.querySelectorAll("[data-block]").length);
    let observer = null;
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) longTasks.push(entry.duration);
      });
      observer.observe({ type: "longtask" });
    } catch (error) {
      // A browser without long task entries (a TypeError, or a DOMException for a type it does
      // not know) is measured without them; anything else fails the probe.
      if (!(error instanceof TypeError || error instanceof DOMException)) throw error;
      observer = null;
    }
`;

/**
 * The part that runs the scenario a frame at a time, recording each frame and moving the camera,
 * and in D having the 15 writers move a block each, sent as one patch a frame.
 */
const RUN_SCRIPT = `
    counter.count = 0;
    const selected = harness.selection().length;
    let cameraMoved = false;
    const started = performance.now();
    for (;;) {
      const now = await frame();
      times.push(now);
      drawCalls.push(counter.count);
      counter.count = 0;
      channel.port2.postMessage(null);
      const camera = harness.camera();
      if (camera.x !== base.x || camera.y !== base.y || camera.zoom !== base.zoom) {
        cameraMoved = true;
      }
      const elapsed = now - started;
      if (elapsed >= duration) break;
      harness.setCamera(place(elapsed));
      if (scenario === "E") {
        // The pointer sweeps the board with no button held, as a hover does.
        const beganAt = performance.now();
        harness.canvas.dispatchEvent(new PointerEvent("pointermove", {
          clientX: pointer.left + pointer.width * (0.15 + 0.7 * ((elapsed / 1700) % 1)),
          clientY: pointer.top + pointer.height * (0.25 + 0.5 * Math.abs(Math.sin(elapsed / 900))),
          buttons: 0, button: -1, pointerId: 1, pointerType: "mouse", isPrimary: true,
          bubbles: true, cancelable: true, composed: true,
        }));
        hoverMs.push(performance.now() - beganAt);
      }
      if (scenario === "D") {
        const step = Math.sin((elapsed / 1000) * Math.PI * 2) * 40;
        harness.remote(moved.map((block, index) => ({
          command: "board.block.move",
          input: { id: block.id, x: block.x + step * (index % 2 === 0 ? 1 : -1), y: block.y },
        })), "writers");
      }
    }
    await frame();
    await frame();
    observer?.disconnect();
    channel.port1.close();
    return { times, drawCalls, cards, longTasks, cameraMoved, hoverMs, selected };
`;

/**
 * A script for the page that runs `scenario` for `durationMs` and answers its recording, or null
 * when the story published no harness.
 */
export function scenarioScript(scenario: Scenario, durationMs: number): string {
  return `(async () => {
    const harness = globalThis.notoriousStoryHarness;
    const counter = globalThis.notoriousDrawCalls;
    if (harness === undefined || counter === undefined) return null;
    const scenario = ${JSON.stringify(scenario)};
    const duration = ${JSON.stringify(durationMs)};
    const writers = ${JSON.stringify(WRITERS)};
    const width = harness.canvas.clientWidth;
    const height = harness.canvas.clientHeight;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    ${ANCHOR_SCRIPT}${START_SCRIPT}${PLACE_SCRIPT}${WATCH_SCRIPT}${RUN_SCRIPT}
  })()`;
}

/**
 * Runs the four scenarios on the page, which shows the mixed board's story already, and answers
 * their readings.
 */
export async function measureScenarios(
  page: PlaywrightPage,
  durationMs = SCENARIO_MS,
): Promise<ScenarioReading[]> {
  await page.evaluate<boolean>(COUNT_DRAW_CALLS);
  const readings: ScenarioReading[] = [];
  for (const scenario of SCENARIOS) {
    const recording = await page.evaluate<unknown>(
      scenarioScript(scenario, durationMs),
    );
    readings.push(scenarioReading(scenario, recording));
  }
  return readings;
}

/**
 * The scenarios' report: each reading, and each budget's verdict over them.
 */
export function scenarioReport(
  budgets: unknown,
  readings: readonly ScenarioReading[],
): Record<string, unknown> {
  return {
    story: MIXED_STORY,
    scenarioMs: SCENARIO_MS,
    readings,
    budgets: scenarioBudgets(budgets, readings),
  };
}
