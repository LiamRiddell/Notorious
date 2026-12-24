/**
 * @module
 * The files of the screenshot gate: which stories a run captures, the picture names a build
 * should have, the pictures and baselines left from stories that no longer exist (#1323), and
 * when a run with `--update` writes a picture as its baseline (#1322). Everything here but
 * `folderFileNames` and `prunePictures` is pure, so the rules are tested without a browser.
 */
import { isStoryId } from "./storyPages.ts";
import { type ChunkSelection, parseChunk } from "./pictureChunks.ts";
import { parseTimeLimit } from "./timeLimit.ts";
import { STORY_THEMES, type StoryTheme } from "../configuration/theme.ts";
import { fallbackWhenExpected } from "../../packages/validation/errors.ts";
import { type AffectedRequest, parseAffected } from "./affectedRequest.ts";

/**
 * What a picture's file name says: its story, its theme and whether forced colors were
 * emulated (`<story-id>.<theme>.png` or `<story-id>.<theme>.forced.png`).
 */
export interface PictureName {
  readonly id: string;
  readonly theme: StoryTheme;
  readonly forced: boolean;
}

/**
 * The longest file name read as a picture's: the longest story id with its theme and suffix.
 */
const MAX_PICTURE_NAME_LENGTH = 240;

/**
 * Reads a picture's file name, or answers undefined for a name the screenshots never write: no
 * story id, another theme, another extension or a different case.
 */
export function parsePictureName(name: string): PictureName | undefined {
  if (name.length > MAX_PICTURE_NAME_LENGTH) return undefined;
  const match = /^(.+)\.(light|dark)(\.forced)?\.png$/.exec(name);
  if (match === null) return undefined;
  const [, id, themeName, forced] = match;
  const theme = STORY_THEMES.find((each) => each === themeName);
  if (!isStoryId(id) || theme === undefined) return undefined;
  return { id, theme, forced: forced !== undefined };
}

/**
 * Every picture name a full run of a build writes: each story in both themes, and each story
 * tagged for it again with forced colors.
 */
export function expectedPictureNames(
  ids: readonly string[],
  forcedIds: readonly string[],
): Set<string> {
  const names = new Set<string>();
  for (const theme of STORY_THEMES) {
    for (const id of ids) if (isStoryId(id)) names.add(`${id}.${theme}.png`);
    for (const id of forcedIds) {
      if (isStoryId(id)) names.add(`${id}.${theme}.forced.png`);
    }
  }
  return names;
}

/**
 * The files of a folder of pictures sorted by what a full run does with them: `stale` pictures
 * belong to no story of the build (a story renamed, split or removed) and are deleted, and
 * `foreign` files end in `.png` but are not named the way a picture is, so they are listed and
 * left alone. Pictures of current stories and files that are not PNGs are neither.
 */
export interface FolderSort {
  readonly stale: readonly string[];
  readonly foreign: readonly string[];
}

/**
 * Sorts a folder's file names against the picture names the build expects, in name order.
 */
export function sortPictures(
  names: readonly string[],
  expected: ReadonlySet<string>,
): FolderSort {
  const stale: string[] = [];
  const foreign: string[] = [];
  for (const name of [...names].sort()) {
    if (expected.has(name)) continue;
    if (parsePictureName(name) !== undefined) stale.push(name);
    else if (name.toLowerCase().endsWith(".png")) foreign.push(name);
  }
  return { stale, foreign };
}

/**
 * The stories a run captures: every one with no filters, or those whose id starts with one of
 * them (`canvas-` for the Canvas stories, a whole id for one story). A filter is compared as it
 * is typed, so `Canvas-` matches nothing.
 */
export function selectStories(
  ids: readonly string[],
  filters: readonly string[],
): string[] {
  const starts = filters.filter((filter) => filter.length > 0);
  if (starts.length === 0) return [...ids];
  return ids.filter((id) => starts.some((start) => id.startsWith(start)));
}

/**
 * How a run was asked for on the command line: the story filters, whether pictures become
 * baselines (`--update`), whether the browser is shown (`--headed`), the share of the stories
 * to compare (`--chunk=2/8`), whether the build must match the source (`--check-build`) and the
 * seconds after which no story is opened (`--time-limit=600`) and whether the stories of held kinds
 * are compared too (`--held`). `--fail-on-tiles` counts a tile over the limit as a difference in a
 * picture inside the share, which a run otherwise only names (ADR-0701). `--affected` limits the run
 * to the stories a change can alter (affectedStories.ts); it names the base the change is read
 * against, or undefined for the merge base with `origin/develop`.
 */
