/**
 * @module
 * The everyday run's picture exports (#1414, ADR-0179), run on the second start after everything
 * came back: the board it made, then the note and the sticky selected, then a board of 10,000
 * stickies imported into the scratch vault, each exported as a PNG through Windows' save dialog
 * into the scratch profile's export folder and held to the window (`picturePlan.ts`). Before the
 * board and the 10,000 stickies are exported a file is left under the name typed, so each export
 * must take the next number and leave that file as it was. Every problem is recorded, and the run
 * goes on to the next export.
 *
 * ```mermaid
 * flowchart LR
 *   Board[the board, its name taken] --> Selection[note and sticky selected]
 *   Selection --> Import[10,000 stickies imported] --> Grid[the 10,000, their name taken]
 *   Board & Selection & Grid --> Checks[one new file, read whole, sized, as the window shows]
 * ```
 */
import { join } from "@std/path";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import type { RunningApp } from "./appProcess.ts";
import type { BlockRecord } from "./boardSnapshot.ts";
import { BLOCK_PLANS, BOARD_NAME, type BoardView } from "./everydayPlan.ts";
import { takeSnapshot } from "./everydaySteps.ts";
import { powershellStarts } from "./saveDialog.ts";
import { type Picture, readPicture } from "./pictureFile.ts";
import {
  blockColorProblems,
  doneLineProblem,
  edgeProblems,
  EXPORT_PLANS,
  type ExportPlan,
  type FolderEntry,
  gapProblems,
  MIN_COMPARED,
  pictureArea,
  pictureMapping,
  SAMPLE_EVERY,
  sampled,
  sizeProblems,
  TAKEN_FILE_TEXT,
  takenProblem,
  TEN_THOUSAND_NAME,
  windowMapping,
  writtenProblems,
} from "./picturePlan.ts";
import {
  exportThroughDialog,
  fitBoard,
  importGrid,
  selectBlocks,
  uncovered,
  windowPicture,
} from "./pictureSteps.ts";
import type { StepRecorder } from "./runReport.ts";
import type { ScratchLayout } from "./scratchFolders.ts";

/**
 * One export to make and check: what it is of, the blocks it paints, the board's name, where the
 * board was on the page and how the window looked when it began.
 */
interface ExportCheck {
  readonly plan: ExportPlan;
  readonly blocks: readonly BlockRecord[];
  readonly boardName: string;
  readonly scope: "board" | "selection";
  readonly cancelFirst: boolean;
  readonly view: BoardView;
  /**
   * True for the 10,000 stickies: a sample of them is compared, and the gaps between them.
   */
  readonly grid: boolean;
  /**
   * What is done after the window is seen and before the export: selecting the blocks, so the
   * selection's outline is not in the screenshot the picture is held to.
   */
  readonly prepare?: () => Promise<void>;
}

/**
 * The files in `folder`, with their sizes.
 */
export async function folderEntries(folder: string): Promise<FolderEntry[]> {
  const entries: FolderEntry[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (!entry.isFile) continue;
    entries.push({ name: entry.name, size: (await Deno.stat(join(folder, entry.name))).size });
  }
  return entries;
}

/**
 * The problems of the export folder and the done line after `check`'s export.
 */
async function folderProblems(
  layout: ScratchLayout,
  check: ExportCheck,
  before: readonly FolderEntry[],
  doneLine: string,
): Promise<(string | null)[]> {
  const taken = check.plan.taken
    ? await Deno.readTextFile(join(layout.exports, check.plan.typed))
      .catch((error) => fallbackWhenExpected(error, null, Deno.errors.NotFound))
    : TAKEN_FILE_TEXT;
  return [
    ...writtenProblems(before, await folderEntries(layout.exports), check.plan),
    doneLineProblem(doneLine, check.plan, layout.exports),
    takenProblem(taken, check.plan),
  ];
}

/**
 * The window as it showed when an export began: its screenshot read as a picture, its pixels a
 * page pixel, the blocks compared with the export and whether it showed each uncovered.
 */
interface WindowSeen {
  readonly picture: Picture;
  readonly ratio: number;
  readonly asked: readonly BlockRecord[];
  readonly shows: readonly boolean[];
}

/**
 * Takes the window's screenshot before `check`'s export, keeps it beside the run's report as
 * `window-<key>.png`, and asks the window which of the blocks to compare it shows uncovered: every
 * block for the board and the selection, every `SAMPLE_EVERY`th of the 10,000 stickies.
 */
async function seeWindow(app: RunningApp, layout: ScratchLayout, check: ExportCheck) {
  const shot = await windowPicture(app.page);
  await Deno.writeFile(join(layout.root, `window-${check.plan.key}.png`), shot.bytes);
  const asked = check.grid ? sampled(check.blocks, SAMPLE_EVERY) : check.blocks;
  const shows = await uncovered(app.page, check.view, asked);
  return { picture: shot.picture, ratio: shot.ratio, asked, shows };
}

/**
 * Where the exported picture and the window disagree about `check`'s blocks: each block the
 * window showed uncovered, all of them for the board and the selection, and for the 10,000
 * stickies at least `MIN_COMPARED` of the sample, with the gaps between them in the picture.
 * Keeps how many were compared and the largest color difference in the report.
 */
