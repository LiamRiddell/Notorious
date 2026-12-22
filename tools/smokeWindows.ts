/**
 * @module
 * The everyday run on the built Windows app (#1379, docs/architecture/desktop-shell.md):
 *
 *     deno task smoke:windows [--skip-build] [--scratch <folder>] [--switch-only] [--enforce]
 *
 * builds the app with `deno task build:windows` and starts `dist/notorious/notorious.exe` with
 * every folder it, WebView2 and Windows write to inside a new scratch folder
 * (`smoke/scratchFolders.ts`), never the person's own vaults or app data. Over the webview's
 * DevTools port it goes the everyday path as a person would (`smoke/everydaySteps.ts`): makes a
 * vault by its typed path, the first project and a board, places a note, a sticky and a shape,
 * types into each, edits, moves, selects and resizes them, and moves the camera. It reads what
 * it left, quits through the main menu's Exit, starts the app again and checks that the vault,
 * the board, every block's text, place and size and the camera came back as left
 * (`smoke/boardSnapshot.ts`). Then it exports the board, a selection and a board of 10,000
 * stickies it imports as PNG files through Windows' real save dialog and holds each file to the
 * window (`smoke/pictureRun.ts`, #1414). Last it imports two boards of 1,000 blocks and switches
 * between them from the boards menu, reading each switch from the press to the first frame drawn
 * with the new board's blocks (`smoke/switchSteps.ts`, #1443); `--switch-only` makes the vault and
 * runs that part alone, and `--enforce` fails the run when the 95th percentile misses
 * `app.switch.1k-blocks`. It prints each step, writes `everydayRun.json` and a picture of each
 * part's last screen into the scratch folder, and ends with 0 only when everything came back,
 * every picture passed and, with `--enforce`, the switch held its budget. A run that stops leaves
 * no app running.
 *
 * ```mermaid
 * flowchart LR
 *   Build[deno task build:windows] --> Scratch[a new scratch folder]
 *   Scratch --> First[first start: the everyday path] --> Exit[Exit]
 *   Exit --> Second[second start: read it back] --> Compare[as left?]
 *   Compare --> Pictures[PNG exports through the save dialog]
 *   Pictures --> Switches[switches between two 1,000-block boards]
 *   Switches --> Report[everydayRun.json, exit code]
 * ```
 */
import { join } from "@std/path";
import {
  ArgumentError,
  InvalidOperationError,
  NotSupportedError,
} from "@notorious/validation/errors";
import { type AppSnapshot, compareSnapshots } from "./smoke/boardSnapshot.ts";
import { type RunningApp, startApp, stopApp, waitForExit } from "./smoke/appProcess.ts";
import {
  boardShown,
  editAndQuit,
  editNote,
  makeBoard,
  makeProject,
  makeVault,
  moveCamera,
  moveEach,
  moveTogether,
  placeBlocks,
  quit,
  resizeEach,
  screenProblems,
  takeSnapshot,
  type WorkingBoard,
} from "./smoke/everydaySteps.ts";
import { cycleRegions } from "./smoke/regionSteps.ts";
import type { PageDriver } from "./smoke/pageDriver.ts";
import { exportPictures } from "./smoke/pictureRun.ts";
import { runVersions } from "./smoke/runVersions.ts";
import { type RunReport, StepRecorder } from "./smoke/runReport.ts";
import {
  foldersToMake,
  type ScratchLayout,
  scratchLayout,
  scratchProblem,
} from "./smoke/scratchFolders.ts";
import { measureSwitches } from "./smoke/switchSteps.ts";
import { switchProblems, type SwitchReading } from "./smoke/switchPlan.ts";
import { PAINT_RUNS, paintProblems, type PaintReading, type PaintRun } from "./smoke/paintPlan.ts";
import { measurePaint } from "./smoke/paintSteps.ts";
import { chatStreamProblems, reportOf, summarize } from "./smoke/chatStreamPlan.ts";
import { measureChatStream } from "./smoke/chatStreamSteps.ts";
import { measureStrip } from "./smoke/stripSteps.ts";
import { startStandIn } from "./smoke/standInModel.ts";
import { readBudgetsFile } from "../benchmarks/budgetCheck.ts";
import { printError, printLine } from "./terminal.ts";

