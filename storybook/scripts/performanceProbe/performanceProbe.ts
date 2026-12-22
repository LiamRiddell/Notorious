/**
 * @module
 * The canvas performance probe, `deno task storybook:perf`: opens the built Storybook's
 * 10,000 block board story in Microsoft Edge, pans it with a middle button drag and zooms it
 * with Ctrl and the wheel for a few seconds each, using Playwright's real mouse and keyboard,
 * while the page records every `requestAnimationFrame` time. Then it drags a note with the
 * whole board on screen and at 100%, resizes one by its right handle, and types into a note
 * being edited at 5% and at 400% (blockProbe.ts), and into a table of 1,000 rows, which an agent
 * then sorts, filters and groups while the board pans with the table in view (tableProbe.ts,
 * #1410, against canvas.pan-zoom.fps as `tableViewed`). It prints the lowest frame rate over any
 * second and the 95th percentile frame time for each gesture, and the keystroke times, as JSON,
 * beside the canvas.pan-zoom.fps, canvas.drag.fps, canvas.resize.fps and canvas.keystroke
 * budgets from benchmarks/budgets.json. Last it opens the same board with the context toolbar
 * and a block selected, pans and zooms it and has someone else move the block (no React draw of
 * the toolbar allowed), times placing the toolbar against canvas.toolbar-place, and types into
 * the selected sticky with the toolbar shown against canvas.keystroke (toolbarProbe.ts). Then it
 * pans and zooms each board of BESIDE_BOARDS against its own budget: the generated 1,000 blocks
 * against canvas.pan-zoom.fps (#1382), the styled, board link, shapes, turned, stamp, clipped and
 * lifted sticky (stickyLiftProbe.ts) boards against theirs. Then it runs the level of detail
 * scenarios on the mixed board (scenarioProbe.ts, #159), or only those with `--scenarios`. Last
 * it has twenty others write on the board at 50% (writersProbe.ts, #270), or only that with
 * `--writers`. The context toolbar's frame scenarios (toolbarScenarios.ts, #94) run with the
 * rest, or alone with `--toolbar`. The Activity log of 10,000 entries, open over the board, is
 * scrolled while fifteen writers add entries and a note is typed into with it open
 * (activityProbe.ts, #1446), or only that with `--activity`. The navigation panel docked around the
 * 10,000 block board is opened, closed and opened again while the board pans, then the board pans
 * with it docked (panelProbe.ts, ADR-0462), or only that with `--panel`. The chat's end strip docks
 * and undocks around the board while it pans (endStripProbe.ts), or only that with `--dock` (a plain run reads it too, #3093), and with `--count-work` the chat expand is counted instead of timed (#3169). `--headed` shows the window,
 * `--cpu-slowdown=4` runs the page on a processor four times slower. A missed budget ends the run
 * with code 1 (`--report-only`: 0, #3097). `--report=<path>` also writes the report to a `.json`
 * file under `dist/performance/` before a failing run stops, which the CI job keeps. `--minimap`
 * measures only the minimap's 10,000 and 100,000 block stories against `canvas.minimap.frame`.
 * `--memory` measures only the memory of the mixed 10,000 block board against
 * `canvas.memory.10k-blocks`. `--opening` measures only the page-side open of a 1,000 and a 10,000
 * block board against the `canvas.open.page.*`, `canvas.open.first-frame.10k-blocks` and
 * `canvas.open.longest-frame.10k-blocks` budgets. `--table` measures only
 * the table of 1,000 rows sorted, filtered and grouped while the 10,000 block board pans with it
 * in view, then zoomed, against `canvas.pan-zoom.fps` (#1410), and a keystroke into a cell of its
 * grid and into a field of its cards against `canvas.keystroke` (#1409, #1428). `--typing`
 * measures only the digits typed into a note of 400 lines on the 10,000 block board at 5% and
 * 400% while the real Solve Engine works the note out and its answers come back to the page,
 * against `canvas.keystroke`; it fails when no answer came back (solveProbe.ts, #1502).
 * `--shape-typing` types into a shape of almost 6,000 characters at the same zooms against
 * `canvas.keystroke` (shapeTypingProbe.ts, #1824).
 */
import { printLine } from "../../../tools/printing.ts";
import { checkFlags, reportFailures } from "../probeVerdict.ts";
import { stagesPass } from "../probeStages.ts";
import { ArgumentError, NotFoundError } from "../../../packages/validation/errors.ts";
import { BESIDE_BOARDS, cpuSlowdownOf } from "./probeSetup.ts";
import { runMemory, runProbe } from "./probeMeasure.ts";
import { type ProbePart, runScenarios } from "./storyReports.ts";

/**
 * Whether every budget in a report passed: the pan and zoom budget, the block half's, every
 * board measured beside the largest one (BESIDE_BOARDS) and, when the toolbar was measured, the
 * toolbar's placement and its keystroke with the bar shown.
 */