export interface RunOptions {
  readonly filters: readonly string[];
  readonly update: boolean;
  readonly headed: boolean;
  readonly chunk: ChunkSelection | null;
  readonly checkBuild: boolean;
  readonly timeLimit: number | null;
  readonly includeHeld: boolean;
  readonly failOnTiles: boolean;
  readonly affected: AffectedRequest | null;
}

/**
 * Reads the command line of `deno task storybook:screenshots`. Anything else that starts with
 * `--` is refused, so a mistyped `--updat` never runs as a filter or as a plain run.
 */
export function runOptions(args: readonly string[]): RunOptions | string {
  const filters: string[] = [];
  let update = false;
  let headed = false;
  let checkBuild = false;
  let timeLimit: number | null = null;
  let includeHeld = false;
  let failOnTiles = false;
  let chunk: ChunkSelection | null = null;
  let affected: AffectedRequest | null = null;
  // Each option is read whole; a value that is not valid is answered with why, never guessed at.
  for (const arg of args) {
    if (arg === "--update") update = true;
    else if (arg === "--headed") headed = true;
    else if (arg === "--check-build") checkBuild = true;
    else if (arg === "--held") includeHeld = true;
    else if (arg === "--fail-on-tiles") failOnTiles = true;
    else if (arg === "--affected" || arg.startsWith("--affected=")) {
      const parsed = parseAffected(arg);
      if (typeof parsed === "string") return parsed;
      affected = parsed;
    } else if (arg.startsWith("--time-limit=")) {
      const parsed = parseTimeLimit(arg.slice("--time-limit=".length));
      if (typeof parsed === "string") return parsed;
      timeLimit = parsed;
    } else if (arg.startsWith("--chunk=")) {
      const parsed = parseChunk(arg.slice("--chunk=".length));
      if (typeof parsed === "string") return parsed;
      chunk = parsed;
    } else if (arg.startsWith("--")) {
      return `unknown option ${JSON.stringify(arg.slice(0, 80))}`;
    } else filters.push(arg);
  }
  // A chunk is a share of the stories, so a baseline written from it would be a partial refresh.
  if (chunk !== null && update) {
    return "--chunk compares only; it cannot be used with --update";
  }
  // A run the limit cuts short would refresh only the baselines it reached.
  if (timeLimit !== null && update) {
    return "--time-limit compares only; it cannot be used with --update";
  }
  // Only the stories a change can alter are opened, so a baseline written from it would be partial.
  if (affected !== null && update) {
    return "--affected compares only; it cannot be used with --update";
  }
  return {
    filters,
    update,
    headed,
    chunk,
    checkBuild,
    timeLimit,
    includeHeld,
    failOnTiles,
    affected,
  };
}

/**
 * Whether a run with `--update` writes a picture as its baseline. Only a story that passed
 * gives one. A picture that matches its baseline is never written, so a refresh changes only
 * the files whose look changed; one that differs, or whose baseline cannot be read, replaces
 * it; and a picture with no baseline gets one only in a run limited by filters, so a full run
 * refreshes the committed set without adding every story to it.
 */
export function writesBaseline(
  passed: boolean,
  comparison: "matches" | "differs" | "missing",
  filtered: boolean,
): boolean {
  if (!passed || comparison === "matches") return false;
  return comparison === "differs" || filtered;
}

/**
 * The file names directly in a folder, in name order; a folder that does not exist has none.
 * Folders and links inside it are left out.
 */
export async function folderFileNames(folder: URL): Promise<string[]> {
  const names: string[] = [];
  try {
    for await (const entry of Deno.readDir(folder)) {
      if (entry.isFile) names.push(entry.name);
    }
  } catch (error) {
    return fallbackWhenExpected(error, [], Deno.errors.NotFound);
  }
  return names.sort();
}

/**
 * Deletes the stale pictures of a folder and answers the sort it acted on. A picture that is
 * already gone (another run removed it) counts as deleted.
 */
export async function prunePictures(
  folder: URL,
  expected: ReadonlySet<string>,
): Promise<FolderSort> {
  const sort = sortPictures(await folderFileNames(folder), expected);
  for (const name of sort.stale) {
    await Deno.remove(new URL(name, folder)).catch((error) =>
      fallbackWhenExpected(error, undefined, Deno.errors.NotFound)
    );
  }
  return sort;
}
