/// <reference lib="dom" />
/**
 * @module
 * How the preview's checks after every story judge what they find (ADR-0549, ADR-0581). A check
 * reads the page and returns its problems as sentences; this module decides what a problem costs.
 * A story is drawn in one of two modes for each check: `enforce` fails the story with the
 * problems, and `report` prints them to the console and keeps them in
 * `window.__storyCheckFindings` for a run to collect, so a check can arrive before every story
 * passes it. A check starts in `report` for every story and is `enforce` for the stories its
 * `ENFORCED_STORIES` entry names by id prefix; the list only grows, as each story the check finds
 * defective is fixed. A story may also set `parameters.storyChecks.<name>` to `"off"` with a
 * reason beside it, which a test of the stories reads (a story that opts out says why).
 */
import { StoryCheckError } from "./assertions.ts";

/**
 * The checks the preview runs after each story.
 */
export const STORY_CHECK_NAMES = Object.freeze(
  [
    "live-region",
    "hit-target",
    "text-clipped",
    "focus-kept",
    "layout-shift",
    "chrome-overlap",
  ] as const,
);

/**
 * The name of one of the preview's checks.
 */
export type StoryCheckName = (typeof STORY_CHECK_NAMES)[number];

/**
 * What a check does with its problems in one story.
 */
export type StoryCheckMode = "enforce" | "report" | "off";

/**
 * For each check, the id prefixes of the stories it fails. A story outside the list only reports.
 * An id is Storybook's lowercase hyphenated one (`app-agent-chat--home-docked`).
 */
export const ENFORCED_STORIES: Readonly<
  Record<StoryCheckName, readonly string[]>
> = Object
  .freeze({
    "live-region": [],
    "hit-target": [],
    "text-clipped": [],
    "focus-kept": [],
    "layout-shift": [],
    // Every story: the check found nothing in the sweep of #3135, so it fails any story that overlaps.
    "chrome-overlap": [""],
  });

/**
 * Whether `value` is the name of one of the checks.
 */
export function isStoryCheckName(value: unknown): value is StoryCheckName {
  return typeof value === "string" && STORY_CHECK_NAMES.some((name) => name === value);
}

/**
 * The mode a check runs in for one story: the story's own `off` first, then `enforce` for an id the
 * check's list names, else `report`. A story's parameters that are not an object, or name a mode
 * that is not `off`, change nothing: a story cannot switch a check to a laxer mode by any other
 * word, and cannot switch it on.
 */
export function modeOf(
  check: StoryCheckName,
  storyId: string,
  parameters: unknown,
  enforced: Readonly<Record<StoryCheckName, readonly string[]>> = ENFORCED_STORIES,
): StoryCheckMode {
  const own = ownMode(check, parameters);
  if (own === "off") return "off";
  const named = enforced[check].some((prefix) => storyId.startsWith(prefix));
  return named ? "enforce" : "report";
}

/**
 * What the story's own parameters say for a check: `off`, or nothing.
 */
function ownMode(check: StoryCheckName, parameters: unknown): "off" | null {
  if (typeof parameters !== "object" || parameters === null) return null;
  const all = Object.hasOwn(parameters, "storyChecks")
    ? Object.getOwnPropertyDescriptor(parameters, "storyChecks")?.value
    : undefined;
  if (typeof all !== "object" || all === null || !Object.hasOwn(all, check)) {
    return null;
  }
  const setting = Object.getOwnPropertyDescriptor(all, check)?.value;
  return setting === "off" ? "off" : null;
}

/**
 * The problems a run of stories collected in `report` mode, on the page for the run to read.
 */
export interface StoryCheckFinding {
  readonly check: StoryCheckName;
  readonly story: string;
  readonly problems: readonly string[];
}

/**
 * The findings kept on the page so far in `report` mode, for a run to read.
 */
export function collectedFindings(): readonly StoryCheckFinding[] {
  const kept: unknown = Reflect.get(globalThis, "__storyCheckFindings");
  return Array.isArray(kept) ? kept : [];
}

/**
 * Keeps a report of problems where a run reads it and prints it; returns nothing.
 */
function report(finding: StoryCheckFinding, print: (line: string) => void): void {
  const kept = [...collectedFindings(), finding];
  Reflect.set(globalThis, "__storyCheckFindings", kept);
  print(`[story check ${finding.check}] ${finding.story}: ${finding.problems.join("; ")}`);
}

/**
 * Prints a line where Vitest's browser run shows it: the page's console, read by name because the
 * run prints nothing else a story can write to.
 */
export function printToConsole(line: string): void {
  const page: unknown = Reflect.get(globalThis, "console");
  const warn = typeof page === "object" && page !== null ? Reflect.get(page, "warn") : undefined;
  if (typeof warn === "function") Reflect.apply(warn, page, [line]);
}

/**
 * Judges the problems one check found in one story: nothing for none, a thrown StoryCheckError in
 * `enforce` mode, a report in `report` mode and nothing in `off`.
 */
export function judge(
  check: StoryCheckName,
  storyId: string,
  parameters: unknown,
  problems: readonly string[],
  enforced: Readonly<Record<StoryCheckName, readonly string[]>> = ENFORCED_STORIES,
  print: (line: string) => void = printToConsole,
): void {
  if (problems.length === 0) return;
  const mode = modeOf(check, storyId, parameters, enforced);
  if (mode === "off") return;
  if (mode === "report") return report({ check, story: storyId, problems }, print);
  throw new StoryCheckError(`${check}: ${problems.join("; ")}`);
}

/**
 * Reads the page with `read` and judges what it finds. A check that cannot read the page fails the
 * story in `enforce` mode, with the error itself; in `report` mode the failure is a finding of its
 * own and the story goes on, so a check that is still being proven can never fail a story it does
 * not enforce. A story that turned the check `off` is not read.
 */
export function runCheck(
  check: StoryCheckName,
  storyId: string,
  parameters: unknown,
  read: () => readonly string[],
  enforced: Readonly<Record<StoryCheckName, readonly string[]>> = ENFORCED_STORIES,
  print: (line: string) => void = printToConsole,
): void {
  if (modeOf(check, storyId, parameters, enforced) === "off") return;
  let problems: readonly string[];
  try {
    problems = read();
  } catch (error) {
    // The failure is reported as a finding (and thrown in `enforce` mode), never dropped.
    if (modeOf(check, storyId, parameters, enforced) === "enforce") throw error;
    const words = error instanceof Error ? error.message : "an unknown error";
    problems = [`the check could not read the page: ${words.slice(0, 200)}`];
  }
  judge(check, storyId, parameters, problems, enforced, print);
}
