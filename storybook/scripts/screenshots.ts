/**
 * @module
 * Captures the stories of the built Storybook in light and dark at 1280 by 800 with
 * Playwright (the installed Microsoft Edge), after each story's play function has finished,
 * its fonts have loaded and two frames have been drawn, each page's clock starting at the same
 * moment in UTC (screenshotClock.ts). Each picture is written to
 * `storybook/screenshots/<story-id>.<theme>.png` (not committed); the stories tagged
 * `forced-colors` are captured again with Windows high contrast emulated, as
 * `<story-id>.<theme>.forced.png` (#230). When a baseline of the same name is committed in
 * `storybook/baselines/`, the picture is compared with it within a small tolerance
 * (imageComparison.ts) and every one that differs is listed; the script stops with code 1 when
 * a story failed, a picture differs or a baseline belongs to no story. A story whose page
 * crashes or hangs is reported as failed and the run goes on with a fresh page (#1111), which
 * is also opened every PAGE_STORIES stories.
 *
 * `deno task storybook:screenshots` builds Storybook and runs every story; arguments that do
 * not start with `--` limit the run to the stories whose id starts with one of them
 * (`canvas-`, `board-`). A full run deletes the pictures of stories the build no longer has
 * (#1323); a limited run leaves every other picture alone. `--update` writes each picture that
 * differs from its baseline as the new baseline, and in a limited run also gives a baseline to
 * each story that has none; in a full run it deletes the baselines of stories that are gone
 * (#1322). `--headed` shows the browser.
 *
 * A picture inside that tolerance with a tile over the limit, as one changed word gives, is named
 * with its worst tile and counted in one line at the end, and the tile fails nothing by itself
 * (tileReport.ts). `--update` gives it a new baseline, and `--fail-on-tiles` counts it as a
 * difference, which the list of known differences may still let pass (ADR-0701).
 */
import { printError, printLine } from "../../tools/printing.ts";
import { STORY_THEMES, type StoryTheme } from "../configuration/theme.ts";
import { compareImages, type ComparisonResult, DEFAULT_TOLERANCE } from "./imageComparison.ts";
import { differenceWords, tileLine, tileOverLimit } from "./tileReport.ts";
import { PLAY_RESULT, playFailure, playWatchScript } from "./playWatch.ts";
import { decodePng, PngError } from "./pngDecoder.ts";
import {
  SCREENSHOT_LOCALE,
  SCREENSHOT_TIME,
  SCREENSHOT_TIME_ZONE,
  shiftedClockScript,
} from "./screenshotClock.ts";
import { serveFolder } from "./staticServer.ts";
import {
  isStoryId,
  openStory,
  storyIds,
  storyPassed,
  storyUrl,
  taggedStoryIds,
} from "./storyPages.ts";
import { inChunk } from "./pictureChunks.ts";
import {
  type DifferenceVerdict,
  judgeDifference,
  knownNote,
  loadKnownDifferences,
} from "./knownDifferences.ts";
import { heldLine, type HeldStory, leaveOutHeld, unheldIds } from "./heldStories.ts";
import {
  clockExpired,
  type RunClock,
  runClock,
  UNREACHED_PHASE,
  unreachedLine,
} from "./timeLimit.ts";
import { requireFreshBuild } from "./buildStamp.ts";
import { isHostedRunner } from "../../tools/hostedRunner.ts";
import { appendToJobSummary } from "./storyRetry.ts";
import { affectedSince, describeAffected } from "./affectedRun.ts";
import { type Affected, affectedStoryIds } from "./affectedStories.ts";
import { launchBrowser, type PlaywrightBrowser, type PlaywrightPage } from "./storybookPackages.ts";
import {
  expectedPictureNames,
  folderFileNames,
  type FolderSort,
  parsePictureName,
  prunePictures,
  type RunOptions,
  runOptions,
  selectStories,
  sortPictures,
  writesBaseline,
} from "./screenshotFiles.ts";
import {
  ArgumentError,
  fallbackWhenExpected,
  NotFoundError,
  UnexpectedError,
} from "../../packages/validation/errors.ts";

/**
 * The size every story is captured at.
 */
export const SCREENSHOT_VIEWPORT = Object.freeze({ width: 1280, height: 800 });

/**
 * The switches that make Edge draw every picture with SwiftShader, its renderer on the
 * processor, instead of the machine's graphics card. Pictures drawn on a card differ from one
 * card and driver to another, and from a CI machine that has none, by more than the comparison
 * allows (edges of the board's WebGL drawing, up to 6% of a picture); SwiftShader draws the
 * same pixels whatever card a machine has, or none, so a baseline made on a developer's
 * Windows machine is meant to hold in CI (ADR-0020, amendment of 2026-11-01).
 */