/**
 * The built app, from the repository's root.
 */
export const EXECUTABLE = join("dist", "notorious", "notorious.exe");

/**
 * What the command line asks for.
 */
export interface SmokeOptions {
  /**
   * Run the build already in `dist/notorious` rather than building first.
   */
  readonly skipBuild: boolean;
  /**
   * The scratch folder to run in, or null for a new one in the system's temporary folder.
   */
  readonly scratch: string | null;
  /**
   * Make the vault and run the board switches alone, leaving out the everyday path and the
   * picture exports.
   */
  readonly switchOnly: boolean;
  /**
   * Fail the run when the switches miss their budget; without it the reading is reported only.
   */
  readonly enforce: boolean;
  /**
   * Run the chat stream part alone (`--chat-stream`, #3178): a turn through the stream worker
   * against a stand-in model server, with a keystroke and a pan read while the reply streams.
   */
  readonly chatStream: boolean;
  /**
   * Run the frame strip of Home to a board with the bridge slowed 300 ms alone
   * (`--board-strip`, #3313): a picture of the page every few milliseconds and the rectangle of
   * each landmark of the board's frame in every animation frame.
   */
  readonly strip: boolean;
  /**
   * The first paint or skeleton run to make alone (`--first-paint-board`, `--first-paint-home`,
   * `--skeleton-swap`, #1716), or null for none.
   */
  readonly paint: PaintRun | null;
}

/**
 * The flags the command line takes, each a field of `SmokeOptions` set to true.
 */
const FLAGS: Readonly<
  Record<string, "skipBuild" | "switchOnly" | "enforce" | "chatStream" | "strip">
> = Object.freeze({
  "--skip-build": "skipBuild",
  "--switch-only": "switchOnly",
  "--enforce": "enforce",
  "--chat-stream": "chatStream",
  "--board-strip": "strip",
});

/**
 * Reads the command line. Throws an `ArgumentError` on an argument it does not know.
 */
export function parseOptions(args: readonly string[]): SmokeOptions {
  const flags = {
    skipBuild: false,
    switchOnly: false,
    enforce: false,
    chatStream: false,
    strip: false,
  };
  let scratch: string | null = null;
  let paint: PaintRun | null = null;
  // Each argument is a flag, a paint run, `--scratch` with its folder, or an error.
  for (let i = 0; i < args.length; i++) {
    const argument = args[i] ?? "";
    const flag = Object.hasOwn(FLAGS, argument) ? FLAGS[argument] : undefined;
    const run = paintRunOf(argument);
    if (flag !== undefined) flags[flag] = true;
    else if (run !== null) paint = run;
    else if (argument === "--scratch" && typeof args[i + 1] === "string") {
      scratch = args[i + 1] ?? null;
      i += 1;
    } else {
      throw new ArgumentError({
        message:
          `unknown argument ${
            JSON.stringify(argument)
          }; use --skip-build, --scratch <folder>, --switch-only, --first-paint-board, ` +
          `--first-paint-home, --skeleton-swap, --new-board, --chat-stream, --board-strip or --enforce`,
      });
    }
  }
  return { ...flags, scratch, paint };
}

/**
 * The paint run a flag names, or null for any other word.
 */
function paintRunOf(argument: string): PaintRun | null {
  for (const run of ["board", "home", "swap", "newBoard"] as const) {
    if (PAINT_RUNS[run].flag === argument) return run;
  }
  return null;
}

/**
 * Builds the app with `deno task build:windows`, its output shown as it runs.
 */
async function build(): Promise<void> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["task", "build:windows"],
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!output.success) {
    throw new InvalidOperationError({ message: "deno task build:windows failed" });
  }
}

/**
 * The scratch folder's layout, made, after the check that keeps it apart from the person's own
 * folders.
 */
