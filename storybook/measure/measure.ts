/**
 * @module
 * The measurement harness (fiveStars 05): opens each story a surface's target table names in
 * the built Storybook, in both themes and at each board zoom the table lists, reads every row's
 * part from the page and writes a report of every row with Pass or Fail and the value measured,
 * to `dist/measure/<surface>.txt` and `.json`, with a picture of each story as it was read in each
 * theme at each zoom in `dist/measure/<surface>/` (E4, #1804). One browser runs at a time and one page per
 * theme is reused, so one surface takes seconds. `deno task measure <surface>...` runs it after
 * `deno task storybook:build`; `all` runs every table. It stops with code 1 when any row fails,
 * which it is expected to do until the five star work lands.
 */
import {
  list,
  literal,
  number,
  object,
  read,
  text,
  union,
} from "../../packages/validation/module.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";
import { STORY_THEMES, type StoryTheme } from "../configuration/theme.ts";
import { STORY_VIEWPORT } from "../configuration/viewport.ts";
import { serveFolder } from "../scripts/staticServer.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "../scripts/storyPages.ts";
import {
  fallbackWhenTimedOut,
  launchBrowser,
  type PlaywrightPage,
} from "../scripts/storybookPackages.ts";
import { printLine } from "../../tools/printing.ts";
import { type Reading, type Verdict, verdictLine, verdictOf } from "./comparison.ts";
import { readingScript } from "./pageReading.ts";
import { rowsFor } from "./rows.ts";
import {
  MAX_TARGET_BYTES,
  readTargets,
  SURFACE_NAME,
  type TargetFile,
  type TargetRow,
} from "./targets.ts";
import { ArgumentError } from "../../packages/validation/errors.ts";

/**
 * Where the built Storybook is.
 */
export const BUILD = new URL("../../dist/storybook/static/", import.meta.url);

/**
 * Where the target tables are.
 */
export const TARGETS = new URL("./targets/", import.meta.url);

/**
 * Where the reports go: the build's scratch folder, never the repository's tracked files.
 */
export const REPORTS = new URL("../../dist/measure/", import.meta.url);

/**
 * What the page answers, read through a schema before it is trusted.
 */
const READINGS = list(
  union([
    object({ found: literal(false) }),
    object({
      found: literal(true),
      value: union([number({ min: -1e9, max: 1e9 }), text({ max: 2000 })]),
    }),
  ]),
  { max: 1000 },
);

/**
 * One story read in one theme at one zoom.
 */
export interface StoryReport {
  readonly story: string;
  readonly theme: StoryTheme;
  readonly zoom: number | null;
  readonly failure: string | null;
  readonly verdicts: readonly Verdict[];
  /**
   * The picture of the story as it was read, under `dist/measure/`, or null when it was not read.
   */
  readonly picture: string | null;
}

/**
 * A surface's whole report.
 */
export interface SurfaceReport {
  readonly surface: string;
  readonly stories: readonly StoryReport[];
}

/**
 * Reads a surface's target table from `targets/`, refusing a name that is not a surface and a
 * file larger than the schema takes before reading it.
 */
export async function loadTargets(surface: string, folder: URL = TARGETS): Promise<TargetFile> {
  if (!SURFACE_NAME.test(surface)) {
    throw new ArgumentError({ message: `"${surface.slice(0, 40)}" is not a surface name` });
  }
  const file = new URL(`${surface}.json`, folder);
  const size = (await Deno.stat(file)).size;
  if (size > MAX_TARGET_BYTES) {
    throw new ArgumentError({
      message: `${surface}.json is ${size} bytes, over ${MAX_TARGET_BYTES}`,
    });
  }
  return readTargets(await Deno.readTextFile(file), surface);
}

/**
 * Every row failed for one reason, such as a story missing from the build.
 */
function allFailed(rows: readonly TargetRow[], why: string): Verdict[] {
  return rows.map((row) => ({ ...verdictOf(row, { found: false }), measured: why }));
}

/**
 * The board zoom a story is opened at for a table's zoom in percent: the stories take a factor,
 * so 25% opens at 0.25.
 */
export function zoomArgument(percent: number): number {
  return percent / 100;
}

/**
 * Where the picture of a story read in a theme at a zoom goes, inside REPORTS: one folder per
 * surface, the story id, the theme and the zoom in the name.
 */
export function picturePath(
  surface: string,
  story: string,
  theme: StoryTheme,
  zoom: number | null,
): string {
  const at = zoom === null ? "" : `-${zoom}`;
  return `${surface}/${story}-${theme}${at}.png`;
}

/**
 * Opens one story, reads its rows, and takes its picture as it was read.
 */
async function measureStory(
  page: PlaywrightPage,
  url: string,
  rows: readonly TargetRow[],
): Promise<{ failure: string | null; verdicts: Verdict[]; picture: Uint8Array | null }> {
  const phase = await openStory(page, url).catch((error: unknown) =>
    fallbackWhenTimedOut(error, "timed out")
  );
  if (!storyPassed(phase)) {
    return {
      failure: `story ${phase}`,
      verdicts: allFailed(rows, `story ${phase}`),
      picture: null,
    };
  }
  const answer: unknown = await page.evaluate<unknown>(readingScript(rows));
  const readings: readonly Reading[] = read(READINGS, answer, "readings");
  const picture = await page.screenshot({ animations: "disabled", caret: "hide" });
  return {
    failure: null,
    verdicts: rows.map((row, index) => verdictOf(row, readings[index] ?? { found: false })),
    picture,
  };
}

