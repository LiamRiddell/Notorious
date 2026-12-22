/**
 * @module
 * The first paint and skeleton runs on the built app (#1716, design specification 4.11): what each
 * run measures, the fixtures it opens, and how a reading is held to its budget in
 * `benchmarks/budgets.json`. Pure, so tests hold the plan without an app.
 *
 * - `app.first-paint.board`: from the press that opens the board to the first frame the page
 *   painted with the board's canvas, with the 10,000-block board (`--first-paint-board`).
 * - `app.first-paint.home`: from the press on Home to the first frame the page painted with Home's
 *   frame and its card skeletons or cards, with 1,000 boards in the vault (`--first-paint-home`).
 * - `app.skeleton.swap`: the longest frame between the board's first frame and its content
 *   arriving, with a board of 500 blocks that hold content (`--skeleton-swap`).
 * - `app.new-board.interactive`: from the press on File, New board to the new board's first load,
 *   the moment the held keys and presses are played to it and it takes a click and typing
 *   (`--new-board`, #2053).
 *
 * ```mermaid
 * flowchart LR
 *   FIXTURE["Import the fixture"] --> ARM["Arm the page's probe"]
 *   ARM --> PRESS["Press as a person does"]
 *   PRESS --> READ["Read the frame times"]
 *   READ --> HOLD["Hold the p95 to the budget"]
 * ```
 */
import { missedBudgets } from "../../benchmarks/budgetCheck.ts";
import { nearestRank } from "./switchPlan.ts";

/**
 * The three budgets, and the flag of the run that measures each.
 */
export const PAINT_RUNS = Object.freeze(
  {
    board: { budget: "app.first-paint.board", flag: "--first-paint-board" },
    home: { budget: "app.first-paint.home", flag: "--first-paint-home" },
    swap: { budget: "app.skeleton.swap", flag: "--skeleton-swap" },
    newBoard: { budget: "app.new-board.interactive", flag: "--new-board" },
  } as const,
);

/**
 * One of the runs.
 */
export type PaintRun = keyof typeof PAINT_RUNS;

/**
 * The boards Home is opened with (the budget's 1,000).
 */
export const HOME_BOARDS = 1_000;

/**
 * The blocks of the board the swap is read on (the budget's 500).
 */
export const SWAP_BLOCKS = 500;

/**
 * How many opens are read for a budget, after `WARM_PAINTS` that are not.
 */
export const MEASURED_PAINTS = 20;

/**
 * How many opens come first, to warm what the app keeps.
 */
export const WARM_PAINTS = 2;

/**
 * The fewest opens a reading is held to its budget on.
 */
export const MIN_PAINTS = 10;

/**
 * How long the probe watches after a press, in milliseconds.
 */
export const WATCH_MS = 4_000;

/**
 * How long after the content has loaded the swap is still watched, for its cross fade.
 */
export const SWAP_TAIL_MS = 250;

/**
 * The name of the board the swap run opens, and of the one it opens it from.
 */
export const SWAP_BOARD = "Five hundred";

/**
 * The name of the board each run opens it from.
 */
export const START_BOARD = "Paint start";

/**
 * The name of board `index` of the Home fixture.
 */
export function homeBoardName(index: number): string {
  return `Home board ${index + 1}`;
}

/**
 * The command that puts the one note of board `index` of the Home fixture on its board, so every
 * Home card has a picture to arrive: a title and two points, as `notesCanvas` writes them.
 */
export function homeNoteCall(index: number): {
  readonly command: "board.block.add";
  readonly input: { readonly block: Readonly<Record<string, string | number>> };
} {
  return {
    command: "board.block.add",
    input: {
      block: {
        id: `home-note-${index + 1}`,
        kind: "note",
        x: 0,
        y: 0,
        w: 180,
        h: 120,
        title: homeBoardName(index),
        text: "- first point\n- second point",
      },
    },
  };
}

/**
 * The JSON Canvas file of a board of `count` notes in a grid, each holding a title and a point,
 * so every block has content to arrive.
 */
