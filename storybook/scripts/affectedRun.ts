/**
 * @module
 * Reads the repository for the affected-stories mode (ADR-0632): the files a branch changed since
 * it left `origin/develop`, the import graph of the story files, the page's style sheet inputs, and
 * the answer of `affectedBy`. `deno task storybook:affected` prints it; `--affected` on
 * `storybook:pictures` and `storybook:test` uses it to choose the stories a run opens.
 *
 * A branch whose base cannot be found, a git that fails, or a graph that cannot be trusted answers
 * "all stories" with the reason, never an empty answer.
 */
import { relative } from "node:path";
import {
  fallbackWhenExpected,
  InvalidOperationError,
  isNotoriousError,
} from "../../packages/validation/errors.ts";
import { printError, printLine } from "../../tools/printing.ts";
import { workspaceTables } from "../configuration/workspaceResolver.ts";
import {
  crawlImports,
  folderOf,
  joinWithin,
  type Resolution,
  type Resolver,
} from "./affectedGraph.ts";
import {
  type Affected,
  affectedBy,
  type AffectedContext,
  type Change,
  globalFilesOf,
  graphDoubt,
  isStoryFile,
  isTailwindScanned,
} from "./affectedStories.ts";
import { baseCommit, baseKnownDifferences, KNOWN_DIFFERENCES_PATH } from "./baselineChanges.ts";
import { readKnownDifferences } from "./knownDifferences.ts";

/**
 * Files whose graph every story shares: Storybook's configuration, the page's style sheet and the
 * tools that draw and compare the pictures and run the plays.
 */
export const GLOBAL_ENTRIES: readonly string[] = [
  "storybook/configuration/main.ts",
  "storybook/configuration/preview.tsx",
  "storybook/scripts/pageStyles.ts",
  "storybook/scripts/screenshots.ts",
  "storybook/scripts/interactionTests.ts",
];

/**
 * Runs git at `root` and answers its output.
 */
