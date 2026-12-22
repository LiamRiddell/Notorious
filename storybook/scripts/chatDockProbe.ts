/**
 * @module
 * The agent chat half of the performance probe (agent chat step 4, run with `--dock` after the end strip's),
 * on the stories of the real chat layer around the 10,000 block board (`App/Agent chat`,
 * storybook/harness/chatStory.tsx), which publish the same control the end strip stories do:
 *
 * - The board is panned with the chat's bar at rest, then while the chat docks and undocks (the
 *   commands a person's keys run), then with the chat docked, against `canvas.pan-zoom.fps`,
 *   `chat.dock.fps` and `chat.dock.renderer-resizes` (endStripProbe.ts `measureDock`).
 * - The board is panned with the floating panel open, glass over the canvas.
 * - The context toolbar's placement is read on the largest board with the bar at rest, with the
 *   panel open and with the chat docked, against `canvas.toolbar-place`.
 *
 * A run counts only as endStripProbe.ts counts one, and the floating pan must also move the camera
 * and read frames over a board of 10,000 blocks.
 */
import { delay } from "../../packages/common/module.ts";
import {
  DOCK_FPS_BUDGET,
  DOCK_LEAST_BLOCKS,
  DOCK_READY,
  DOCK_RESIZES_BUDGET,
  type DockMeasurement,
  dockRunCounts,
  PAN_BUDGET,
  PAN_MS,
  PLACE_BUDGET,
  placement,
  row,
  STILL_PAN_MS,
} from "./endStripProbe.ts";
import { measuredPan, panMovedCamera, type PanReading, READ_PANEL_BLOCKS } from "./panelProbe.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";
import type { ToolbarMeasurement } from "./toolbarProbe.ts";

/**
 * The story the dock and undock are measured on, with the bar at rest.
 */
export const CHAT_DOCK_STORY = "app-agent-chat--over-the-board";

/**
 * The story the board is panned on with the panel floating.
 */
export const CHAT_FLOATING_STORY = "app-agent-chat--over-the-board-floating";

/**
 * The stories the toolbar's placement is read on: the bar at rest, the panel open, the chat docked.
 */
export const CHAT_TOOLBAR_STORIES = Object.freeze({
  bar: "app-agent-chat--toolbar-with-the-bar",
  panel: "app-agent-chat--toolbar-with-the-panel",
  column: "app-agent-chat--toolbar-with-the-column",
});

/**
 * The middle of the circle the floating panel's pan draws: left of the panel, which covers the
 * middle of the board and would take the drag.
 */
const BESIDE_PANEL = Object.freeze({ x: 150, y: 400 });

/**
 * What the floating panel's pan measured.
 */
export interface FloatingMeasurement {
  readonly blocks: number;
  readonly pan: PanReading;
}

/**
 * Pans the board with the panel floating over it.
 */
export async function measureFloatingPan(page: PlaywrightPage): Promise<FloatingMeasurement> {
  await page.waitForFunction(DOCK_READY, undefined, { timeout: 30_000, polling: "raf" });
  const counted = await page.evaluate<unknown>(READ_PANEL_BLOCKS);
  const blocks = typeof counted === "number" && Number.isFinite(counted) ? counted : 0;
  await delay(800);
  const pan = await measuredPan(page, STILL_PAN_MS, () => Promise.resolve(), BESIDE_PANEL);
  return { blocks, pan };
}

/**
 * The page script that expands the bar, as the key does, and reads when the first frame of the
 * backplate's animation was drawn and the longest long task in the second after.
 */
export const EXPAND_SCRIPT = `(async () => {
  const durations = [];
  const watch = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) durations.push(entry.duration);
  });
  watch.observe({ entryTypes: ["longtask"] });
  const started = performance.now();
  globalThis.notoriousChatCommand("app.chat.expand", {});
  const first = await new Promise((resolve) => {
    const tick = () => {
      const plate = document.querySelector("[data-chat-backplate]");
      const running = plate === null ? [] : plate.getAnimations();
      if (running.some((one) => one.playState === "running")) resolve(performance.now() - started);
      else if (performance.now() - started > 1000) resolve(null);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await new Promise((resolve) => setTimeout(resolve, 1000));
  watch.disconnect();
  return { first, longest: durations.length === 0 ? 0 : Math.max(...durations) };
})()`;

