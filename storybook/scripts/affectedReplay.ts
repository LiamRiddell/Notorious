/**
 * @module
 * Replays the last commits of the current branch through the affected-stories decision (ADR-0632),
 * so the saving can be read again: for each commit, whether it needs no story, a subset or every
 * story, and what share of the pictures the whole sample would open against the full run for each.
 *
 * Usage: `deno task storybook:affected-replay [--commits=60]`. It reads the build's `index.json`
 * (run `deno task storybook:build` first) and git; it opens no browser and writes nothing.
 */
import { printLine } from "../../tools/printing.ts";
import {
  affectedBy,
  affectedStoryIds,
  idsOfStoryFiles,
  isTailwindScanned,
  listedStoryIds,
} from "./affectedStories.ts";
import { classTokens, loadContext, parseNameStatus } from "./affectedRun.ts";

const ROOT = new URL("../../", import.meta.url);
const DEFAULT_COMMITS = 60;
const MAXIMUM_COMMITS = 500;

/**
 * Runs git in the repository and answers its output.
 */
async function git(...args: string[]): Promise<string> {
  const output = await new Deno.Command("git", {
    args,
    cwd: ROOT,
    stdout: "piped",
    stderr: "piped",
  }).output();
  return new TextDecoder().decode(output.stdout);
}

/**
 * How many commits the command line asks for: `--commits=<n>`, between 1 and 500.
 */
export function commitsAsked(args: readonly string[]): number {
  const given = args.find((arg) => arg.startsWith("--commits="))?.slice("--commits=".length);
  const count = Number(given);
  if (given === undefined || given.trim() === "" || !Number.isInteger(count)) {
    return DEFAULT_COMMITS;
  }
  return Math.min(Math.max(count, 1), MAXIMUM_COMMITS);
}

/**
 * The median and the percentile of sorted counts, 0 for none.
 */
function percentile(sorted: readonly number[], share: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
}

/**
 * Whether a commit changed the class-like words of a scanned file, which is how the replay reads
 * "the page style sheet may change" without the tree of that commit.
 */
async function classesChanged(commit: string, path: string): Promise<boolean> {
  const before = classTokens(await git("show", `${commit}^:${path}`));
  const after = classTokens(await git("show", `${commit}:${path}`));
  return [...before].some((token) => !after.has(token)) ||
    [...after].some((token) => !before.has(token));
}

if (import.meta.main) {
  const index: unknown = JSON.parse(
    await Deno.readTextFile(new URL("dist/storybook/static/index.json", ROOT)),
  );
  const commits =
    (await git("log", "--first-parent", `-${commitsAsked(Deno.args)}`, "--format=%H", "HEAD~1"))
      .split("\n").filter((line) => line !== "");
  const context = await loadContext(ROOT, "HEAD", []);
  const stories = listedStoryIds(index).size;
  let full = 0;
  let none = 0;
  let unmatched = 0;
  const subsets: number[] = [];
  for (const commit of commits) {
    // The changes of one commit, and for each scanned file whether its class words moved.
    const changes = parseNameStatus(
      await git("diff-tree", "-r", "--name-status", "-z", "-M", "--no-commit-id", commit),
    );
    const moved = new Map<string, boolean>();
    for (const change of changes.filter((each) => isTailwindScanned(each.path))) {
      moved.set(change.path, await classesChanged(commit, change.path));
    }
    const answer = affectedBy(changes, {
      ...context,
      knownDifferenceNames: [],
      styleSheetMayChange: (path) => moved.get(path) ?? true,
      onlyUnreadFieldsChanged: (path) => path === "deno.json",
    });
    if (answer.mode === "full") {
      full++;
      continue;
    }
    // A commit's story file may be gone from the build being read (deleted or renamed since), so the
    // replay counts the stories that still exist; a live run answers every story for such a file.
    const listed = listedStoryIds(index);
    const wanted = new Set([
      ...idsOfStoryFiles(index, new Set(answer.storyFiles)),
      ...answer.pictureStoryIds.filter((id) => listed.has(id)),
    ]);
    if (!("ids" in affectedStoryIds(index, answer))) unmatched++;
    if (wanted.size === 0) none++;
    else subsets.push(wanted.size);
  }
  subsets.sort((left, right) => left - right);
  const opened = full * stories + subsets.reduce((sum, count) => sum + count, 0);
  printLine(`commits replayed: ${commits.length}; stories in the build: ${stories}`);
  printLine(`commits that name a story file or picture the current build lacks: ${unmatched}`);
  printLine(`no story: ${none}; a subset: ${subsets.length}; every story: ${full}`);
  printLine(
    `subset sizes: median ${percentile(subsets, 0.5)}, p90 ${percentile(subsets, 0.9)}, ` +
      `max ${subsets.at(-1) ?? 0}, mean ${
        Math.round(subsets.reduce((sum, count) => sum + count, 0) / Math.max(1, subsets.length))
      }`,
  );
  printLine(
    `pictures opened against the full run: ${
      Math.round((100 * opened) / Math.max(1, commits.length * stories))
    } percent`,
  );
}