function windowProblems(
  recorder: StepRecorder,
  check: ExportCheck,
  exported: Picture,
  window: WindowSeen,
): string[] {
  const area = pictureArea(check.blocks);
  if (area === null) return ["the exported blocks have no place"];
  const compared = window.asked.filter((_block, index) => window.shows[index] === true);
  const problems = check.grid ? [] : window.asked
    .filter((_block, index) => window.shows[index] !== true)
    .map((block) => `the window does not show the ${block.kind} ${block.id} uncovered`);
  const mapped = { picture: exported, mapping: pictureMapping(area, exported.width) };
  const onScreen = { picture: window.picture, mapping: windowMapping(check.view, window.ratio) };
  const result = blockColorProblems(compared, mapped, onScreen);
  problems.push(...result.problems);
  // A grid sticky at 3% is a few pixels on screen, too few to find its edges in.
  const edges = check.grid ? null : edgeProblems(compared, mapped, onScreen);
  recorder.keep(`${check.plan.what} compared`, {
    blocks: result.compared,
    largestColorDifference: result.largest,
    ...(edges === null ? {} : { farthestEdge: edges.farthest }),
  });
  problems.push(...(edges?.problems ?? []));
  if (check.grid && result.compared < MIN_COMPARED) {
    problems.push(`only ${result.compared} of the 10,000 stickies were compared with the window`);
  }
  if (check.grid) problems.push(...gapProblems(window.asked, mapped));
  return problems;
}

/**
 * Exports `check`'s picture through the save dialog, leaving a file under its name first when
 * the plan says so, and records every problem with the folder, the file and the window.
 */
async function exportAndCheck(
  app: RunningApp,
  layout: ScratchLayout,
  recorder: StepRecorder,
  check: ExportCheck,
): Promise<void> {
  // The window is seen first, as the person sees it before choosing Export board.
  const window = await seeWindow(app, layout, check);
  if (check.prepare !== undefined) await check.prepare();
  if (check.plan.taken) {
    await Deno.writeTextFile(join(layout.exports, check.plan.typed), TAKEN_FILE_TEXT, {
      createNew: true,
    });
  }
  const before = await folderEntries(layout.exports);
  const doneLine = await recorder.step(
    `export ${check.plan.what} as a PNG through the save dialog`,
    () => exportThroughDialog(app, layout, check),
  );
  recorder.keep(`${check.plan.what} done line`, doneLine);
  for (const problem of await folderProblems(layout, check, before, doneLine)) {
    recorder.check(problem);
  }
  const exported = await recorder.step(
    `read ${check.plan.written} whole`,
    async () => readPicture(await Deno.readFile(join(layout.exports, check.plan.written))),
  );
  recorder.keep(`${check.plan.what} size`, { width: exported.width, height: exported.height });
  const area = pictureArea(check.blocks);
  if (area !== null) {
    for (const problem of sizeProblems(exported, area, doneLine)) recorder.check(problem);
  }
  for (const problem of windowProblems(recorder, check, exported, window)) recorder.check(problem);
}

/**
 * The picture exports, on the app started again with the board as left: the board, the note and
 * the sticky selected, and a board of 10,000 stickies.
 */
export async function exportPictures(
  app: RunningApp,
  layout: ScratchLayout,
  recorder: StepRecorder,
): Promise<void> {
  const page = app.page;
  const left = (await takeSnapshot(page)).snapshot;
  const view = await recorder.step("zoom to fit the board", () => fitBoard(page, left.board));
  // The exports drive the native Save dialog through PowerShell; where it does not start in time
  // the three exports are skipped for the machine and the run goes on to the steps after them.
  if (!(await powershellStarts())) {
    recorder.skip(
      "export the board, the selection and 10,000 stickies as PNGs through the save dialog",
      "PowerShell did not start within 60 s (machine)",
    );
    return;
  }
  const base = { boardName: BOARD_NAME, view, grid: false };
  await exportAndCheck(app, layout, recorder, {
    ...base,
    plan: EXPORT_PLANS.board,
    blocks: left.blocks,
    scope: "board",
    cancelFirst: true,
  });
  // The note and the sticky, the first two blocks the run placed.
  const kinds = BLOCK_PLANS.slice(0, 2).map((plan) => plan.kind);
  const chosen = kinds.flatMap((kind) => left.blocks.filter((block) => block.kind === kind));
  await exportAndCheck(app, layout, recorder, {
    ...base,
    plan: EXPORT_PLANS.selection,
    blocks: chosen,
    scope: "selection",
    cancelFirst: false,
    prepare: () =>
      recorder.step("select the note and the sticky", () => selectBlocks(page, view, chosen)),
  });
  const grid = await recorder.step(
    "import a board of 10,000 stickies",
    () => importGrid(page, layout),
  );
  const gridView = await recorder.step(
    "zoom to fit the 10,000 stickies",
    () => fitBoard(page, grid.board),
  );
  await exportAndCheck(app, layout, recorder, {
    plan: EXPORT_PLANS.grid,
    blocks: grid.blocks,
    boardName: TEN_THOUSAND_NAME,
    scope: "board",
    cancelFirst: false,
    view: gridView,
    grid: true,
  });
}