/**
 * `EXPAND_SCRIPT` with the work of the press counted (#3169): the reads that force a layout, the style
 * reads, the changes to the page and the frames. It wraps those reads, so its first-frame time is
 * not the budget's reading; it runs only on its own, with `--count-work`.
 */
export const COUNTED_EXPAND_SCRIPT = `(async () => {
  const durations = [];
  const watch = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) durations.push(entry.duration);
  });
  watch.observe({ entryTypes: ["longtask"] });
  // The work the press causes, counted and not timed (#3169): the reads that force a layout, the
  // style reads, the changes to the page and the frames drawn before the first animated one.
  const work = { layoutReads: 0, styleReads: 0, mutations: 0, frames: 0 };
  const undo = [];
  const count = (proto, name, key) => {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    if (descriptor === undefined) return;
    if (typeof descriptor.value === "function") {
      const original = descriptor.value;
      Object.defineProperty(proto, name, { ...descriptor, value: function (...args) {
        work[key]++;
        return original.apply(this, args);
      } });
    } else if (descriptor.get !== undefined) {
      const original = descriptor.get;
      Object.defineProperty(proto, name, { ...descriptor, get: function () {
        work[key]++;
        return original.call(this);
      } });
    } else return;
    undo.push(() => Object.defineProperty(proto, name, descriptor));
  };
  count(Element.prototype, "getBoundingClientRect", "layoutReads");
  count(Element.prototype, "getClientRects", "layoutReads");
  for (const name of ["clientWidth", "clientHeight", "scrollWidth", "scrollHeight", "scrollTop"]) {
    count(Element.prototype, name, "layoutReads");
  }
  for (const name of ["offsetWidth", "offsetHeight", "offsetTop", "offsetLeft"]) {
    count(HTMLElement.prototype, name, "layoutReads");
  }
  count(window, "getComputedStyle", "styleReads");
  const changes = new MutationObserver((list) => {
    work.mutations += list.length;
  });
  changes.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const started = performance.now();
  globalThis.notoriousChatCommand("app.chat.expand", {});
  const first = await new Promise((resolve) => {
    const tick = () => {
      work.frames++;
      const plate = document.querySelector("[data-chat-backplate]");
      const running = plate === null ? [] : plate.getAnimations();
      if (running.some((one) => one.playState === "running")) resolve(performance.now() - started);
      else if (performance.now() - started > 1000) resolve(null);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  work.mutations += changes.takeRecords().length;
  changes.disconnect();
  for (const restore of undo) restore();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  watch.disconnect();
  return { first, longest: durations.length === 0 ? 0 : Math.max(...durations), work };
})()`;

/**
 * The longest task, in milliseconds, the expand may leave: the long task threshold.
 */
export const LONG_TASK_MS = 50;

/**
 * What the expand measured: the press to the first animated frame, and the longest long task.
 */
export interface ExpandMeasurement {
  readonly first: number | null;
  readonly longest: number | null;
  readonly blocks: number;
  /**
   * What the press did, counted: layout reads, style reads, page changes and frames before the
   * first animated one. Read by count, which a busy machine does not move (#3169).
   */
  readonly work: Readonly<Record<string, number>> | null;
}

/**
 * The counts a page script read, keeping only the finite numbers; null when there are none.
 */
export function workOf(read: unknown): Readonly<Record<string, number>> | null {
  if (typeof read !== "object" || read === null || Array.isArray(read)) return null;
  const kept: Record<string, number> = {};
  for (const [name, value] of Object.entries(read)) {
    if (typeof value === "number" && Number.isFinite(value)) kept[name] = value;
  }
  return Object.keys(kept).length === 0 ? null : kept;
}

/**
 * Presses the chat's bar open over the 10,000 block board and reads how soon it moved. `around`,
 * when given, runs the press inside itself.
 */
