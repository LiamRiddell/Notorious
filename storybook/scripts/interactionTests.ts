/**
 * @module
 * Runs every story's play function and accessibility check headless, the way Storybook
 * recommends for version 10: Storybook's Vitest plugin turns each story into a test, and
 * Vitest runs them in a real browser through Playwright (the installed Microsoft Edge). It
 * runs the stories twice, once per theme, as two Vitest projects that differ only in the theme
 * global, so every story is tested in light and in dark. Stories tagged `pixel-ratios` (where a
 * press must land on a character) run again at device pixel ratios 1.5 and 2, in both themes.
 * Every story is drawn at STORY_VIEWPORT, the size Vitest opens each page at, so no story
 * resizes the page (#1403). It stops with code 1 on any failure, and on a run that tested
 * nothing. The projects run one after another by default, since six browsers started at once
 * on a busy machine did not connect in time; `--parallel` starts them all at once, and
 * `--skip-pixel-ratios` runs only the ratio 1 projects, `--pixel-ratio=1.5` runs only that ratio's
 * project of each theme, `--light` or `--dark` runs one theme only, `--shard=2/6` runs the second of
 * six disjoint shares of the story files (storyShards.ts, ADR-0663), `--name=Story name` runs the
 * stories of that name only, and `--accented` draws every
 * story in the accented and longer pseudo-language (#3132). On a hosted runner only
 * (NOTORIOUS_HOSTED_RUNNER=1, ADR-0658), a story that fails is run again alone, once (storyRetry.ts). A browser is started once before the
 * run, after ending any an earlier run left behind (browserReady.ts), and a group of projects
 * whose browser does not connect is run once more.
 * `deno task storybook:test` runs it from inside Storybook's install (ADR-0020).
 */
import { STORY_THEMES, type StoryTheme } from "../configuration/theme.ts";
import type { StoryLanguage } from "../configuration/language.ts";
import { pathOfFileUrl } from "../configuration/workspaceResolver.ts";
import { STORY_VIEWPORT, STORY_VIEWPORT_GLOBAL } from "../configuration/viewport.ts";
import { ArgumentError } from "../../packages/validation/errors.ts";
import { printError, printLine } from "../../tools/printing.ts";
import { type AffectedRequest, parseAffected } from "./affectedRequest.ts";
import { affectedSince, describeAffected } from "./affectedRun.ts";
import type { Affected } from "./affectedStories.ts";
import { clearStaleBrowsers, ensureBrowserLaunches } from "./browserReady.ts";
import { browserLaunch, hasFunctions, loadStorybookPackage } from "./storybookPackages.ts";
import { isHostedRunner } from "../../tools/hostedRunner.ts";
import {
  deafLine,
  SILENCE_LIMIT_VARIABLE,
  silenceReporter,
  silenceSettings,
  SilenceWatch,
  SILENT_HEADING,
  silentAgainLine,
} from "./silentBrowser.ts";
import { parseShard, shardedFilters, type ShardSelection, storyFilePaths } from "./storyShards.ts";
import {
  appendToJobSummary,
  connectionClosed,
  failedTasks,
  filesBesides,
  filesLostWithConnection,
  lostFilesLine,
  namePattern,
  recoveredFilesLine,
  reportRetries,
  type RetryOutcome,
  type StoryFailure,
  tallyTests,
} from "./storyRetry.ts";

/**
 * The part of `vitest/node` this script uses.
 */
export interface VitestNode {
  startVitest(
    filters: string[],
    options: Record<string, unknown>,
    overrides: Record<string, unknown>,
  ): Promise<VitestRun>;
}

/**
 * The part of a finished Vitest run this script reads.
 */
export interface VitestRun {
  readonly state: {
    getCountOfFailedTests(): number;
    getUnhandledErrors(): readonly unknown[];
    getFiles(): readonly unknown[];
  };
  close(): Promise<void>;
}

/**
 * Storybook's Vitest plugin.
 */