export function notesCanvas(count: number, title: string): string {
  const columns = 25;
  const nodes = [];
  for (let index = 0; index < count; index++) {
    nodes.push({
      id: `note-${index}`,
      type: "text",
      text: `# ${title} ${index + 1}\n- first point\n- second point`,
      x: (index % columns) * 220,
      y: Math.floor(index / columns) * 160,
      width: 180,
      height: 120,
      notorious: { kind: "note" },
    });
  }
  return JSON.stringify({ nodes, edges: [] });
}

/**
 * One long frame the page reported: when it began and how long it was, when its render and its
 * style and layout began, and the scripts that ran in it.
 */
export interface LongFrame {
  readonly start: number;
  readonly duration: number;
  readonly renderStart: number;
  readonly styleStart: number;
  readonly scripts: readonly {
    readonly name: string;
    readonly source: string;
    readonly invoker: string;
    readonly duration: number;
    readonly forced: number;
  }[];
}

/**
 * What the probe in the page answers after a press: the time of the first frame that painted what
 * was asked for (null when none did within the watch), and the time of every frame since the
 * press, and the marks of the open.
 */
export interface PaintProbe {
  readonly paintedAt: number | null;
  /**
   * Canvases added to the page or changed in size while the probe watched, with when, so a run
   * that misses can say whether a canvas was made or resized inside the swap.
   */
  readonly canvases?: readonly { readonly at: number; readonly what: string }[];
  /**
   * The frames the browser reports as long (`long-animation-frame`), with the scripts that ran in
   * each, so a run that misses names the step that held the thread; absent where the page has none.
   */
  readonly loaf?: readonly LongFrame[];
  readonly frames: readonly number[];
  readonly firstFrameAt: number | null;
  readonly loadedAt: number | null;
  readonly pressedAt: number;
}

/**
 * The time from the press to the first painted frame, or null when none painted.
 */
export function paintTime(probe: PaintProbe): number | null {
  return probe.paintedAt === null ? null : probe.paintedAt - probe.pressedAt;
}

/**
 * The time from the press on New board to the new board's first load, which is when it takes a
 * click and typing (#2053, ADR-0434 section 14). A `loaded` mark from before the press belongs to
 * the board that was left, so it does not count; null when the new board marked none.
 */
export function newBoardTime(probe: PaintProbe): number | null {
  if (probe.loadedAt === null || probe.loadedAt < probe.pressedAt) return null;
  return Math.round((probe.loadedAt - probe.pressedAt) * 10) / 10;
}

/**
 * The longest gap between two frames while the swap happens: from the board's first frame to a
 * quarter second after its content loaded. Null when the open marked neither, or fewer than two
 * frames fell in the window.
 */
export function swapTime(probe: PaintProbe): number | null {
  if (probe.firstFrameAt === null || probe.loadedAt === null) return null;
  const from = probe.firstFrameAt;
  const to = probe.loadedAt + SWAP_TAIL_MS;
  const inside = probe.frames.filter((at) => Number.isFinite(at) && at >= from && at <= to);
  if (inside.length < 2) return null;
  let longest = 0;
  for (let index = 1; index < inside.length; index++) {
    longest = Math.max(longest, (inside[index] ?? 0) - (inside[index - 1] ?? 0));
  }
  return Math.round(longest * 10) / 10;
}

/**
 * The longest gap, in milliseconds, that still counts as one frame coming after another when the
 * display's pace is read from them; a longer one is a stall or a page at rest.
 */
export const DISPLAY_PACE_MAX_MS = 25;

/**
 * The display's pace as the page saw it, for the line a reading carries (open question 15): the
 * median gap between the animation frames of every open, in milliseconds, and the rate it makes.
 * The page's frames come at the pace the browser gives it, which is not always the rate the
 * operating system reports for the display, so a reading records this one. Null when the opens
 * hold no two frames within `DISPLAY_PACE_MAX_MS` of each other.
 */