async function prepareScratch(named: string | null): Promise<ScratchLayout> {
  const root = named ?? await Deno.makeTempDir({ prefix: "notorious-everyday-" });
  const problem = scratchProblem(root, (name) => Deno.env.get(name));
  if (problem !== null) throw new ArgumentError({ message: problem });
  const layout = scratchLayout(root);
  for (const folder of foldersToMake(layout)) await Deno.mkdir(folder, { recursive: true });
  return layout;
}

/**
 * Saves a picture of the page into the scratch folder.
 */
async function savePicture(app: RunningApp, layout: ScratchLayout, name: string): Promise<void> {
  await Deno.writeFile(join(layout.root, name), await app.page.screenshot());
}

/**
 * Starts the app, runs `part` on it, which ends with Exit, and waits for the app to end; an app
 * left running by a part that stopped is ended at once.
 */
async function withApp<Value>(
  executable: string,
  layout: ScratchLayout,
  recorder: StepRecorder,
  part: (app: RunningApp) => Promise<Value>,
): Promise<Value> {
  const app = await recorder.step(
    "start the app",
    () => startApp(executable, layout, join(layout.root, "app.log")),
  );
  try {
    const value = await part(app);
    const code = await recorder.step("the app ends", () => waitForExit(app));
    recorder.check(code === 0 ? null : `the app ended with exit code ${code}`);
    return value;
  } catch (error) {
    // A step that stopped the run leaves a picture of the page as it was, to read the cause from.
    try {
      await savePicture(app, layout, "stopped.png");
    } catch (pictureFailure) {
      printLine(`no picture of the stopped page: ${String(pictureFailure).slice(0, 160)}`);
    }
    throw error;
  } finally {
    await stopApp(app);
  }
}

/**
 * Makes the vault, the project and the board from an empty profile, adds the blocks and works
 * on them, and answers the board as worked on.
 */
async function workOnBoard(
  page: PageDriver,
  layout: ScratchLayout,
  recorder: StepRecorder,
): Promise<WorkingBoard> {
  await recorder.step("make a vault by its typed path", () => makeVault(page, layout));
  await recorder.step("make the first project", () => makeProject(page));
  const board = await recorder.step("make a board", () => makeBoard(page));
  let working = await recorder.step(
    "add a note, a sticky and a shape",
    () => placeBlocks(page, board),
  );
  working = await recorder.step("edit the note", () => editNote(page, working));
  working = await recorder.step("move each block", () => moveEach(page, working));
  working = await recorder.step("resize each block", () => resizeEach(page, working));
  return await recorder.step("select all three and move them", () => moveTogether(page, working));
}

/**
 * The first part: the everyday path from an empty profile, what it left, and a last edit with
 * Exit chosen at once after it. Answers what must come back.
 */
async function firstPart(
  executable: string,
  layout: ScratchLayout,
  recorder: StepRecorder,
): Promise<AppSnapshot> {
  return await withApp(executable, layout, recorder, async (app) => {
    const page = app.page;
    const working = await workOnBoard(page, layout, recorder);
    await recorder.step("zoom and scroll", () => moveCamera(page, working));
    // F6 goes round the window's regions and back to the board, Shift+F6 the other way (#1731).
    await recorder.step("cycle the regions with F6", () => cycleRegions(page));
    // What was left is read once the camera is kept, and the screen is held to it.
    const left = await recorder.step("read what was left", () => takeSnapshot(page));
    recorder.check(left.crashed ? "the app says it crashed before this run" : null);
    for (const problem of await screenProblems(page, left.snapshot.camera)) {
      recorder.check(problem);
    }
    await savePicture(app, layout, "asLeft.png");
    const expected = await recorder.step(
      "edit the sticky and exit at once",
      () => editAndQuit(page, working, left.snapshot),
    );
    recorder.keep("asLeft", expected);
    return expected;
  });
}

/**
 * The second part: the app started again, and what came back compared with what was left.
 */