export interface StorybookVitestPlugin {
  storybookTest(options: Record<string, unknown>): Promise<unknown[]>;
}

/**
 * Vitest's Playwright provider.
 */
export interface PlaywrightProvider {
  playwright(options: Record<string, unknown>): unknown;
}

/**
 * Whether `value` is the part of `vitest/node` this script uses.
 */
export function isVitestNode(value: unknown): value is VitestNode {
  return hasFunctions(value, ["startVitest"]);
}

/**
 * Whether `value` is Storybook's Vitest plugin.
 */
export function isStorybookVitestPlugin(
  value: unknown,
): value is StorybookVitestPlugin {
  return hasFunctions(value, ["storybookTest"]);
}

/**
 * Whether `value` is Vitest's Playwright provider.
 */
export function isPlaywrightProvider(
  value: unknown,
): value is PlaywrightProvider {
  return hasFunctions(value, ["playwright"]);
}

/**
 * A folder's path spelled the way the disk spells it, with forward slashes and the trailing
 * slash `path` had. Windows paths are case-insensitive, so a checkout reached as
 * `d--Source` while the folder on disk is `D--Source` names the same files, but Vitest
 * compares the paths it is handed against the ones it finds by globbing, which come back in
 * the disk's casing; when the two differ every story file is reported as having no test
 * suite (#1222). `realPath` resolves the disk's spelling; a path it cannot resolve is kept as
 * given, so the run then fails the way it always did rather than crashing here.
 */
