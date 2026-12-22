/**
 * @module
 * The acceptance test of #1731 and #2993 to #2995 (design specification 4.19), with a real keyboard
 * and no mouse. It opens each state of the window in the built Storybook (`regionScenarios.ts`:
 * the entry, then the toolbar, a docked panel, the cursor chat and a toast), in light and dark. The
 * entry is toured from page load: Tab until the keyboard is in the title bar (the skip links come
 * first). Every state is then toured by F6 round every region it draws until the ring closes, and
 * Shift+F6 back. Each press is read from the page: the region the keyboard is in, the name of a
 * skip link it is on, and the words the live region says (the name of each region it arrives in).
 * `regionTourPlan.ts` judges what was read, and that every region of the ring is drawn by a state;
 * `regionWalk.ts` walks the page by Tab and Shift+Tab (#2994). `deno task storybook:regions`
 * builds Storybook and runs it; it prints one line for each state and theme and stops with code 1
 * on a problem.
 */
import { STORY_THEMES, type StoryTheme } from "../configuration/theme.ts";
import { CORE_MESSAGES } from "../../packages/app/src/messages/core.ts";
import { REGION_ORDER } from "../../packages/app/src/regionRing.ts";
import { printLine } from "../../tools/printing.ts";
import { press } from "./regionDrive.ts";
import {
  NOT_DRAWN,
  type RegionScenario,
  SCENARIOS,
  SELF_NAMED,
  SKIP_LINKS,
  touredRegions,
} from "./regionScenarios.ts";
import {
  coverageProblem,
  MAX_F6_PRESSES,
  MAX_TAB_PRESSES,
  says,
  tourProblem,
  type TourStop,
} from "./regionTourPlan.ts";
import { walkPage } from "./regionWalk.ts";
import { bothWalksProblem } from "./regionWalkPlan.ts";
import { serveFolder } from "./staticServer.ts";
import { openStory, storyPassed, storyUrl } from "./storyPages.ts";
import { launchBrowser, type PlaywrightPage } from "./storybookPackages.ts";

/**
 * Where the built Storybook is.
 */
const BUILD = new URL("../../dist/storybook/static/", import.meta.url);

/**
 * The window the stories are driven at.
 */
const VIEWPORT = Object.freeze({ width: 1280, height: 800 });

/**
 * How long the live region gets to say the words of a region, in milliseconds: it speaks at most
 * once every half second.
 */
const SPEAK_WAIT_MS = 2_000;

/**
 * A script for the page that answers where the keyboard is and what the live region says.
 */
const READ_STOP = `(() => {
  const active = document.activeElement;
  const region = active?.closest?.("[data-region]")?.getAttribute("data-region") ?? "";
  const onSkip = active?.closest?.("[data-skip-links]") !== null && active?.closest?.("[data-skip-links]") !== undefined;
  const spoken = (document.querySelector("[data-board-announcer]")?.textContent ?? "").trim();
  return { region, spoken, skip: onSkip ? (active.textContent ?? "").trim() : "" };
})()`;

/**
 * A script for the page that describes what has the keyboard, for a problem's message.
 */
const READ_ACTIVE = `(() => {
  const active = document.activeElement;
  if (!active) return "nothing";
  const region = active.closest("[data-region]")?.getAttribute("data-region") ?? "no region";
  const marks = [...active.attributes].map((a) => a.name).filter((n) => n.startsWith("data-") || n === "role" || n === "aria-label");
  const open = document.querySelector("[data-chat-input]") === null ? "chat closed" : "chat open";
  return active.tagName.toLowerCase() + " in " + region + " (" + marks.join(" ") + "), " + open;
})()`;

/**
 * A script for the page that answers the regions it draws and a person can reach: each has a
 * shown part that takes the keyboard.
 */
const READ_DRAWN = `(() => {
  const reachable = "button:not([disabled]), a[href], input:not([disabled]), [tabindex]";
  const names = new Set();
  for (const region of document.querySelectorAll("[data-region]")) {
    if (region.getAttribute("data-visible") === "false") continue;
    const parts = [region, ...region.querySelectorAll(reachable)];
    const takes = parts.some((part) => part.matches(reachable) && part.tabIndex >= 0 &&
      part.getClientRects().length > 0);
    if (takes) names.add(region.getAttribute("data-region"));
  }
  return [...names];
})()`;

/**
 * The words a region is announced by, or undefined for a name that is no region.
 */