async function secondPart(
  executable: string,
  layout: ScratchLayout,
  recorder: StepRecorder,
  left: AppSnapshot,
  enforce: boolean,
): Promise<void> {
  await withApp(executable, layout, recorder, async (app) => {
    await recorder.step("the board shows again", () => boardShown(app.page));
    recorder.keep("versions", await runVersions(app.session));
    const back = await recorder.step("read what came back", () => takeSnapshot(app.page));
    recorder.keep("cameBack", back.snapshot);
    recorder.check(back.crashed ? "the app says its last run crashed" : null);
    for (const difference of compareSnapshots(left, back.snapshot)) recorder.check(difference);
    for (const problem of await screenProblems(app.page, left.camera)) recorder.check(problem);
    await savePicture(app, layout, "cameBack.png");
    await exportPictures(app, layout, recorder);
    await savePicture(app, layout, "exported.png");
    await switchPart(app, layout, recorder, enforce);
    await recorder.step("exit through the main menu", () => quit(app.page));
  });
}

/**
 * The board switches (#1443): the reading kept in the report, and its problems against
 * `app.switch.1k-blocks` recorded as the run's when `enforce` is set, else printed only.
 */
async function switchPart(
  app: RunningApp,
  layout: ScratchLayout,
  recorder: StepRecorder,
  enforce: boolean,
): Promise<SwitchReading> {
  const reading = await measureSwitches(app, layout, recorder);
  recorder.keep("switches", reading);
  await savePicture(app, layout, "switched.png");
  const range = `${reading.minMs} to ${reading.maxMs} ms`;
  const middle = `median ${reading.medianMs} ms`;
  printLine(`switches: p95 ${reading.p95Ms} ms, ${middle}, ${range}, ${reading.switches} read`);
  for (const problem of switchProblems(await readBudgetsFile(), reading)) {
    if (enforce) recorder.check(problem);
    else printLine(`  not enforced: ${problem}`);
  }
  return reading;
}

/**
 * The switch run alone (`--switch-only`): the vault and the first project made from an empty
 * profile, the switches, and Exit.
 */
async function switchOnlyPart(
  executable: string,
  layout: ScratchLayout,
  recorder: StepRecorder,
  enforce: boolean,
): Promise<void> {
  await withApp(executable, layout, recorder, async (app) => {
    await recorder.step("make a vault by its typed path", () => makeVault(app.page, layout));
    await recorder.step("make the first project", () => makeProject(app.page));
    await switchPart(app, layout, recorder, enforce);
    await recorder.step("exit through the main menu", () => quit(app.page));
  });
}

/**
 * One first paint or skeleton run (#1716): the vault and the first project made from an empty
 * profile, the run's fixture and opens, and Exit. The reading is kept in the report and held to
 * its budget when `enforce` is set, else printed only.
 */
async function paintPart(
  executable: string,
  layout: ScratchLayout,
  recorder: StepRecorder,
  run: PaintRun,
  enforce: boolean,
): Promise<PaintReading> {
  return await withApp(executable, layout, recorder, async (app) => {
    await recorder.step("make a vault by its typed path", () => makeVault(app.page, layout));
    await recorder.step("make the first project", () => makeProject(app.page));
    const reading = await measurePaint(run, app, layout, recorder);
    recorder.keep(PAINT_RUNS[run].budget, reading);
    await savePicture(app, layout, `${run}.png`);
    const range = `median ${reading.medianMs} ms, max ${reading.maxMs} ms`;
    printLine(
      `${PAINT_RUNS[run].budget}: p95 ${reading.p95Ms} ms, ${range}, ${reading.opens} read`,
    );
    for (const problem of paintProblems(await readBudgetsFile(), reading)) {
      if (enforce) recorder.check(problem);
      else printLine(`  not enforced: ${problem}`);
    }
    await recorder.step("exit through the main menu", () => quit(app.page));
    return reading;
  });
}

/**
 * The frame strip part (#3313): the vault and the first project made from an empty profile, a
 * board opened from Home with the bridge slowed, and what the page recorded. A layout change
 * after the first frame is a problem of the run when `enforce` is set, else printed only.
 */