export const SCREENSHOT_RENDERER: readonly string[] = Object.freeze([
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
]);

/**
 * Where the built Storybook, the pictures and the baselines are.
 */
const BUILD = new URL("../../dist/storybook/static/", import.meta.url);
const SOURCE_ROOT = new URL("../../", import.meta.url);
const HELD_STORIES = new URL("../heldStories.json", import.meta.url);
const SCREENSHOTS = new URL("../screenshots/", import.meta.url);
const BASELINES = new URL("../baselines/", import.meta.url);
const KNOWN_DIFFERENCES = new URL("../knownDifferences.json", import.meta.url);

/**
 * A picture's file name, or undefined for an id that is not a story id.
 */
export function screenshotName(
  id: string,
  theme: StoryTheme,
): string | undefined {
  return isStoryId(id) && (theme === "light" || theme === "dark")
    ? `${id}.${theme}.png`
    : undefined;
}

/**
 * What happened to one story in one theme.
 */
export interface ShotReport {
  readonly name: string;
  /**
   * The story's last phase, one of PASSED_PHASES when it rendered and its play function passed.
   */
  readonly phase: string;
  /**
   * The comparison with its baseline, "unreadable" when the baseline (or the picture) is not a
   * PNG the reader takes, which never matches, or undefined when there is no baseline.
   */
  readonly comparison: ComparisonResult | "unreadable" | undefined;
  /**
   * True when a run with `--update` wrote this picture as its baseline.
   */
  readonly written?: boolean;
  /**
   * True when the story is tagged UNSTEADY_TAG, so its picture is written but never compared.
   */
  readonly unsteady?: boolean;
  /**
   * How many times the story was opened when its first picture differed (SHOT_RETRIES).
   */
  readonly tries?: number;
  /**
   * What the ratchet on known differences says (knownDifferences.ts); left out when a picture has
   * no baseline or the run did not judge it.
   */
  readonly known?: DifferenceVerdict | undefined;
}

/**
 * Compares a picture with its baseline, if one is committed. A baseline that is not a PNG this
 * reader takes is reported as differing rather than stopping the run. A tile over the limit makes
 * the picture differ only with `tilesDecide`.
 */