function wordsOf(region: string): string | undefined {
  // A name from the page is read as data: only an own string entry of the catalog is words.
  const key = `regionName.${region}`;
  if (!Object.hasOwn(CORE_MESSAGES, key)) return undefined;
  const words: unknown = Reflect.get(CORE_MESSAGES, key);
  return typeof words === "string" ? words : undefined;
}

/**
 * Reads where the keyboard is, waiting up to SPEAK_WAIT_MS for the live region to say the words of
 * the region it is in (`wait`), since it speaks at most every half second.
 */
async function read(page: PlaywrightPage, wait: boolean): Promise<TourStop> {
  const until = performance.now() + SPEAK_WAIT_MS;
  let stop = await page.evaluate<TourStop>(READ_STOP);
  // A region that names itself (the board) adds no words, so there is nothing to wait for.
  const said = () => {
    const words = wordsOf(stop.region);
    return words !== undefined && !says(stop.spoken, words) && !SELF_NAMED.includes(stop.region);
  };
  while (wait && said() && performance.now() < until) {
    await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 100))`);
    stop = await page.evaluate<TourStop>(READ_STOP);
  }
  return stop;
}

/**
 * From a fresh page load, presses Tab `tabs` times and Enter, and answers whether the keyboard is
 * on the board's own stop.
 */
async function enterPutsKeyboardOnBoard(
  page: PlaywrightPage,
  url: string,
  tabs: number,
): Promise<boolean> {
  const phase = await openStory(page, url);
  if (!storyPassed(phase)) return false;
  for (let at = 0; at < tabs; at++) await press(page, "Tab");
  await press(page, "Enter");
  return await page.evaluate<boolean>(
    `document.activeElement?.hasAttribute("data-board-focus") === true`,
  );
}

/**
 * Whether something matching `selector` is drawn within a few seconds, polling the page; false
 * when nothing is, so a state that never arrives is a problem to report, not a crash.
 */
async function drawnWithin(page: PlaywrightPage, selector: string): Promise<boolean> {
  const until = performance.now() + SPEAK_WAIT_MS * 5;
  const wanted = JSON.stringify(selector);
  while (performance.now() < until) {
    if (await page.evaluate<boolean>(`document.querySelector(${wanted}) !== null`)) return true;
    await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 100))`);
  }
  return false;
}

/**
 * Opens the story of a state that is not the window's entry, presses the keys that bring it on, and
 * waits for what it must draw; answers the stop the keyboard is on, or a reason it could not.
 */
async function bringOn(
  page: PlaywrightPage,
  url: string,
  scenario: RegionScenario,
): Promise<TourStop | string> {
  const phase = await openStory(page, url);
  if (!storyPassed(phase)) return `the story ${phase}`;
  for (const key of scenario.prepare) await press(page, key);
  if (scenario.ready !== "" && !(await drawnWithin(page, scenario.ready))) {
    const regions = await page.evaluate<string[]>(READ_DRAWN);
    const on = await page.evaluate<string>(READ_ACTIVE);
    return `nothing matched ${scenario.ready} after pressing ${scenario.prepare.join(", ")}; ` +
      `the regions drawn are ${regions.join(", ") || "none"}; the keyboard is on ${on}`;
  }
  return await read(page, true);
}

/**
 * Presses Tab from page load until the keyboard is in the title bar, answering each stop.
 */
async function tabToTitleBar(page: PlaywrightPage): Promise<TourStop[]> {
  const tabs: TourStop[] = [];
  for (let at = 0; at < MAX_TAB_PRESSES; at++) {
    await press(page, "Tab");
    const stop = await read(page, true);
    tabs.push(stop);
    if (stop.region === "title") break;
  }
  return tabs;
}

/**
 * Tours a state in one theme and answers what is wrong, or null: F6 round the ring from the region
 * the keyboard starts in, then Shift+F6 back; the entry also takes Tab from page load first and
 * Enter on the skip links.
 */