async function stripPart(
  executable: string,
  layout: ScratchLayout,
  recorder: StepRecorder,
  enforce: boolean,
): Promise<void> {
  await withApp(executable, layout, recorder, async (app) => {
    await recorder.step("make a vault by its typed path", () => makeVault(app.page, layout));
    await recorder.step("make the first project", () => makeProject(app.page));
    const reading = await measureStrip(app, layout, recorder);
    recorder.keep("boardStrip", reading);
    await savePicture(app, layout, "boardStrip.png");
    for (const problem of reading.problems) {
      if (enforce) recorder.check(problem);
      else printLine(`  not enforced: ${problem}`);
    }
    await recorder.step("exit through the main menu", () => quit(app.page));
  });
}

/**
 * The chat stream part (#3178): the vault and the first project made from an empty profile, the
 * stand-in model server, a turn sent through the stream worker, and the keystroke and pan read
 * while the reply streams. The two readings are kept in the report and held to `canvas.keystroke`
 * and `canvas.pan-zoom.fps` when `enforce` is set, else printed only.
 */
async function chatStreamPart(
  executable: string,
  layout: ScratchLayout,
  recorder: StepRecorder,
  enforce: boolean,
): Promise<void> {
  const standIn = startStandIn();
  try {
    await withApp(executable, layout, recorder, async (app) => {
      await recorder.step("make a vault by its typed path", () => makeVault(app.page, layout));
      await recorder.step("make the first project", () => makeProject(app.page));
      const reading = await measureChatStream(app, layout, standIn, recorder);
      recorder.keep("chatStream", reportOf(reading));
      await savePicture(app, layout, "chatStream.png");
      printLine(`chat stream, with the stream: ${JSON.stringify(summarize(reading))}`);
      if (reading.control !== undefined) {
        printLine(`chat stream, control, no stream: ${JSON.stringify(summarize(reading.control))}`);
      }
      for (const problem of chatStreamProblems(await readBudgetsFile(), reading)) {
        if (enforce) recorder.check(problem);
        else printLine(`  not enforced: ${problem}`);
      }
      await recorder.step("exit through the main menu", () => quit(app.page));
    });
  } finally {
    await standIn.close();
  }
}

/**
 * Runs the everyday path on the built app in `layout`, or only the board switches with
 * `switchOnly`, or one paint run with `paint`, and answers its report.
 */
export async function runEveryday(
  executable: string,
  layout: ScratchLayout,
  options: Pick<SmokeOptions, "switchOnly" | "enforce"> & {
    readonly paint?: PaintRun | null;
    readonly chatStream?: boolean;
    readonly strip?: boolean;
  } = {
    switchOnly: false,
    enforce: false,
  },
): Promise<RunReport> {
  const recorder = new StepRecorder((line) => printLine(line));
  try {
    if (options.paint !== undefined && options.paint !== null) {
      await paintPart(executable, layout, recorder, options.paint, options.enforce);
    } else if (options.strip === true) {
      await stripPart(executable, layout, recorder, options.enforce);
    } else if (options.chatStream === true) {
      await chatStreamPart(executable, layout, recorder, options.enforce);
    } else if (options.switchOnly) {
      await switchOnlyPart(executable, layout, recorder, options.enforce);
    } else {
      const left = await firstPart(executable, layout, recorder);
      await secondPart(executable, layout, recorder, left, options.enforce);
    }
  } catch (error) {
    recorder.stopped(error);
  }
  return recorder.report(layout.root);
}

if (import.meta.main) {
  try {
    if (Deno.build.os !== "windows") {
      throw new NotSupportedError({ message: "the everyday run drives the Windows build" });
    }
    const options = parseOptions(Deno.args);
    if (!options.skipBuild) await build();
    const layout = await prepareScratch(options.scratch);
    printLine(`The everyday run, in ${layout.root}`);
    const report = await runEveryday(join(Deno.cwd(), EXECUTABLE), layout, options);
    await Deno.writeTextFile(
      join(layout.root, "everydayRun.json"),
      JSON.stringify(report, null, 2),
    );
    printLine(report.passed ? "Everything came back as left." : "The run found problems:");
    for (const problem of report.problems) printLine(`  ${problem}`);
    // What the machine could not do is said apart from what the app did.
    for (const step of report.skipped) printLine(`  skipped for the machine: ${step.name}`);
    if (!report.passed) Deno.exit(1);
  } catch (error) {
    printError(`smoke:windows: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