export function everyBudgetPasses(result: Record<string, unknown>): boolean {
  // The report is plain JSON read back, so each part is read without trusting its shape.
  const field = (value: unknown, name: string): unknown =>
    typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
  const passed = (budget: unknown) => field(budget, "passes") === true;
  const listed = field(result["blocksMeasured"], "budgets");
  const others: readonly unknown[] = Array.isArray(listed) ? listed : [];
  const toolbar = result["toolbar"];
  const toolbarPasses = toolbar === null || toolbar === undefined ||
    (passed(field(toolbar, "budget")) && passed(field(toolbar, "keystroke")));
  const besides = BESIDE_BOARDS.map((board) => field(result, board.entry));
  const besidePasses = besides.every((reading) =>
    reading === null || reading === undefined ||
    passed(field(reading, "budget"))
  );
  const theme = field(result["styled"], "theme");
  const themePasses = theme === undefined || passed(field(theme, "budget"));
  // The table viewed while panned (#1410), when the run measured it.
  const viewed = result["tableViewed"];
  const viewedPasses = viewed === undefined || viewed === null ||
    passed(field(viewed, "budget"));
  return stagesPass(result) && passed(result["budget"]) && others.length > 0 && toolbarPasses &&
    besidePasses &&
    themePasses &&
    viewedPasses &&
    others.every(passed) && scenariosPass(result["scenarios"]) &&
    scenariosPass(result["writers"]) && scenariosPass(result["activity"]) &&
    scenariosPass(result["panel"]) && scenariosPass(result["toolbarScenarios"]) &&
    scenariosPass(result["minimap"]) && scenariosPass(result["opening"]) &&
    scenariosPass(result["dock"]) && scenariosPass(result["memory"]);
}

/**
 * Whether a part's budgets all passed (the level of detail scenarios', the writers'), or it was
 * not measured.
 */
export function scenariosPass(scenarios: unknown): boolean {
  if (scenarios === null || scenarios === undefined) return true;
  const budgets = typeof scenarios === "object" ? Reflect.get(scenarios, "budgets") : undefined;
  return Array.isArray(budgets) && budgets.length > 0 &&
    budgets.every((budget) =>
      typeof budget === "object" && budget !== null &&
      Reflect.get(budget, "passes") === true
    );
}

/**
 * The longest report path `--report=` takes, in characters.
 */
export const MAX_REPORT_PATH = 200;

/**
 * The folder every `--report=` file is written in, from the repository's root: inside `dist/`,
 * which git ignores, and apart from the Storybook build the probe reads.
 */
export const REPORT_FOLDER = "dist/performance";

/**
 * The file the report is also written to with `--report=<path>`, or null when none is asked for:
 * a path from the repository's root inside REPORT_FOLDER, of letters, digits, dots, dashes,
 * underscores and forward slashes, ending in `.json`, with no empty part and none that starts
 * with a dot (so no `.` or `..`), so a report never lands over a source file or the build it
 * measures. Any other path is refused with an ArgumentError before anything is measured.
 */
export function reportPathOf(args: readonly string[]): string | null {
  const given = args.find((arg) => arg.startsWith("--report="));
  if (given === undefined) return null;
  const path = given.slice("--report=".length);
  const parts = path.split("/");
  const plain = path.length <= MAX_REPORT_PATH && /^[A-Za-z0-9._/-]+\.json$/.test(path) &&
    path.startsWith(`${REPORT_FOLDER}/`) &&
    parts.every((part) => part !== "" && !part.startsWith("."));
  if (!plain) {
    throw new ArgumentError({
      message: `the report path ${JSON.stringify(path.slice(0, MAX_REPORT_PATH))} is not a ` +
        `.json path inside ${REPORT_FOLDER}`,
    });
  }
  return path;
}

/**
 * Writes the report to `path` (from reportPathOf) under the repository's root, making its folder
 * first, or does nothing when no path was asked for.
 */
async function writeReport(path: string | null, result: Record<string, unknown>): Promise<void> {
  if (path === null) return;
  const file = new URL(`../../../${path}`, import.meta.url);
  await Deno.mkdir(new URL(".", file), { recursive: true });
  await Deno.writeTextFile(file, `${JSON.stringify(result, null, 2)}\n`);
}

/**
 * Prints a report, writes the `--report` file, names failing rows and exits 1 on a miss (#3097).
 */
async function finish(
  args: readonly string[],
  result: Record<string, unknown>,
  passes: boolean,
): Promise<void> {
  printLine(JSON.stringify(result, null, 2));
  await writeReport(reportPathOf(args), result);
  if (reportFailures(args, result, passes, stagesPass(result))) Deno.exit(1);
}

if (import.meta.main) {
  const headless = !Deno.args.includes("--headed");
  const slowdown = cpuSlowdownOf(Deno.args);
  // A report path that would be refused is refused now, before minutes of measuring.
  reportPathOf(Deno.args);
  checkFlags(Deno.args);
  if (Deno.args.includes("--memory")) {
    const result = await runMemory(headless);
    if (result === null) throw new NotFoundError({ message: "the build has no story for memory" });
    await finish(Deno.args, result, scenariosPass(result["memory"]));
    Deno.exit(0);
  }
  // The flag that runs one part alone, in the order the parts are tried.
  const flags: readonly (readonly [string, ProbePart])[] = [
    ["--toolbar", "toolbar"],
    ["--minimap", "minimap"],
    ["--opening", "opening"],
    ["--writers", "writers"],
    ["--scenarios", "scenarios"],
    ["--table", "table"],
    ["--typing", "typing"],
    ["--shape-typing", "shapeTyping"],
    ["--activity", "activity"],
    ["--panel", "panel"],
    ["--dock", "dock"],
  ];
  const part = flags.find(([flag]) => Deno.args.includes(flag))?.[1] ?? null;
  if (part !== null) {
    const result = await runScenarios(headless, slowdown, part);
    await finish(Deno.args, result, scenariosPass(result[part]) && stagesPass(result));
  } else {
    const result = await runProbe(headless, slowdown);
    await finish(Deno.args, result, everyBudgetPasses(result));
  }
}