async function git(root: URL, args: readonly string[]): Promise<string> {
  const output = await new Deno.Command("git", {
    args: [...args],
    cwd: root,
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!output.success) {
    const said = new TextDecoder().decode(output.stderr).trim().slice(0, 200);
    throw new InvalidOperationError({
      message: `git ${args[0]} failed: ${said}`,
    });
  }
  return new TextDecoder().decode(output.stdout);
}

/**
 * Reads `git diff --name-status -z` output as changes. A rename or a copy is the new path added and
 * the old path deleted; a type change is a modification; anything git lists that is not understood
 * is refused by throwing, which the caller answers as all stories.
 */
export function parseNameStatus(output: string): Change[] {
  // The output is a status, then one path (two for a rename or a copy), each ended by a NUL.
  const tokens = output.split("\0");
  const changes: Change[] = [];
  let at = 0;
  while (at < tokens.length) {
    const status = tokens[at++] ?? "";
    if (status === "") continue;
    const letter = status[0];
    if (letter === "R" || letter === "C") {
      const from = tokens[at++] ?? "";
      const to = tokens[at++] ?? "";
      changes.push({ path: to, status: "added" });
      if (letter === "R") changes.push({ path: from, status: "deleted" });
    } else if (
      letter === "A" || letter === "M" || letter === "T" || letter === "D"
    ) {
      const path = tokens[at++] ?? "";
      changes.push({
        path,
        status: letter === "A" ? "added" : letter === "D" ? "deleted" : "modified",
      });
    } else {
      throw new InvalidOperationError({
        message: `git listed a change of kind ${JSON.stringify(status.slice(0, 8))}`,
      });
    }
  }
  return changes;
}

/**
 * What changed since `base`: the tracked files that differ in the working tree, and the files not
 * yet added to git.
 */
export async function changesSince(root: URL, base: string): Promise<Change[]> {
  const tracked = parseNameStatus(
    await git(root, ["diff", "--name-status", "-z", "-M", base, "--"]),
  );
  const untracked = (await git(root, ["ls-files", "--others", "--exclude-standard", "-z"]))
    .split("\0").filter((path) => path !== "");
  const paths = new Set(tracked.map((change) => change.path));
  return [
    ...tracked,
    ...untracked.filter((path) => !paths.has(path)).map((path) => ({
      path,
      status: "added" as const,
    })),
  ];
}

/**
 * The resolver for the repository's workspace: relative paths, the `@notorious/` packages by their
 * exports, and the root import map's names.
 */
export function repositoryResolver(
  imports: Readonly<Record<string, string>>,
  members: ReadonlyMap<string, string>,
): Resolver {
  return (specifier, from): Resolution => {
    if (specifier.startsWith(".")) {
      const path = joinWithin(folderOf(from), specifier);
      return path === undefined ? { kind: "unresolved" } : { kind: "file", path };
    }
    if (specifier.startsWith("/") || specifier.startsWith("\\")) {
      return { kind: "unresolved" };
    }
    const member = members.get(specifier);
    if (member !== undefined) return { kind: "file", path: member };
    if (specifier.startsWith("@notorious/")) return { kind: "unresolved" };
    const mapped = Object.hasOwn(imports, specifier) ? imports[specifier] : undefined;
    if (mapped !== undefined) {
      const path = mapped.startsWith("./") ? joinWithin("", mapped) : undefined;
      return path === undefined ? { kind: "external" } : { kind: "file", path };
    }
    return specifier.startsWith("#") ? { kind: "unresolved" } : { kind: "external" };
  };
}

/**
 * The tokens of a source that can be a Tailwind class: split where a quote or a space ends a
 * word, keeping the ones with a hyphen, a colon, a slash or a bracket (a plain word is a variable
 * as often as a class, and the plain classes are all used elsewhere).
 */
export function classTokens(source: string): Set<string> {
  const tokens = new Set<string>();
  for (const token of source.split(/[\s"'`]+/)) {
    if (token.length >= 2 && token.length <= 200 && /[-:/[]/.test(token)) {
      tokens.add(token);
    }
  }
  return tokens;
}

/**
 * The files git lists under the folders Tailwind scans, tracked or not yet added.
 */
async function scannedFiles(root: URL): Promise<string[]> {
  const listed = await git(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    "packages/ui/src",
    "packages/app/src",
    "packages/plugin-*/src",
  ]);
  return listed.split("\0").filter((path) => path !== "" && isTailwindScanned(path));
}

/**
 * A file's text now, or empty when it is gone.
 */
async function textNow(root: URL, path: string): Promise<string> {
  try {
    return await Deno.readTextFile(new URL(path, root));
  } catch (error) {
    return fallbackWhenExpected(error, "", Deno.errors.NotFound);
  }
}

/**
 * A file's text at `base`, or empty when it did not exist there.
 */
async function textAt(root: URL, base: string, path: string): Promise<string> {
  try {
    return await git(root, ["show", `${base}:${path}`]);
  } catch (error) {
    // A file that did not exist at the base is empty there.
    return fallbackWhenExpected(error, "", InvalidOperationError);
  }
}

/**
 * Builds the test of whether a changed, scanned file may change the page's style sheet: it does
 * when it added or removed a class-like token that no unchanged scanned file holds.
 */
export async function styleSheetTest(
  root: URL,
  base: string,
  changes: readonly Change[],
): Promise<(path: string) => boolean> {
  const changed = new Set(changes.map((change) => change.path));
  const scanned = changes.filter((change) => isTailwindScanned(change.path));
  if (scanned.length === 0) return () => false;
  const others = new Set<string>();
  for (const path of await scannedFiles(root)) {
    if (changed.has(path)) continue;
    for (const token of classTokens(await textNow(root, path))) {
      others.add(token);
    }
  }
  const verdicts = new Map<string, boolean>();
  for (const change of scanned) {
    const before = classTokens(await textAt(root, base, change.path));
    const after = classTokens(await textNow(root, change.path));
    const different = [...before].filter((token) => !after.has(token)).concat(
      [...after].filter((token) => !before.has(token)),
    );
    verdicts.set(change.path, different.some((token) => !others.has(token)));
  }
  return (path) => verdicts.get(path) ?? true;
}

/**
 * What of a parsed `deno.json` the build can read: every field, and of its `tasks` table only the
 * `storybook:` tasks, since those run the page style sheet and the build itself. Undefined when the
 * text is not a JSON object.
 */
export function readableByBuild(text: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    return JSON.stringify(
      Object.entries(parsed).map(([key, value]) => {
        if (key !== "tasks" || typeof value !== "object" || value === null) return [key, value];
        return [key, Object.entries(value).filter(([name]) => name.startsWith("storybook:"))];
      }),
    );
  } catch (error) {
    return fallbackWhenExpected(error, undefined, SyntaxError);
  }
}

/**
 * Builds the test of whether a changed file differs from its base only in a part the build does not
 * read: the root `deno.json` with the tasks that are not Storybook's taken out of both sides.
 */
export async function unreadFieldsTest(
  root: URL,
  base: string,
  changes: readonly Change[],
): Promise<(path: string) => boolean> {
  const verdicts = new Map<string, boolean>();
  for (const change of changes) {
    if (change.path !== "deno.json" || change.status !== "modified") continue;
    const before = readableByBuild(await textAt(root, base, change.path));
    const after = readableByBuild(await textNow(root, change.path));
    verdicts.set(change.path, before !== undefined && before === after);
  }
  return (path) => verdicts.get(path) ?? false;
}

/**
 * The picture names whose entry in the list of known differences changed since `base`, or
 * undefined when the list cannot be read at either end or its `seeding` switch changed.
 */
export async function knownDifferenceNames(
  root: URL,
  base: string,
): Promise<string[] | undefined> {
  const now = readKnownDifferences(await textNow(root, KNOWN_DIFFERENCES_PATH));
  const before = await baseKnownDifferences(root, base);
  if (before === undefined || before.seeding !== now.seeding) return undefined;
  const names = new Set([
    ...Object.keys(before.pictures),
    ...Object.keys(now.pictures),
  ]);
  return [...names].filter((name) => before.pictures[name] !== now.pictures[name]).sort();
}

/**
 * The story files of the tree: tracked or not yet added.
 */
export async function storyFilesOf(root: URL): Promise<string[]> {
  const listed = await git(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    "packages/*/stories/*.stories.tsx",
    "tools/devFeedback/stories/*.stories.tsx",
  ]);
  return listed.split("\0").filter((path) => isStoryFile(path)).sort();
}

/**
 * Reads the root `deno.json` and each workspace member's, into the resolver's two tables.
 */
async function workspaceOf(root: URL): Promise<Resolver> {
  // A file that is missing or is not JSON reads as nothing; the tables then hold no entry for it.
  const read = async (path: string): Promise<unknown> => {
    try {
      return JSON.parse(await Deno.readTextFile(new URL(path, root)));
    } catch (error) {
      return fallbackWhenExpected(
        error,
        undefined,
        Deno.errors.NotFound,
        SyntaxError,
      );
    }
  };
  const rootConfig = await read("deno.json");
  const members: Record<string, unknown> = {};
  const listed = typeof rootConfig === "object" && rootConfig !== null
    ? Reflect.get(rootConfig, "workspace")
    : undefined;
  for (const member of Array.isArray(listed) ? listed : []) {
    if (typeof member === "string") {
      members[member.replace(/^\.\//, "")] = await read(
        `${member.replace(/^\.\//, "")}/deno.json`,
      );
    }
  }
  const base = "/repository/";
  const tables = workspaceTables(
    base,
    rootConfig,
    (folder) => members[folder.slice(base.length)],
  );
  const files = new Map(
    [...tables.members].map(([name, file]) => [name, file.slice(base.length)]),
  );
  const imports = typeof rootConfig === "object" && rootConfig !== null
    ? Reflect.get(rootConfig, "imports")
    : undefined;
  const mapped: Record<string, string> = {};
  if (typeof imports === "object" && imports !== null) {
    for (const [key, value] of Object.entries(imports)) {
      if (typeof value === "string") mapped[key] = value;
    }
  }
  return repositoryResolver(mapped, files);
}

/**
 * The context of the tree under `root` for the changes since `base`.
 */
export async function loadContext(
  root: URL,
  base: string,
  changes: readonly Change[],
): Promise<AffectedContext> {
  const storyFiles = await storyFilesOf(root);
  const resolve = await workspaceOf(root);
  const read = async (path: string) => {
    try {
      return await Deno.readTextFile(new URL(path, root));
    } catch (error) {
      return fallbackWhenExpected(error, undefined, Deno.errors.NotFound);
    }
  };
  const graph = await crawlImports(
    [...storyFiles, ...GLOBAL_ENTRIES],
    resolve,
    read,
  );
  return {
    graph,
    storyFiles,
    globalFiles: globalFilesOf(graph, GLOBAL_ENTRIES),
    knownDifferenceNames: await knownDifferenceNames(root, base),
    styleSheetMayChange: await styleSheetTest(root, base, changes),
    onlyUnreadFieldsChanged: await unreadFieldsTest(root, base, changes),
  };
}

/**
 * What the branch under `root` can alter: the stories affected by what changed since `base` (the
 * merge base with `origin/develop` when none is named), or all of them with the reason. Any failure
 * to read the repository is a reason for all of them.
 */
export async function affectedSince(
  root: URL,
  base?: string,
): Promise<Affected & { base: string }> {
  let named = base ?? "";
  try {
    if (named === "") named = await baseCommit(root);
    const changes = await changesSince(root, named);
    const context = await loadContext(root, named, changes);
    const doubt = graphDoubt(context);
    if (doubt !== undefined) {
      return { mode: "full", reason: doubt, base: named };
    }
    return { ...affectedBy(changes, context), base: named };
  } catch (error) {
    // A failure to read the repository is a typed one; anything else is a bug and is passed on.
    if (!isNotoriousError(error)) throw error;
    const said = error.message;
    return {
      mode: "full",
      reason: `the change could not be read (${said.slice(0, 160)})`,
      base: named,
    };
  }
}

/**
 * The words that say what an answer is, one line each.
 */
export function describeAffected(answer: Affected): string[] {
  if (answer.mode === "full") {
    return [`affected: all stories (${answer.reason})`];
  }
  return [
    `affected: ${answer.storyFiles.length} story files and ${answer.pictureStoryIds.length} ` +
    `stories named by baselines`,
    ...answer.lines.map((line) => `  ${line}`),
  ];
}

if (import.meta.main) {
  const root = new URL("../../", import.meta.url);
  const named = Deno.args.find((arg) => arg.startsWith("--base="))?.slice(
    "--base=".length,
  );
  const started = performance.now();
  const answer = await affectedSince(root, named === "" ? undefined : named);
  for (const line of describeAffected(answer)) printLine(line);
  if (answer.mode === "stories" && Deno.args.includes("--files")) {
    for (const file of answer.storyFiles) printLine(relative("", file));
  }
  printError(
    `read in ${Math.round(performance.now() - started)} ms against ${answer.base.slice(0, 12)}`,
  );
}