/**
 * Saves `picture` at `path` inside REPORTS and answers the path, or null with no picture.
 */
async function savePicture(path: string, picture: Uint8Array | null): Promise<string | null> {
  if (picture === null) return null;
  const file = new URL(path, REPORTS);
  await Deno.mkdir(new URL(".", file), { recursive: true });
  await Deno.writeFile(file, picture);
  return path;
}

/**
 * The places one table opens in a theme: each story at each of its zooms, or once.
 */
function visitsOf(
  file: TargetFile,
): { id: string; zoom: number | null; args: Record<string, string | number> }[] {
  return file.stories.flatMap((story) => {
    const zooms = story.zooms ?? [null];
    return zooms.map((zoom) => ({
      id: story.id,
      zoom,
      args: { ...(story.args ?? {}), ...(zoom === null ? {} : { zoom: zoomArgument(zoom) }) },
    }));
  });
}

/**
 * Reads every story of one table in one theme on `page`: a story missing from the build fails
 * every row it holds.
 */
async function measureFile(
  page: PlaywrightPage,
  base: string,
  file: TargetFile,
  theme: StoryTheme,
  built: ReadonlySet<string>,
): Promise<StoryReport[]> {
  const reports: StoryReport[] = [];
  for (const visit of visitsOf(file)) {
    const rows = rowsFor(file, visit.id, theme);
    const where = { story: visit.id, theme, zoom: visit.zoom };
    const result = built.has(visit.id)
      ? await measureStory(page, storyUrl(base, visit.id, theme, visit.args), rows)
      : {
        failure: "not in the build",
        verdicts: allFailed(rows, "story not in the build"),
        picture: null,
      };
    const path = picturePath(file.surface, visit.id, theme, visit.zoom);
    reports.push({
      ...where,
      failure: result.failure,
      verdicts: result.verdicts,
      picture: await savePicture(path, result.picture),
    });
  }
  return reports;
}

/**
 * Measures every surface named, in both themes, with one browser and one page per theme.
 */
export async function measureSurfaces(
  files: readonly TargetFile[],
  headless = true,
): Promise<SurfaceReport[]> {
  const index: unknown = JSON.parse(await Deno.readTextFile(new URL("index.json", BUILD)));
  const built = new Set(storyIds(index));
  const server = serveFolder(BUILD);
  const browser = await launchBrowser(headless);
  try {
    const stories: StoryReport[][] = files.map(() => []);
    // One page per theme, reused for every story, so each is read in the same state.
    for (const theme of STORY_THEMES) {
      const context = await browser.newContext({ viewport: STORY_VIEWPORT, colorScheme: theme });
      const page = await context.newPage();
      for (const [at, file] of files.entries()) {
        stories[at]?.push(...await measureFile(page, server.url, file, theme, built));
      }
      await context.close();
    }
    return files.map((file, at) => ({ surface: file.surface, stories: stories[at] ?? [] }));
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * The report's lines for one surface.
 */
export function reportLines(report: SurfaceReport): string[] {
  const lines = [`Surface ${report.surface}`];
  for (const story of report.stories) {
    const zoom = story.zoom === null ? "" : ` at ${story.zoom}%`;
    const passed = story.verdicts.filter((verdict) => verdict.pass).length;
    lines.push(
      `${story.story} (${story.theme}${zoom}): ${passed} of ${story.verdicts.length} pass`,
    );
    if (story.failure !== null) lines.push(`  The story could not be read: ${story.failure}`);
    if (story.picture !== null) lines.push(`  Picture: dist/measure/${story.picture}`);
    lines.push(...story.verdicts.map(verdictLine));
  }
  return lines;
}

/**
 * How many rows failed across a surface's report.
 */
export function failuresOf(report: SurfaceReport): number {
  return report.stories.reduce(
    (sum, story) => sum + story.verdicts.filter((verdict) => !verdict.pass).length,
    0,
  );
}

/**
 * The surfaces with a target table.
 */
export async function surfaceNames(folder: URL = TARGETS): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const name = entry.name.replace(/\.json$/, "");
    if (entry.isFile && entry.name.endsWith(".json") && SURFACE_NAME.test(name)) names.push(name);
  }
  return names.sort();
}

/**
 * Writes a surface's report as text and JSON into REPORTS.
 */
export async function writeReport(report: SurfaceReport): Promise<void> {
  await Deno.mkdir(REPORTS, { recursive: true });
  await Deno.writeTextFile(
    new URL(`${report.surface}.txt`, REPORTS),
    reportLines(report).join("\n") + "\n",
  );
  await Deno.writeTextFile(
    new URL(`${report.surface}.json`, REPORTS),
    JSON.stringify(report, null, 2) + "\n",
  );
}

/**
 * Runs the harness over the surfaces on the command line, `all` for every table.
 */
async function main(args: readonly string[]): Promise<number> {
  const asked = args.filter((arg) => !arg.startsWith("--"));
  const names = asked.length === 0 || asked.includes("all") ? await surfaceNames() : asked;
  if (names.length === 0) throw new NotFoundError({ message: "no target tables to measure" });
  const files = await Promise.all(names.map((name) => loadTargets(name)));
  const reports = await measureSurfaces(files, !args.includes("--headed"));
  let failed = 0;
  for (const report of reports) {
    await writeReport(report);
    for (const line of reportLines(report)) printLine(line);
    failed += failuresOf(report);
  }
  printLine(`${reports.length} surfaces measured, ${failed} rows fail; reports in dist/measure/`);
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) Deno.exit(await main(Deno.args));