export function displayPace(
  probes: readonly PaintProbe[],
): { readonly medianMs: number; readonly hertz: number } | null {
  const gaps: number[] = [];
  for (const probe of probes) {
    for (let index = 1; index < probe.frames.length; index++) {
      const before = probe.frames[index - 1];
      const after = probe.frames[index];
      if (before === undefined || after === undefined) continue;
      const gap = after - before;
      if (Number.isFinite(gap) && gap > 0 && gap <= DISPLAY_PACE_MAX_MS) gaps.push(gap);
    }
  }
  if (gaps.length === 0) return null;
  gaps.sort((first, second) => first - second);
  const medianMs = gaps[Math.floor(gaps.length / 2)] ?? 0;
  return { medianMs, hertz: 1000 / medianMs };
}

/**
 * The line a run prints after its reading: the display's pace as the page saw it.
 */
export function displayLine(probes: readonly PaintProbe[]): string {
  const pace = displayPace(probes);
  return pace === null
    ? "display: no frames read"
    : `display: frames every ${pace.medianMs.toFixed(1)} ms (${pace.hertz.toFixed(0)} Hz)`;
}

/**
 * The long frames of an open that fall in the swap's window (from the board's first frame to a
 * quarter second after its content loaded), the longest first, as lines for the run's report: each
 * names its duration, its render and style and layout starts, and its scripts by their function,
 * source and cost. Empty when the page reported none.
 */
export function swapLongFrames(probe: PaintProbe, most = 3): string[] {
  if (probe.firstFrameAt === null || probe.loadedAt === null) return [];
  const from = probe.firstFrameAt;
  const to = probe.loadedAt + SWAP_TAIL_MS;
  return (probe.loaf ?? [])
    .filter((frame) => frame.start + frame.duration >= from && frame.start <= to)
    .sort((one, other) => other.duration - one.duration)
    .slice(0, most)
    .map((frame) => {
      const scripts = [...frame.scripts].sort((one, other) => other.duration - one.duration)
        .slice(0, 3)
        .map((script) =>
          `${script.invoker} ${script.name || "(anonymous)"} ${script.source} ` +
          `${Math.round(script.duration)} ms, forced layout ${Math.round(script.forced)} ms`
        );
      const render = Math.round(frame.duration - (frame.renderStart - frame.start));
      return `long frame ${Math.round(frame.duration)} ms at ${
        Math.round(frame.start - from)
      } ms ` +
        `(render and paint ${render} ms): ${scripts.join("; ") || "no script"}`;
    });
}

/**
 * The canvases made or resized from the board's first frame to the end of the swap's window, each
 * as a line giving when after the first frame.
 */
export function canvasChanges(probe: PaintProbe): string[] {
  if (probe.firstFrameAt === null || probe.loadedAt === null) return [];
  const from = probe.firstFrameAt;
  const to = probe.loadedAt + SWAP_TAIL_MS;
  return (probe.canvases ?? [])
    .filter((change) => change.at >= from - 100 && change.at <= to)
    .map((change) => `at ${Math.round(change.at - from)} ms: ${change.what}`);
}

/**
 * A run's reading: its opens, and the 95th percentile and the range of what was read.
 */
export interface PaintReading {
  readonly run: PaintRun;
  readonly opens: number;
  readonly p95Ms: number;
  readonly medianMs: number;
  readonly maxMs: number;
  readonly timesMs: readonly number[];
}

/**
 * The reading of `times`, the opens that painted what was asked for in milliseconds.
 */
export function paintReading(run: PaintRun, times: readonly number[]): PaintReading {
  const rounded = (value: number) => Math.round(value * 10) / 10;
  return {
    run,
    opens: times.length,
    p95Ms: rounded(nearestRank(times, 0.95)),
    medianMs: rounded(nearestRank(times, 0.5)),
    maxMs: rounded(nearestRank(times, 1)),
    timesMs: times,
  };
}

/**
 * What is wrong with a reading against the budgets file: the budget missed or nothing measured,
 * and fewer opens read than `MIN_PAINTS`.
 */
export function paintProblems(budgets: unknown, reading: PaintReading): string[] {
  const id = PAINT_RUNS[reading.run].budget;
  const problems = missedBudgets(budgets, [{
    id,
    value: reading.p95Ms,
    unmeasured: `${id}: nothing painted what was asked for`,
  }]);
  if (reading.opens < MIN_PAINTS) {
    problems.push(`${id}: ${reading.opens} opens were read, fewer than ${MIN_PAINTS}`);
  }
  return problems;
}