async function compareWithBaseline(
  name: string,
  picture: Uint8Array,
  baselines: URL,
  tilesDecide: boolean,
): Promise<ComparisonResult | "unreadable" | undefined> {
  let baseline: Uint8Array;
  try {
    baseline = await Deno.readFile(new URL(name, baselines));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
  try {
    return compareImages(await decodePng(picture), await decodePng(baseline), {
      ...DEFAULT_TOLERANCE,
      tilesDecide,
    });
  } catch (error) {
    if (error instanceof PngError) return "unreadable";
    throw error;
  }
}

/**
 * The phase a story is reported in when its play threw, was not watched or did not reach its end:
 * Storybook ends such a story in the same `finished` phase as a played one (#3014), so its picture
 * is taken for the report and never kept as a baseline.
 */
export const PLAY_FAILED_PHASE = "play failed";

/**
 * Opens a story and answers its last phase; a story that never finishes, or a page that
 * fails to load, is reported as "timed out" so the other stories are still captured. A story
 * that rendered but whose play threw, was not watched or did not reach its end is reported as
 * PLAY_FAILED_PHASE, with why printed beside its address.
 */
async function storyPhase(page: PlaywrightPage, url: string): Promise<string> {
  try {
    const phase = await openStory(page, url);
    if (!storyPassed(phase)) return phase;
    const failure = playFailure(await page.evaluate<unknown>(PLAY_RESULT));
    if (failure === null) return phase;
    printError(`${url}: ${failure}`);
    return PLAY_FAILED_PHASE;
  } catch (error) {
    printError(
      `${url}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return "timed out";
  }
}

/**
 * The tag of the stories captured again with Windows high contrast emulated (#230).
 */
export const FORCED_COLORS_TAG = "forced-colors";

/**
 * The tag of the stories whose last picture depends on how fast the machine draws: a play that
 * drags against the board's edge, where the board scrolls for as long as the pointer stays,
 * ends somewhere else on a slower machine. Their pictures are written and never compared, and
 * they keep no baseline; the tag says so in the report instead of failing every run (#1322).
 * Making those plays end the same way every time is #1386.
 */
export const UNSTEADY_TAG = "unsteady-picture";

/**
 * How a run keeps each picture: whether it writes baselines (`--update`), whether it is limited
 * by filters, and the stories whose pictures are not compared.
 */
export interface KeepOptions {
  readonly update: boolean;
  readonly filtered: boolean;
  readonly unsteady: ReadonlySet<string>;
  /**
   * False while a picture that differs will be taken again (SHOT_RETRIES), so `--update` writes
   * only a look that differed on every try. Left out, the picture is the last try.
   */
  readonly lastTry?: boolean;
  /**
   * The list of known differences, given to a compare only: a picture it already lets pass is not
   * taken again. Left out (and always left out with `--update`, which writes the last try), every
   * picture that differs is taken again.
   */
  readonly known?: Readonly<Record<string, number>>;
  /**
   * True on a hosted runner (ADR-0663): a picture that differs is counted and not taken again, since
   * the difference is the machine's, and a story that did not pass is taken once more on a fresh page.
   */
  readonly hosted?: boolean;
  /**
   * True when a tile over the limit makes a picture differ (#3054): always with `--update`, so a
   * changed word gets its new baseline, and with `--fail-on-tiles`. Otherwise such a picture
   * matches and the report names it.
   */
  readonly tilesDecide?: boolean;
}

/**
 * How many times a story whose picture differs from its baseline is opened again on a fresh
 * page before it fails. A play that ends a few pixels elsewhere now and then (a camera still
 * gliding, a frame dropped under SwiftShader) matches on a later try; a changed look differs
 * every time (#1322).
 */
export const SHOT_RETRIES = 2;

/**
 * Whether a picture is taken again: its story passed and it differs from a baseline it could
 * read, and it was neither written nor left uncompared. A compare also leaves alone a picture that
 * differs by no more than the list of known differences allows (`known`): it passes as it is, so
 * another try could only change a verdict that is already a pass.
 */
export function retriesPicture(
  report: ShotReport,
  known?: Readonly<Record<string, number>>,
): boolean {
  const comparison = report.comparison;
  if (!storyPassed(report.phase) || report.written === true) return false;
  if (typeof comparison !== "object" || comparison.matches) return false;
  return known === undefined || judgeDifference(report.name, comparison, known) !== "listed";
}

/**
 * Whether a story is opened again on a hosted runner (ADR-0663): once, on a fresh page, when it did
 * not pass (its play threw, it crashed or it hung). A picture that differs is never taken again
 * there, because the difference is the machine's and a later try costs about 8 seconds for nothing.
 */
export function retriesStory(report: ShotReport, tryNumber: number): boolean {
  return tryNumber === 1 && report.phase !== UNREACHED_PHASE && !storyPassed(report.phase);
}

/**
 * The options a run keeps its pictures with. A compare is given the list of known differences, so
 * a picture it already lets pass is not taken again (ADR-0634). `--update` is never given it: every
 * difference is taken again, because the last try is what becomes the baseline, and a first try
 * must never be written in its place. A tile over the limit counts as a difference with `--update`,
 * and in a compare only when `failOnTiles` asks for it.
 */
export function keepOptionsFor(
  update: boolean,
  filtered: boolean,
  unsteady: ReadonlySet<string>,
  known: Readonly<Record<string, number>>,
  hosted = false,
  failOnTiles = false,
): KeepOptions {
  if (update) return { update: true, filtered, unsteady, tilesDecide: true };
  const compare = { update: false, filtered, unsteady, known, tilesDecide: failOnTiles };
  return hosted ? { ...compare, hosted } : compare;
}

/**
 * Captures each story with captureEach, then takes again, each time on a fresh page, every
 * story whose picture retriesPicture, up to SHOT_RETRIES times; each story's last try is its
 * report, in the order of `ids`, with how many tries it took.
 */
export async function captureWithRetries(
  context: ShotContext,
  ids: readonly string[],
  nameOf: (id: string) => string | undefined,
  urlOf: (id: string) => string,
  keep: (name: string, picture: Uint8Array, phase: string, lastTry: boolean) => Promise<ShotReport>,
  lost?: (name: string) => Promise<void>,
  clock?: RunClock,
  known?: Readonly<Record<string, number>>,
  hosted = false,
): Promise<ShotReport[]> {
  const latest = new Map<string, ShotReport>();
  let pending: readonly string[] = ids;
  for (let tryNumber = 1; tryNumber <= SHOT_RETRIES + 1 && pending.length > 0; tryNumber++) {
    const lastTry = tryNumber === SHOT_RETRIES + 1;
    const reports = await captureEach(
      context,
      pending,
      nameOf,
      urlOf,
      (name, picture, phase) => keep(name, picture, phase, lastTry),
      lost,
      clock,
    );
    // A later try replaces the earlier one; the ones that still differ go round again.
    for (const report of reports) {
      // A retry the time limit cut short keeps the report of the try before it, with its diff.
      if (tryNumber > 1 && report.phase === UNREACHED_PHASE) continue;
      latest.set(report.name, tryNumber === 1 ? report : { ...report, tries: tryNumber });
    }
    pending = pending.filter((id) => {
      const report = latest.get(nameOf(id) ?? "");
      if (report === undefined) return false;
      return hosted ? retriesStory(report, tryNumber) : retriesPicture(report, known);
    });
  }
  return ids.flatMap((id) => latest.get(nameOf(id) ?? "") ?? []);
}

/**
 * A picture's file name with forced colors emulated: `<story-id>.<theme>.forced.png`, or
 * undefined for an id that is not a story id.
 */
export function forcedScreenshotName(
  id: string,
  theme: StoryTheme,
): string | undefined {
  return screenshotName(id, theme)?.replace(/\.png$/, ".forced.png");
}

/**
 * How many stories one page is used for before a fresh one replaces it. One tab that opens
 * hundreds of stories in turn keeps growing, and in a full run it crashed near the end of the
 * light pass (#1111); a new page every so often keeps each tab small.
 */
export const PAGE_STORIES = 100;

/**
 * The part of a Playwright context that captures use: it opens pages.
 */
export interface ShotContext {
  newPage(): Promise<PlaywrightPage>;
}

/**
 * What one story gave: its last phase and its picture, or no picture when the page died before
 * it could be taken.
 */
export interface Shot {
  readonly phase: string;
  readonly picture: Uint8Array | undefined;
}

/**
 * The phase a story is reported in when its page died under the screenshot.
 */
export const CRASHED_PHASE = "crashed";

/**
 * Opens a story and takes its picture. A page that crashed or hung gives no picture, and the
 * story is reported as failed, so the run goes on with the next story (#1111).
 */
export async function captureStory(
  page: PlaywrightPage,
  url: string,
): Promise<Shot> {
  const phase = await storyPhase(page, url);
  try {
    const picture = await page.screenshot({
      animations: "disabled",
      caret: "hide",
    });
    return { phase, picture };
  } catch (error) {
    printError(
      `${url}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return {
      phase: storyPassed(phase) ? CRASHED_PHASE : phase,
      picture: undefined,
    };
  }
}

/**
 * Closes a page that may already be dead; a failure to close it is not the run's failure.
 */
async function closeQuietly(page: PlaywrightPage): Promise<void> {
  try {
    await page.close();
  } catch (error) {
    // A crashed page cannot be closed cleanly, and a fresh one replaces it; why is logged.
    printError(UnexpectedError.from(error).message);
  }
}

/**
 * Captures each story in turn on the context's pages, `keep` writing and comparing the pictures
 * it is given, and `lost` told of each story whose page died before its picture, so a picture
 * from an earlier run is not left beside this run's (#1323). A story that did not pass, or a
 * page that has served PAGE_STORIES stories, is followed by a fresh page, so one bad story
 * cannot hide the pictures after it (#1111).
 */
export async function captureEach(
  context: ShotContext,
  ids: readonly string[],
  nameOf: (id: string) => string | undefined,
  urlOf: (id: string) => string,
  keep: (
    name: string,
    picture: Uint8Array,
    phase: string,
  ) => Promise<ShotReport>,
  lost: (name: string) => Promise<void> = () => Promise.resolve(),
  clock?: RunClock,
): Promise<ShotReport[]> {
  const reports: ShotReport[] = [];
  let page = await context.newPage();
  let served = 0;
  for (const id of ids) {
    const name = nameOf(id);
    if (name === undefined) continue;
    // Past the time limit a story is not opened; it is listed, and the run fails for it.
    if (clockExpired(clock)) {
      reports.push({ name, phase: UNREACHED_PHASE, comparison: undefined });
      continue;
    }
    const shot = await captureStory(page, urlOf(id));
    served++;
    if (shot.picture === undefined) await lost(name);
    reports.push(
      shot.picture === undefined
        ? { name, phase: shot.phase, comparison: undefined }
        : await keep(name, shot.picture, shot.phase),
    );
    if (!storyPassed(shot.phase) || served >= PAGE_STORIES) {
      await closeQuietly(page);
      page = await context.newPage();
      served = 0;
    }
  }
  await closeQuietly(page);
  return reports;
}

/**
 * Writes a picture, compares it with its baseline if one is committed, and with `--update`
 * writes it as the baseline when writesBaseline says so (#1322). The picture of a story tagged
 * UNSTEADY_TAG is written and nothing more.
 */
export async function keepPicture(
  name: string,
  picture: Uint8Array,
  phase: string,
  options: KeepOptions,
  folders: { readonly screenshots: URL; readonly baselines: URL } = {
    screenshots: SCREENSHOTS,
    baselines: BASELINES,
  },
): Promise<ShotReport> {
  await Deno.writeFile(new URL(name, folders.screenshots), picture);
  // An unsteady story's picture is kept for people to look at, never judged.
  const id = parsePictureName(name)?.id;
  if (id !== undefined && options.unsteady.has(id)) {
    return { name, phase, comparison: undefined, unsteady: true };
  }
  const comparison = await compareWithBaseline(
    name,
    picture,
    folders.baselines,
    options.tilesDecide === true,
  );
  // The baseline is written only when asked for and when the picture says something new.
  const state = comparison === undefined
    ? "missing"
    : comparison !== "unreadable" && comparison.matches
    ? "matches"
    : "differs";
  const retried = options.lastTry === false && typeof comparison === "object";
  if (
    !options.update || retried ||
    !writesBaseline(storyPassed(phase), state, options.filtered)
  ) {
    return { name, phase, comparison };
  }
  await Deno.mkdir(folders.baselines, { recursive: true });
  await Deno.writeFile(new URL(name, folders.baselines), picture);
  return { name, phase, comparison, written: true };
}

/**
 * Captures every story in one theme, with forced colors emulated when `forced`.
 */
async function captureTheme(
  browser: PlaywrightBrowser,
  base: string,
  ids: readonly string[],
  theme: StoryTheme,
  options: KeepOptions,
  forced = false,
  clock?: RunClock,
): Promise<ShotReport[]> {
  // One context a theme, so every picture in it is taken in the same browser state, and on the
  // same clock, time zone and language whatever the day and the machine (#1413).
  const context = await browser.newContext({
    viewport: SCREENSHOT_VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: theme,
    forcedColors: forced ? "active" : "none",
    timezoneId: SCREENSHOT_TIME_ZONE,
    locale: SCREENSHOT_LOCALE,
  });
  try {
    await context.addInitScript(shiftedClockScript(SCREENSHOT_TIME));
    await context.addInitScript(playWatchScript());
    return await captureWithRetries(
      context,
      ids,
      (id) => forced ? forcedScreenshotName(id, theme) : screenshotName(id, theme),
      (id) => storyUrl(base, id, theme),
      (name, picture, phase, lastTry) => keepPicture(name, picture, phase, { ...options, lastTry }),
      (name) =>
        Deno.remove(new URL(name, SCREENSHOTS)).catch((error) =>
          fallbackWhenExpected(error, undefined, Deno.errors.NotFound)
        ),
      clock,
      options.known,
      options.hosted === true,
    );
  } finally {
    await context.close();
  }
}

/**
 * One line of the report for a picture.
 */
export function reportLine(report: ShotReport): string {
  // A run past its time limit says so and nothing else about the picture.
  if (report.phase === UNREACHED_PHASE) {
    return `${report.name}: NOT REACHED, the time limit ended the run before this story`;
  }
  const comparison = report.comparison;
  // What the picture did against its baseline, in the words the report uses for each case.
  const against = report.unsteady === true
    ? `not compared, tagged ${UNSTEADY_TAG}`
    : comparison === undefined
    ? "no baseline"
    : comparison === "unreadable"
    ? "DIFFERS from its baseline: the baseline is not a PNG this reader takes"
    : tileOverLimit(comparison)
    ? `inside the share with a TILE OVER THE LIMIT: ${differenceWords(comparison)}`
    : comparison.matches
    ? "matches its baseline"
    : comparison.sameSize
    ? `DIFFERS from its baseline: ${differenceWords(comparison)}`
    : "DIFFERS from its baseline: a different size";
  const listed = knownNote(report.known);
  const phase = storyPassed(report.phase) ? "" : `, story ${report.phase.toUpperCase()}`;
  const written = report.written === true ? ", written as its baseline" : "";
  const tries = report.tries === undefined ? "" : `, on try ${report.tries}`;
  return `${report.name}: ${against}${listed}${phase}${written}${tries}`;
}

/**
 * Whether a picture fails the run: its story did not pass, or it differs from its baseline and
 * was not written as the new one.
 */
export function pictureFailed(report: ShotReport): boolean {
  if (!storyPassed(report.phase)) return true;
  const comparison = report.comparison;
  if (report.known === "stale") return true;
  const differs = comparison === "unreadable" || comparison?.matches === false;
  return differs && report.written !== true && report.known !== "listed";
}

/**
 * What a run did: a report for each picture, and after a full run the pictures it deleted
 * from `storybook/screenshots/` and the baselines that belong to no story (deleted with
 * `--update`, otherwise failing the run). A limited run touches neither folder's other files.
 */
export interface RunResult {
  readonly reports: readonly ShotReport[];
  readonly screenshots: FolderSort | undefined;
  readonly baselines: FolderSort | undefined;
  readonly update: boolean;
}

/**
 * The lines that end a run's report: the files a full run found in each folder, and a count
 * of what the pictures showed, followed by a count of the ones with a tile over the limit, if any.
 */
export function summaryLines(result: RunResult): string[] {
  const lines: string[] = [];
  for (const name of result.screenshots?.stale ?? []) {
    lines.push(`${name}: deleted, its story is no longer in the build`);
  }
  for (const name of result.baselines?.stale ?? []) {
    lines.push(
      result.update
        ? `baselines/${name}: deleted, its story is no longer in the build`
        : `baselines/${name}: STALE, its story is no longer in the build (delete it, or run with --update)`,
    );
  }
  const foreign = [
    ...result.screenshots?.foreign ?? [],
    ...result.baselines?.foreign ?? [],
  ];
  for (const name of foreign) {
    lines.push(`${name}: left alone, not named as a picture`);
  }
  lines.push(countLine(result.reports));
  const tiles = tileLine(result.reports);
  if (tiles !== undefined) lines.push(tiles);
  return lines;
}

/**
 * The count of a run's report: how many pictures matched, were written as their baseline,
 * were not compared, had no baseline, and failed or differ.
 */
export function countLine(reports: readonly ShotReport[]): string {
  let match = 0;
  let written = 0;
  let notCompared = 0;
  let missing = 0;
  let failed = 0;
  let unreached = 0;
  let listed = 0;
  for (const report of reports) {
    if (report.phase === UNREACHED_PHASE) unreached++;
    else if (pictureFailed(report)) failed++;
    else if (report.known === "listed") listed++;
    else if (report.written === true) written++;
    else if (report.unsteady === true) notCompared++;
    else if (report.comparison === undefined) missing++;
    else match++;
  }
  return `${reports.length} pictures in storybook/screenshots/: ${match} match, ${written} ` +
    `written as their baseline, ${notCompared} not compared, ${missing} have no baseline, ` +
    `${failed} failed or differ${unreached === 0 ? "" : `, ${unreached} not reached`}` +
    (listed === 0 ? "" : `, ${listed} known differences listed`);
}

/**
 * Whether a run fails: a picture failed, or a full run without `--update` found a baseline of
 * a story that is no longer in the build.
 */
export function runFailed(result: RunResult, hosted = false): boolean {
  const staleBaselines = result.update ? 0 : result.baselines?.stale.length ?? 0;
  const fails = hosted
    ? (report: ShotReport) => pictureFailed(report) && !onlyDiffers(report)
    : pictureFailed;
  return result.reports.some(fails) || staleBaselines > 0;
}

/**
 * Whether a picture fails only by differing from a baseline it could read: its story passed and
 * the picture is the right size. A hosted run reports such a picture and does not fail for it
 * (ADR-0663); a story that did not pass, a baseline that cannot be read and a picture of a
 * different size still fail.
 */
export function onlyDiffers(report: ShotReport): boolean {
  const comparison = report.comparison;
  return storyPassed(report.phase) && typeof comparison === "object" && !comparison.matches &&
    comparison.sameSize && report.written !== true;
}

/**
 * The lines that report, on a hosted runner, the pictures that differ from their baselines: a
 * warning and the counts for the job summary. Nothing when none differ.
 */
export function hostedDifferenceLines(reports: readonly ShotReport[]): string[] {
  const differing = reports.filter((report) => pictureFailed(report) && onlyDiffers(report));
  if (differing.length === 0) return [];
  const share = (differing.length / reports.length * 100).toFixed(1);
  const lines = [
    `${differing.length} of ${reports.length} pictures differ from their baselines (${share}%) on ` +
    "this hosted runner; the baselines are the reference machine's and it gates them (ADR-0663)",
  ];
  const largest = [...differing].sort((left, right) =>
    differentPixels(right) - differentPixels(left)
  )
    .slice(0, 10);
  for (const report of largest) lines.push(`largest: ${reportLine(report)}`);
  return lines;
}

/**
 * How many pixels a differing picture has wrong, for ordering them.
 */
function differentPixels(report: ShotReport): number {
  const comparison = report.comparison;
  return typeof comparison === "object" ? comparison.differentPixels : 0;
}

/**
 * The stories one run opens: each in both themes, and the ones tagged for it again with forced colors.
 */
export interface CapturePlan {
  readonly ids: readonly string[];
  readonly forced: readonly string[];
}

/**
 * Captures the plan's stories in both themes, then the forced-colors ones in both. The same clock
 * ends all four passes, so a run past its time limit opens nothing more, and every story left is
 * reported as not reached, in each pass.
 */
export async function capturePasses(
  browser: PlaywrightBrowser,
  baseUrl: string,
  plan: CapturePlan,
  keep: KeepOptions,
  clock?: RunClock,
): Promise<ShotReport[]> {
  const reports: ShotReport[] = [];
  for (const theme of STORY_THEMES) {
    reports.push(...await captureTheme(browser, baseUrl, plan.ids, theme, keep, false, clock));
  }
  // The stories tagged for it again, in Windows high contrast (#230).
  for (const theme of STORY_THEMES) {
    reports.push(...await captureTheme(browser, baseUrl, plan.forced, theme, keep, true, clock));
  }
  return reports;
}

/**
 * The stories tagged for forced colors: all of them, and the ones this run captures again. A
 * story's forced-colors pictures share its id, so they fall in the same chunk as its others.
 */
function forcedStories(
  index: unknown,
  options: RunOptions,
  held: readonly HeldStory[],
  narrowed: ReadonlySet<string>,
): { allForced: string[]; forced: string[] } {
  const allForced = taggedStoryIds(index, FORCED_COLORS_TAG);
  // `--affected` has already narrowed the stories; the forced pictures follow the same ones.
  const inScope = options.affected === null
    ? selectStories(allForced, options.filters)
    : allForced.filter((id) => narrowed.has(id));
  const named = unheldIds(inScope, held, options.includeHeld);
  return { allForced, forced: options.chunk === null ? named : inChunk(named, options.chunk) };
}

/**
 * The result of a run with no story to open: a filter that matches no story is refused by name,
 * and a change that can alter none of the stories the filters name passes with nothing to compare.
 */
export function nothingToCompare(options: RunOptions, filtered: number): RunResult {
  if (options.affected === null || filtered === 0) {
    throw new NotFoundError({ message: "no story id starts with the filters given" });
  }
  printLine("no story can be altered by this change; nothing to compare");
  return { reports: [], screenshots: undefined, baselines: undefined, update: options.update };
}

/**
 * The stories among `named` that an answer lets run, and the words that say why. The answer is
 * all of them when the change cannot be traced, and also when it names a story file or a picture
 * the build does not have: that is never taken for "nothing to compare".
 */
export function narrowedByAnswer(
  index: unknown,
  named: readonly string[],
  answer: Affected,
): { readonly ids: string[]; readonly lines: string[] } {
  if (answer.mode === "full") {
    return { ids: [...named], lines: describeAffected(answer) };
  }
  const wanted = affectedStoryIds(index, answer);
  if ("reason" in wanted) {
    const full: Affected = { mode: "full", reason: wanted.reason };
    return { ids: [...named], lines: describeAffected(full) };
  }
  return {
    ids: named.filter((id) => wanted.ids.has(id)),
    lines: describeAffected(answer),
  };
}

/**
 * With `--affected`, the stories among `named` that the branch's change can alter; every one of
 * them when the change cannot be traced (the reason is printed).
 */
async function narrowedToAffected(
  index: unknown,
  named: readonly string[],
  options: RunOptions,
): Promise<string[]> {
  if (options.affected === null) return [...named];
  const narrowed = narrowedByAnswer(
    index,
    named,
    await affectedSince(SOURCE_ROOT, options.affected.base),
  );
  for (const line of narrowed.lines) printLine(line);
  return narrowed.ids;
}

/**
 * Captures and compares the stories the options select in both themes. A full run then deletes
 * the pictures of stories that are gone and sorts the baselines the same way.
 */
export async function captureStories(options: RunOptions): Promise<RunResult> {
  const index: unknown = JSON.parse(
    await Deno.readTextFile(new URL("index.json", BUILD)),
  );
  const all = storyIds(index);
  // A build with no stories would pass with no pictures; that is a broken build, not a pass.
  if (all.length === 0) {
    throw new NotFoundError({
      message: "the Storybook build lists no stories",
    });
  }
  if (options.checkBuild) await requireFreshBuild(SOURCE_ROOT, BUILD);
  const selectedByFilters = selectStories(all, options.filters);
  const named = await narrowedToAffected(index, selectedByFilters, options);
  if (named.length === 0) return nothingToCompare(options, selectedByFilters.length);
  const { held, selected, skipped } = leaveOutHeld(
    all,
    named,
    options.includeHeld,
    await Deno.readTextFile(HELD_STORIES),
  );
  const ids = options.chunk === null ? selected : inChunk(selected, options.chunk);
  if (ids.length === 0) {
    // A chunk of a small selection may hold no story; that compares nothing and passes.
    printLine("no story falls in the chunk asked for; nothing to compare");
    return { reports: [], screenshots: undefined, baselines: undefined, update: options.update };
  }
  // Held stories left out do not make a full run a limited one.
  const filtered = ids.length + (options.chunk === null ? skipped : 0) < all.length;
  const { allForced, forced } = forcedStories(index, options, held, new Set(named));
  const unsteady = new Set(taggedStoryIds(index, UNSTEADY_TAG));
  const heldNote = heldLine(skipped, held);
  if (heldNote !== undefined) printLine(heldNote);
  await Deno.mkdir(SCREENSHOTS, { recursive: true });
  // The list is read before the browser opens, so a missing or malformed one costs no run.
  const known = (await loadKnownDifferences(KNOWN_DIFFERENCES)).pictures;
  const server = serveFolder(BUILD);
  const browser = await launchBrowser(!options.headed, SCREENSHOT_RENDERER);
  const clock = runClock(options.timeLimit);
  const hosted = isHostedRunner();
  const { update, failOnTiles } = options;
  const keep = keepOptionsFor(update, filtered, unsteady, known, hosted, failOnTiles);
  let reports: ShotReport[];
  try {
    reports = await capturePasses(browser, server.url, { ids, forced }, keep, clock);
  } finally {
    await browser.close();
    await server.close();
  }
  // The list of known differences is the reference machine's; a hosted run does not judge by it.
  if (!hosted) reports = judgedByList(reports, known);
  // A limited run leaves every other story's pictures and baselines as they are.
  if (filtered) {
    return { reports, screenshots: undefined, baselines: undefined, update: options.update };
  }
  return { reports, ...await pruneFolders(all, allForced, unsteady, options.update) };
}

/**
 * The ratchet: gives each report what the list of known differences says of its picture, so a
 * difference the list holds is known and any other fails the run. An unsteady picture is not
 * judged, and one written as a baseline no longer differs.
 */
export function judgedByList(
  reports: readonly ShotReport[],
  known: Readonly<Record<string, number>>,
): ShotReport[] {
  return reports.map((report) => ({
    ...report,
    known: report.unsteady === true || report.written === true
      ? undefined
      : judgeDifference(report.name, report.comparison, known),
  }));
}

/**
 * After a full run: deletes the pictures of stories the build no longer has, and sorts the
 * baselines against the stories that keep one, deleting the stale ones with `--update` (#1323).
 */
async function pruneFolders(
  all: readonly string[],
  allForced: readonly string[],
  unsteady: ReadonlySet<string>,
  update: boolean,
): Promise<Omit<RunResult, "reports">> {
  // An unsteady story keeps its pictures but no baseline.
  const steady = (id: string) => !unsteady.has(id);
  const kept = expectedPictureNames(all.filter(steady), allForced.filter(steady));
  return {
    screenshots: await prunePictures(SCREENSHOTS, expectedPictureNames(all, allForced)),
    baselines: update
      ? await prunePictures(BASELINES, kept)
      : sortPictures(await folderFileNames(BASELINES), kept),
    update,
  };
}

/**
 * Reports the hosted runner's differing pictures as a warning and in the job summary, with how many
 * pictures were opened again and how many of them passed the second time.
 */
export function reportHostedDifferences(reports: readonly ShotReport[]): void {
  const lines = hostedDifferenceLines(reports);
  const unsteady = reports.filter((report) =>
    report.tries !== undefined && storyPassed(report.phase)
  ).map((report) => `unsteady on a hosted runner, passed on try ${report.tries}: ${report.name}`);
  for (const line of lines.slice(0, 1)) printLine(`::warning::${line}`);
  for (const line of unsteady) printLine(`::warning::${line}`);
  appendToJobSummary(lines, "Pictures that differ from their baselines on a hosted runner");
  appendToJobSummary(unsteady, "Stories that were unsteady on a hosted runner");
}

if (import.meta.main) {
  const options = runOptions(Deno.args);
  if (typeof options === "string") {
    throw new ArgumentError({
      message:
        `${options}; use story id prefixes, --update, --headed, --chunk=i/n, --time-limit=seconds, --held, --affected, --fail-on-tiles or --check-build`,
    });
  }
  const result = await captureStories(options);
  for (const report of result.reports) printLine(reportLine(report));
  for (const line of summaryLines(result)) printLine(line);
  const unreached = unreachedLine(result.reports.map((report) => report.phase));
  if (unreached !== undefined) printLine(unreached);
  const hosted = isHostedRunner();
  if (hosted) reportHostedDifferences(result.reports);
  Deno.exit(runFailed(result, hosted) ? 1 : 0);
}