export function pathOnDisk(
  path: string,
  realPath: (path: string) => string,
): string {
  let resolved: string;
  try {
    resolved = realPath(path);
  } catch (error) {
    // A path not on disk yet is kept as it was given; any other failure is passed on.
    if (error instanceof Deno.errors.NotFound) return path;
    throw error;
  }
  // A long Windows path can come back with the `\\?\` prefix, which Vitest does not read.
  const forward = resolved.replaceAll("\\", "/").replace(/^\/\/\?\//, "");
  const bare = forward.replace(/\/+$/, "");
  return path.endsWith("/") || bare === "" ? `${bare}/` : bare;
}

/**
 * Where Storybook's configuration is, as a path Vitest takes.
 */
const CONFIGURATION_FOLDER = pathOnDisk(
  pathOfFileUrl(new URL("../configuration", import.meta.url)),
  Deno.realPathSync,
);

/**
 * The repository root, which Vitest runs from: the stories live in the packages beside it.
 */
const REPOSITORY_ROOT = pathOnDisk(
  pathOfFileUrl(new URL("../../", import.meta.url)),
  Deno.realPathSync,
);

/**
 * The repository root as a URL, for the git reads of `--affected`.
 */
const REPOSITORY_ROOT_URL = new URL("../../", import.meta.url);

/**
 * How long one story may run: the longest gesture stories (a sticky panned to each edge and
 * corner, a selection at 1.5x) take 13 to 15 seconds while every project runs at once, and
 * more than 30 when other heavy jobs share the machine (#626), since every frame of a software
 * drawn canvas waits its turn for the processor, and a board of 10,000 pictures takes over a
 * minute on a hosted runner that draws in software. A story that hangs still fails, only later.
 */
export const STORY_TIMEOUT_MS = 240_000;

/**
 * How long Vitest waits for a browser to connect to a run, in milliseconds: well past its 60
 * seconds, since a busy machine starts a browser slowly.
 */
export const BROWSER_CONNECT_TIMEOUT_MS = 180_000;

/**
 * How many times a group of projects is run when its browser does not connect.
 */
export const GROUP_TRIES = 2;

/**
 * The device pixel ratios the stories tagged PIXEL_RATIO_TAG also run at, beside 1: a screen
 * at 150% and one at 200%, where a press must still land on the character under it.
 */
export const PIXEL_RATIOS: readonly number[] = Object.freeze([1.5, 2]);

/**
 * The tag that runs a story at every one of PIXEL_RATIOS too.
 */
export const PIXEL_RATIO_TAG = "pixel-ratios";

/**
 * The tag of a story that reads the opacity of drawn pixels, a sticky's soft shadow, against a
 * tolerance measured on the reference machine. A hosted runner's software drawing gives another
 * reading at a pixel ratio other than 1, the same on every try, so there the story is reported as
 * skipped and the reference machine gates it, as it gates the pictures (ADR-0663, ADR-0668).
 */
export const DRAWN_PIXELS_TAG = "drawn-pixels";

/**
 * A Vitest project's name: the theme, and the pixel ratio when it is not 1.
 */
export function projectName(theme: StoryTheme, ratio: number): string {
  return ratio === 1 ? `stories in ${theme}` : `stories in ${theme} at ${ratio}x`;
}

/**
 * What Storybook's Vitest plugin is given for one project: the theme, and STORY_VIEWPORT as the
 * viewport global, so before each story Storybook asks for the size Vitest opened the page at
 * and the page is never resized after it opens (#1403); at a ratio other than 1, only the
 * stories tagged PIXEL_RATIO_TAG, and on a hosted runner (`hosted`) those tagged DRAWN_PIXELS_TAG
 * listed as skipped.
 */
export function storybookOptions(
  theme: StoryTheme,
  ratio: number,
  configurationFolder: string,
  language: StoryLanguage = "en",
  hosted = false,
): Record<string, unknown> {
  const skip = hosted ? { skip: [DRAWN_PIXELS_TAG] } : {};
  return {
    // Storybook's own option names, quoted because the style check reads them as ours.
    "configDir": configurationFolder,
    initialGlobals: { theme, viewport: STORY_VIEWPORT_GLOBAL, language },
    storybookUrl: "http://127.0.0.1:6106",
    ...(ratio === 1 ? {} : { tags: { include: [PIXEL_RATIO_TAG], ...skip } }),
  };
}

/**
 * The Vitest project that runs the stories in one theme: every story at a device pixel ratio
 * of 1, and those tagged PIXEL_RATIO_TAG at any other ratio.
 */
async function themeProject(
  theme: StoryTheme,
  plugin: StorybookVitestPlugin,
  provider: PlaywrightProvider,
  ratio = 1,
  language: StoryLanguage = "en",
): Promise<Record<string, unknown>> {
  const launch = browserLaunch(
    Deno.env.get("NOTORIOUS_STORYBOOK_CHROMIUM"),
    true,
  );
  const browserProvider = provider.playwright({
    launchOptions: launch,
    contextOptions: { deviceScaleFactor: ratio },
  });
  return {
    plugins: await plugin.storybookTest(
      storybookOptions(theme, ratio, CONFIGURATION_FOLDER, language, isHostedRunner()),
    ),
    test: {
      name: projectName(theme, ratio),
      testTimeout: STORY_TIMEOUT_MS,
      browser: {
        enabled: true,
        headless: true,
        connectTimeout: BROWSER_CONNECT_TIMEOUT_MS,
        provider: browserProvider,
        instances: [{ browser: "chromium" }],
        // The size every story is drawn at; storybookOptions asks Storybook for the same.
        viewport: STORY_VIEWPORT,
      },
    },
  };
}

/**
 * How many failures a finished run counts: failed tests and errors outside any test, and one
 * more when no story file ran at all, so a filter that matches nothing, or stories Storybook
 * could not find, never passes as a clean run.
 */
export function failuresOf(state: VitestRun["state"]): number {
  const failed = state.getCountOfFailedTests() +
    state.getUnhandledErrors().length;
  return state.getFiles().length === 0 ? failed + 1 : failed;
}

/**
 * What a run is asked for: the story files to run (every file when none), whether every project
 * starts at once, whether the stories tagged PIXEL_RATIO_TAG also run at PIXEL_RATIOS, the themes
 * to run (both unless one is named), the language every story is drawn in, and whether only the
 * story files a change can alter run (`--affected`, affectedStories.ts).
 */
export interface RunOptions {
  readonly filters: readonly string[];
  readonly parallel: boolean;
  readonly pixelRatios: boolean;
  readonly themes: readonly StoryTheme[];
  readonly language: StoryLanguage;
  readonly affected: AffectedRequest | null;
  readonly shard: ShardSelection | null;
  readonly pixelRatio: number | null;
  readonly storyName: string | null;
}

/**
 * Reads the command line: a word is a file name filter, `--parallel` starts every project at
 * once, `--skip-pixel-ratios` runs only the ratio 1 projects, `--light` or `--dark` runs that theme
 * only, and `--accented` draws every story in the accented and longer pseudo-language. Any other
 * `--` word is refused.
 */
export function parseRunArguments(args: readonly string[]): RunOptions {
  // Each word is read whole: a switch sets its field, anything else with `--` is refused.
  const filters: string[] = [];
  let parallel = false;
  let pixelRatios = true;
  let language: StoryLanguage = "en";
  let affected: AffectedRequest | null = null;
  let shard: ShardSelection | null = null;
  let pixelRatio: number | null = null;
  let storyName: string | null = null;
  const named: StoryTheme[] = [];
  for (const argument of args) {
    if (argument === "--parallel") parallel = true;
    else if (argument === "--skip-pixel-ratios") pixelRatios = false;
    else if (argument === "--light" || argument === "--dark") {
      named.push(argument === "--light" ? "light" : "dark");
    } else if (argument === "--accented") language = "en-XA";
    else if (argument === "--affected" || argument.startsWith("--affected=")) {
      const parsed = parseAffected(argument);
      if (typeof parsed === "string") throw new ArgumentError({ message: parsed });
      affected = parsed;
    } else if (argument.startsWith("--shard=")) {
      const parsed = parseShard(argument.slice("--shard=".length));
      if (typeof parsed === "string") throw new ArgumentError({ message: parsed });
      shard = parsed;
    } else if (argument.startsWith("--name=")) {
      storyName = argument.slice("--name=".length);
      if (storyName === "") throw new ArgumentError({ message: "--name takes a story's name" });
    } else if (argument.startsWith("--pixel-ratio=")) {
      pixelRatio = parsePixelRatio(argument.slice("--pixel-ratio=".length));
    } else if (argument.startsWith("--")) {
      throw new ArgumentError({
        message:
          "storybook:test takes --parallel, --skip-pixel-ratios, --pixel-ratio, --shard, --name, " +
          "--light, --dark, --accented and --affected as options",
      });
    } else filters.push(argument);
  }
  if (pixelRatio !== null && !pixelRatios) {
    throw new ArgumentError({
      message: "--pixel-ratio and --skip-pixel-ratios exclude each other",
    });
  }
  const themes = named.length === 0
    ? STORY_THEMES
    : STORY_THEMES.filter((theme) => named.includes(theme));
  return {
    filters,
    parallel,
    pixelRatios,
    themes,
    language,
    affected,
    shard,
    pixelRatio,
    storyName,
  };
}

/**
 * Reads the ratio of `--pixel-ratio=1.5`: exactly one of PIXEL_RATIOS, spelled as the number.
 */
export function parsePixelRatio(text: string): number {
  const ratio = PIXEL_RATIOS.find((candidate) => String(candidate) === text);
  if (ratio === undefined) {
    throw new ArgumentError({
      message: `--pixel-ratio takes one of ${PIXEL_RATIOS.join(", ")}, not ${
        JSON.stringify(text.slice(0, 20))
      }`,
    });
  }
  return ratio;
}

/**
 * One Vitest project to run: a theme at a device pixel ratio.
 */
export interface ProjectPlan {
  readonly theme: StoryTheme;
  readonly ratio: number;
}

/**
 * The projects of a run, in order: each theme at ratio 1, then at each of PIXEL_RATIOS, or, when
 * `onlyRatio` is given, each theme at that ratio alone.
 */
export function projectPlans(
  pixelRatios: boolean,
  themes: readonly StoryTheme[] = STORY_THEMES,
  onlyRatio: number | null = null,
): ProjectPlan[] {
  const ratios = onlyRatio !== null ? [onlyRatio] : pixelRatios ? [1, ...PIXEL_RATIOS] : [1];
  return themes.flatMap((theme) => ratios.map((ratio) => ({ theme, ratio })));
}

/**
 * Whether one of `messages` is Vitest saying a browser never connected to its session.
 */
export function connectionFailed(messages: readonly string[]): boolean {
  return messages.some((message) => message.includes("Failed to connect to the browser session"));
}

/**
 * What a person should do about a failure whose words are among `messages`, once each: the
 * Storybook package damaged in the install (a file of it is missing), the usual cause of a run
 * that dies while Vitest prepares its dependencies.
 */
export function adviceFor(messages: readonly string[]): string[] {
  const advice: string[] = [];
  const damaged = messages.some((message) =>
    message.includes("Could not resolve") && message.includes("_browser-chunks")
  );
  if (damaged) {
    advice.push(
      "Storybook's installed package looks damaged. Delete storybook/node_modules/.deno/" +
        "storybook@10.6.1 and storybook/node_modules/.cache/storybook, run " +
        "`cd storybook && deno install --frozen`, then run the tests again.",
    );
  }
  return advice;
}

/**
 * The packages a run loads from Storybook's install.
 */
export interface RunPackages {
  readonly vitest: VitestNode;
  readonly plugin: StorybookVitestPlugin;
  readonly provider: PlaywrightProvider;
}

/**
 * What one group of projects came to: its failures, the story files that ran, and whether its
 * browser never connected.
 */
export interface GroupResult {
  readonly failed: number;
  readonly files: number;
  readonly disconnected: boolean;
  readonly advice: readonly string[];
  readonly failures: readonly StoryFailure[];
  readonly passed: number;
  readonly unhandled: number;
  /**
   * The story files a browser connection that closed stopped (the paths Vitest ran). Each counts
   * as a failure in `failed` until it is run again (`runLostFilesAgain`).
   */
  readonly lost: readonly string[];
  /**
   * Whether the watchdog found the run silent and ended its browsers (silentBrowser.ts). The story
   * files that were running are in `lost`, and the run is a failure unless they run in a second try.
   */
  readonly silent: boolean;
}

/**
 * The words of something a run reported.
 */
function textOf(reported: unknown): string {
  return reported instanceof Error ? reported.message : String(reported);
}

/**
 * The watchdog of a run, on a hosted runner only (silentBrowser.ts): none elsewhere, where a person
 * is looking and ends a run that hangs. The variable `NOTORIOUS_SILENCE_LIMIT_SECONDS` may shorten its
 * limit, never lengthen it.
 */
export function hostedWatch(hosted: boolean = isHostedRunner()): SilenceWatch | null {
  if (!hosted) return null;
  return new SilenceWatch(
    silenceSettings(BROWSER_CONNECT_TIMEOUT_MS, Deno.env.get(SILENCE_LIMIT_VARIABLE)),
  );
}

/**
 * Reads a finished run: its failures, the story files that ran, and the files a lost connection (or
 * a browser the watchdog ended, `silentFiles`) stopped, which count once, as lost, and are not read
 * for failures: they never ran, and the unhandled error each left says no more than that.
 */
function readRun(run: VitestRun, silentFiles: readonly string[], wentSilent: boolean): GroupResult {
  const unhandled = run.state.getUnhandledErrors();
  const finished = run.state.getFiles();
  const lost = [...new Set([...filesLostWithConnection(finished, unhandled), ...silentFiles])];
  const errors = unhandled.filter((error) => lost.length === 0 || !connectionClosed(error))
    .map(textOf);
  const rest = filesBesides(finished, lost);
  const tally = tallyTests(rest);
  // Vitest's own count takes in the file over a failed test as well as the test, so a story that
  // passed alone would leave one behind; it only proves here that no failure went unread. The
  // lost files that failed are in it too, and they are counted as lost already.
  const counted = tally.failures.length + tally.broken;
  const inLost = failedTasks(finished) - failedTasks(rest);
  const unread = counted === 0 && run.state.getCountOfFailedTests() > inLost ? 1 : 0;
  // A silent run with no file to name is a failure all the same: a browser went silent.
  const unnamed = wentSilent && lost.length === 0 ? 1 : 0;
  const failed = counted + unread + errors.length + lost.length + unnamed;
  const files = finished.length;
  return {
    failed,
    files,
    disconnected: connectionFailed(errors) || (files === 0 && failed > 0),
    advice: adviceFor(errors),
    failures: tally.failures,
    passed: tally.passed,
    unhandled: errors.length,
    lost,
    silent: wentSilent,
  };
}

/**
 * `result`, with one more failure when story files ran and the watchdog heard nothing of them: its
 * hooks would then have named no story file, and a silence it ended would not have been told apart
 * from a run that went well.
 */
function unheard(result: GroupResult, watch: SilenceWatch | null): GroupResult {
  if (watch === null || watch.heard || result.files === 0) return result;
  printError(deafLine());
  return { ...result, failed: result.failed + 1 };
}

/**
 * Runs the projects of `group` together, once, and answers what came of them. On a hosted runner
 * (`watch`, by default made for one) a run whose browser goes silent has its browsers ended, so
 * Vitest reports the files it was running as lost and the second try runs them (silentBrowser.ts).
 */
export async function runGroup(
  packages: RunPackages,
  group: readonly ProjectPlan[],
  filters: readonly string[],
  language: StoryLanguage,
  testName: string | undefined = undefined,
  watch: SilenceWatch | null = hostedWatch(),
): Promise<GroupResult> {
  const projects = await Promise.all(
    group.map((plan) =>
      themeProject(plan.theme, packages.plugin, packages.provider, plan.ratio, language)
    ),
  );
  try {
    watch?.start();
    // No configuration file: everything the run needs is above, so nothing else is read.
    const run = await packages.vitest.startVitest([...filters], {
      run: true,
      reporters: watch === null ? ["verbose"] : ["verbose", silenceReporter(watch)],
      watch: false,
      config: false,
      root: REPOSITORY_ROOT,
      ...(testName === undefined ? {} : { testNamePattern: testName }),
    }, {
      test: { projects },
    });
    const result = readRun(run, watch?.silentFiles ?? [], watch?.wentSilent ?? false);
    await run.close();
    return unheard(result, watch);
  } finally {
    // The grace period spans the close too: a Vitest that cannot close after its browsers were
    // ended is as stuck as one that cannot finish.
    watch?.stop();
  }
}

/**
 * Runs a group, and once more, after ending stale browsers, when its browser did not connect.
 */
async function runGroupWithRetry(
  packages: RunPackages,
  group: readonly ProjectPlan[],
  filters: readonly string[],
  language: StoryLanguage,
  testName: string | undefined = undefined,
): Promise<GroupResult> {
  for (let attempt = 1;; attempt++) {
    const first = await runGroup(packages, group, filters, language, testName);
    const result = await runLostFilesAgain(packages, group, first, language);
    if (!result.disconnected || attempt >= GROUP_TRIES) return result;
    const names = group.map((plan) => projectName(plan.theme, plan.ratio)).join(", ");
    printError(`The browser did not connect for ${names}; trying again.`);
    await clearStaleBrowsers();
  }
}

/**
 * Runs the story files a lost browser connection stopped once more, together and with no filter on
 * a story, and says so; answers the group's result with the second try in place of the lost files,
 * so a file that runs this time no longer counts, and one that is lost or fails again does. A file
 * is run again once only. A group that lost nothing is answered as it was, and nothing is run. The
 * browsers an earlier run left behind are ended first, by `clearBrowsers`; `watch` is the second
 * try's own watchdog (silentBrowser.ts), made for a hosted runner by default.
 */
export async function runLostFilesAgain(
  packages: RunPackages,
  group: readonly ProjectPlan[],
  result: GroupResult,
  language: StoryLanguage,
  clearBrowsers: () => Promise<number> = clearStaleBrowsers,
  watch: SilenceWatch | null = hostedWatch(),
): Promise<GroupResult> {
  if (result.lost.length === 0) return result;
  const names = group.map((plan) => projectName(plan.theme, plan.ratio)).join(", ");
  printError(`${lostFilesLine(result.lost)} (${names}).`);
  await clearBrowsers();
  const again = await runGroup(packages, group, result.lost, language, undefined, watch);
  if (again.silent) {
    // A browser that goes silent in the second try as well is not tried a third time.
    const line = silentAgainLine(result.lost, names);
    printError(line);
    appendToJobSummary([line], SILENT_HEADING);
  }
  // Files that ran clean the second time are told as a warning and in the job summary, as a story
  // that passed alone is (ADR-0663); files lost again or failing stay failures.
  if (again.failed === 0) {
    const line = recoveredFilesLine(result.lost, names);
    printLine(`::warning::${line}`);
    appendToJobSummary([line], "Story files a lost browser connection stopped");
  }
  return {
    failed: result.failed - result.lost.length + again.failed,
    files: result.files + again.files,
    disconnected: result.disconnected || again.disconnected,
    advice: [...new Set([...result.advice, ...again.advice])],
    failures: [...result.failures, ...again.failures],
    passed: result.passed + again.passed,
    unhandled: result.unhandled + again.unhandled,
    lost: again.lost,
    silent: result.silent || again.silent,
  };
}

/**
 * Runs each story that failed once more, alone, in the group's own projects, and answers what each
 * came to. A story passes alone only when its one test ran and nothing failed, so a filter that
 * matched nothing never counts as a pass.
 */
export async function runFailuresAlone(
  packages: RunPackages,
  group: readonly ProjectPlan[],
  failures: readonly StoryFailure[],
  language: StoryLanguage,
): Promise<RetryOutcome[]> {
  const theme = group.map((plan) => projectName(plan.theme, plan.ratio)).join(", ");
  const outcomes: RetryOutcome[] = [];
  for (const failure of failures) {
    printError(`Running ${failure.name} again alone (${theme}).`);
    const alone = await runGroup(
      packages,
      group,
      [failure.file],
      language,
      namePattern(failure.name),
    );
    const passedAlone = alone.failed === 0 && alone.passed >= 1 && !alone.disconnected;
    outcomes.push({ failure, theme, passedAlone });
  }
  return outcomes;
}

/**
 * The failures of a group after the second tries, on a hosted runner only (ADR-0663): a story that
 * passed alone no longer counts, one that failed again does, and every error outside a test and
 * every group that did not connect keeps counting as it was. Off a hosted runner nothing is run
 * again and the count stands.
 */
export async function failedAfterRetries(
  packages: RunPackages,
  group: readonly ProjectPlan[],
  result: GroupResult,
  language: StoryLanguage,
  hosted: boolean,
): Promise<number> {
  if (!hosted || result.disconnected || result.failures.length === 0) return result.failed;
  const outcomes = await runFailuresAlone(packages, group, result.failures, language);
  const failedAgain = reportRetries(outcomes);
  // What failed outside a test (an unhandled error) keeps counting.
  return Math.max(0, result.failed - result.failures.length) + failedAgain;
}

/**
 * The story files a run takes, as the filters Vitest is given: the command line's own filters, or,
 * with a shard, the whole paths of the story files in it (ADR-0663). A run with no shard keeps its
 * filters as they were.
 */
export async function filtersOfRun(options: RunOptions): Promise<string[]> {
  if (options.shard === null) return [...options.filters];
  return shardedFilters(await storyFilePaths(REPOSITORY_ROOT_URL), options.filters, options.shard);
}

/**
 * Runs the stories, optionally only those in files whose names hold one of the filters, and
 * answers how many failed or broke, counting one more when no story file ran at all, so a run
 * that tested nothing never passes as a clean one. On a hosted runner (`hosted`, by default read from
 * the environment) a story that fails is run again alone, once (storyRetry.ts).
 */
export async function runStoryTests(
  options: RunOptions,
  hosted: boolean = isHostedRunner(),
): Promise<number> {
  const packages: RunPackages = {
    vitest: await loadStorybookPackage("vitest/node", isVitestNode),
    plugin: await loadStorybookPackage(
      "@storybook/addon-vitest/vitest-plugin",
      isStorybookVitestPlugin,
    ),
    provider: await loadStorybookPackage("@vitest/browser-playwright", isPlaywrightProvider),
  };
  const filters = await filtersOfRun(options);
  if (options.shard !== null) {
    printLine(`shard ${options.shard.index}/${options.shard.count}: ${filters.length} story files`);
    if (filters.length === 0) return 0;
  }
  // Vitest's command line says it is running before it reads a configuration, and Storybook's
  // plugin makes nothing without that sign; this run sets it the same way.
  Deno.env.set("VITEST", "true");
  await ensureBrowserLaunches();
  const plans = projectPlans(options.pixelRatios, options.themes, options.pixelRatio);
  const groups = options.parallel ? [plans] : plans.map((plan) => [plan]);
  let failed = 0;
  let files = 0;
  const advice = new Set<string>();
  for (const group of groups) {
    const result = await runGroupWithRetry(
      packages,
      group,
      filters,
      options.language,
      options.storyName === null ? undefined : namePattern(options.storyName),
    );
    failed += await failedAfterRetries(packages, group, result, options.language, hosted);
    files += result.files;
    for (const line of result.advice) advice.add(line);
  }
  for (const line of advice) printError(line);
  if (files === 0) {
    printError("No story files ran; nothing was tested.");
    failed += 1;
  }
  return failed;
}

/**
 * The options an answer lets run, and the words that say why: the paths of the story files it names
 * become the file filters (the ones the command line named still apply, so a name that matches none
 * of them runs nothing). A change that cannot be traced runs every file the filters name. The options
 * are undefined when no story file can be altered. Pictures named by baselines are the compare's
 * business; a play has nothing to re-run for them.
 */
export function narrowedByAnswer(
  options: RunOptions,
  answer: Affected,
): { readonly options: RunOptions | undefined; readonly lines: string[] } {
  const lines = describeAffected(answer);
  if (answer.mode === "full") return { options, lines };
  const files = answer.storyFiles.filter((file) =>
    options.filters.length === 0 || options.filters.some((filter) => file.includes(filter))
  );
  return { options: files.length === 0 ? undefined : { ...options, filters: files }, lines };
}

/**
 * With `--affected`, the options narrowed to the story files a change can alter (see
 * `narrowedByAnswer`), the words that say why printed. Answers undefined when no story file can be
 * altered.
 */
export async function narrowedToAffected(options: RunOptions): Promise<RunOptions | undefined> {
  if (options.affected === null) return options;
  const narrowed = narrowedByAnswer(
    options,
    await affectedSince(REPOSITORY_ROOT_URL, options.affected.base),
  );
  for (const line of narrowed.lines) printLine(line);
  return narrowed.options;
}

if (import.meta.main) {
  const narrowed = await narrowedToAffected(parseRunArguments(Deno.args));
  if (narrowed === undefined) {
    printLine("no story file can be altered by this change; nothing to test");
    Deno.exit(0);
  }
  const failed = await runStoryTests(narrowed);
  Deno.exit(failed === 0 ? 0 : 1);
}