async function tour(
  page: PlaywrightPage,
  url: string,
  scenario: RegionScenario,
): Promise<string | null> {
  let tabs: TourStop[];
  if (scenario.entry) {
    const phase = await openStory(page, url);
    if (!storyPassed(phase)) return `the story ${phase}`;
    tabs = await tabToTitleBar(page);
  } else {
    const started = await bringOn(page, url, scenario);
    if (typeof started === "string") return started;
    tabs = [started];
  }
  const start = tabs.at(-1)?.region ?? "";
  // What is drawn is read before the keyboard moves as well as after, since a part may be shown
  // only while the keyboard is in or near it.
  const drawnAtStart = await page.evaluate<string[]>(READ_DRAWN);
  const forward: TourStop[] = [];
  for (let at = 0; at < MAX_F6_PRESSES; at++) {
    await press(page, "F6");
    const stop = await read(page, true);
    forward.push(stop);
    if (stop.region === start) break;
  }
  // Shift+F6 retraces the ring from where it closed, all the way round.
  const backward: TourStop[] = [];
  for (let at = 0; at < forward.length; at++) {
    await press(page, "Shift+F6");
    backward.push(await read(page, false));
  }
  const drawn = [...new Set([...drawnAtStart, ...(await page.evaluate<string[]>(READ_DRAWN))])];
  const enterOnSkips = scenario.entry
    ? {
      board: await enterPutsKeyboardOnBoard(page, url, 1),
      firstBlock: await enterPutsKeyboardOnBoard(page, url, 2),
    }
    : { board: false, firstBlock: false };
  const problem = tourProblem({ tabs, start, forward, backward, drawn, enterOnSkips }, {
    skipLinks: SKIP_LINKS,
    required: scenario.required,
    selfNamed: SELF_NAMED,
    entry: scenario.entry,
    words: wordsOf,
  });
  // What F6 and Shift+F6 did goes with a problem, so the part that failed can be found.
  const went = (stops: readonly TourStop[]) => stops.map((stop) => stop.region || "-").join(" ");
  return problem === null
    ? null
    : `${problem} [from ${start || "-"}: F6 went ${went(forward)}; Shift+F6 went ${
      went(backward)
    }]`;
}

/**
 * Walks a state's page by Tab and by Shift+Tab, from page load each time, and answers what is
 * wrong, or null (#2994).
 */
async function walk(
  page: PlaywrightPage,
  url: string,
  scenario: RegionScenario,
): Promise<string | null> {
  const opened = await openStory(page, url);
  if (!storyPassed(opened)) return `the story ${opened}`;
  const forward = await walkPage(page, "Tab");
  const reopened = await openStory(page, url);
  if (!storyPassed(reopened)) return `the story ${reopened}`;
  const backward = await walkPage(page, "Shift+Tab");
  const problem = bothWalksProblem(forward, backward, {
    required: scenario.required,
    keepsTab: SELF_NAMED,
  });
  // What was walked goes with a problem, so the part that failed can be found.
  const trace = (reading: typeof forward) =>
    reading.stops.map((stop) =>
      `${stop.part}:${stop.region || "-"}${stop.leftBy === "f6" ? "!" : ""}`
    )
      .join(" ");
  return problem === null
    ? null
    : `${problem} [Tab: ${trace(forward)}; Shift+Tab: ${trace(backward)}]`;
}

/**
 * One state in one theme: what is wrong with its tour and its walk, or null.
 */
export interface TourReport {
  readonly scenario: string;
  readonly theme: StoryTheme;
  readonly problem: string | null;
}

/**
 * Tours every state in each theme. A state the tours leave out of the ring fails first, with no
 * browser needed.
 */
export async function tourBothThemes(
  headless = true,
  onReport: (report: TourReport) => void = () => {},
): Promise<TourReport[]> {
  const uncovered = coverageProblem(REGION_ORDER, touredRegions(), NOT_DRAWN);
  if (uncovered !== null) return [{ scenario: "coverage", theme: "light", problem: uncovered }];
  // One browser for the whole run, a fresh context and page for each state and theme, so one
  // state's keys and focus never reach the next.
  const server = serveFolder(BUILD);
  const browser = await launchBrowser(headless);
  try {
    const reports: TourReport[] = [];
    for (const scenario of SCENARIOS) {
      for (const theme of STORY_THEMES) {
        const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: theme });
        const page = await context.newPage();
        const url = storyUrl(server.url, scenario.story, theme);
        const toured = await tour(page, url, scenario);
        const walked = toured !== null || !scenario.walks ? null : await walk(page, url, scenario);
        const problem = toured ?? walked;
        const report = { scenario: scenario.name, theme, problem };
        reports.push(report);
        onReport(report);
        await context.close();
      }
    }
    return reports;
  } finally {
    await browser.close();
    await server.close();
  }
}

if (import.meta.main) {
  // Each state's line is printed as it ends, so a run that is cut short still says what it saw.
  const reports = await tourBothThemes(!Deno.args.includes("--headed"), (report) =>
    printLine(
      `${report.scenario} ${report.theme}: ${
        report.problem === null ? "passes" : `FAILS, ${report.problem}`
      }`,
    ));
  Deno.exit(reports.every((report) => report.problem === null) ? 0 : 1);
}