export async function measureExpand(
  page: PlaywrightPage,
  countWork = false,
  around: (press: () => Promise<unknown>) => Promise<unknown> = (press) => press(),
): Promise<ExpandMeasurement> {
  await page.waitForFunction(DOCK_READY, undefined, { timeout: 30_000, polling: "raf" });
  const counted = await page.evaluate<unknown>(READ_PANEL_BLOCKS);
  const blocks = typeof counted === "number" && Number.isFinite(counted) ? counted : 0;
  await delay(800);
  // `around` lets a profile watch the press and nothing before it (chatExpandProfile.ts, #3169).
  const read = await around(() =>
    page.evaluate<unknown>(countWork ? COUNTED_EXPAND_SCRIPT : EXPAND_SCRIPT)
  );
  const first = typeof read === "object" && read !== null ? Reflect.get(read, "first") : null;
  const longest = typeof read === "object" && read !== null ? Reflect.get(read, "longest") : null;
  const reported = typeof read === "object" && read !== null ? Reflect.get(read, "work") : null;
  return {
    first: typeof first === "number" && Number.isFinite(first) ? first : null,
    longest: typeof longest === "number" && Number.isFinite(longest) ? longest : null,
    blocks,
    work: workOf(reported),
  };
}

/**
 * The rows of the pan and the dock: the renderer's resizes, the frame rates through the dock and
 * undock, and the pan with the bar at rest, the panel floating and the chat docked.
 */
function panRows(
  budgets: unknown,
  run: DockMeasurement,
  floating: FloatingMeasurement | null,
): Record<string, unknown>[] {
  const counts = dockRunCounts(run);
  const resizes = run.dockResizes === null || run.undockResizes === null
    ? null
    : Math.max(run.dockResizes, run.undockResizes);
  const floatingCounts = floating !== null && floating.blocks >= DOCK_LEAST_BLOCKS &&
    panMovedCamera(floating.pan) && floating.pan.frames !== undefined;
  const lowest = (pan: PanReading | undefined) => pan?.frames?.lowestFps ?? null;
  return [
    row(budgets, DOCK_RESIZES_BUDGET, "chat dock and undock, the larger", resizes, counts),
    row(budgets, DOCK_FPS_BUDGET, "chat pan during dock and undock", lowest(run.moving), counts),
    row(
      budgets,
      DOCK_FPS_BUDGET,
      "chat idle, the glide alone",
      run.idle.frames?.lowestFps ?? null,
      counts,
    ),
    row(budgets, PAN_BUDGET, "pan, chat bar at rest", lowest(run.closed), counts),
    row(budgets, PAN_BUDGET, "pan, chat docked", lowest(run.open), counts),
    row(budgets, PAN_BUDGET, "pan, chat panel floating", lowest(floating?.pan), floatingCounts),
  ];
}

/**
 * The chat half's report: each reading against its budget, with the case it was read in.
 */
export function chatDockReport(
  budgets: unknown,
  run: DockMeasurement,
  floating: FloatingMeasurement | null,
  expand: ExpandMeasurement | null,
  toolbars: Readonly<Record<"bar" | "panel" | "column", ToolbarMeasurement | null>>,
  countWork = false,
): Record<string, unknown> {
  // A reading counts only from a run that held 10,000 blocks and moved what it says it moved.
  const expands = expand !== null && expand.blocks >= DOCK_LEAST_BLOCKS && expand.first !== null &&
    expand.longest !== null && expand.longest <= LONG_TASK_MS;
  const bar = placement(toolbars.bar);
  const panel = placement(toolbars.panel);
  const column = placement(toolbars.column);
  return {
    story: CHAT_DOCK_STORY,
    blocks: run.blocks,
    counts: dockRunCounts(run),
    dockResizes: run.dockResizes,
    undockResizes: run.undockResizes,
    idle: run.idle,
    closed: run.closed.frames ?? null,
    moving: run.moving.frames ?? null,
    open: run.open.frames ?? null,
    floating: floating?.pan.frames ?? null,
    expand,
    budgets: [
      // The counted run wraps the page's reads, so its first frame is never held to the budget.
      ...(countWork ? [] : [
        row(
          budgets,
          "chat.expand.first-frame",
          "bar to panel, 10,000 blocks",
          expand?.first ?? null,
          expands,
        ),
      ]),
      ...panRows(budgets, run, floating),
      row(budgets, PLACE_BUDGET, "toolbar place, chat bar at rest", bar.ms, bar.counts),
      row(budgets, PLACE_BUDGET, "toolbar place, chat panel open", panel.ms, panel.counts),
      row(budgets, PLACE_BUDGET, "toolbar place, chat docked", column.ms, column.counts),
    ],
  };
}

/**
 * How long the dock half pans while the strip moves, which the report names.
 */
export const CHAT_PAN_MS = PAN_MS;
