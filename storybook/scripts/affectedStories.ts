/**
 * @module
 * Which stories a change can alter (ADR-0632): from the files a branch changed, the story files
 * whose pictures or plays can differ, or the answer "all of them" with the reason. `--affected` on
 * `storybook:pictures` and `storybook:test` runs only the first kind of answer; the merge gate
 * keeps running every story.
 *
 * The rule is conservative: a change is traced through the import graph of the story files
 * (`affectedGraph.ts`), and anything the graph cannot account for answers "all of them" and says
 * why. Nothing here loosens a comparison; it only chooses which stories a run opens.
 *
 * ```mermaid
 * flowchart TD
 *   CHANGE["a changed file"] --> VALID{"a path inside the repository?"}
 *   VALID -->|no| FULL["all stories"]
 *   VALID -->|yes| GLOBAL{"loaded by the preview, the page styles or the compare tool?"}
 *   GLOBAL -->|yes| FULL
 *   GLOBAL -->|no| GRAPH{"in a story's import graph?"}
 *   GRAPH -->|yes| STORIES["the stories that load it"]
 *   GRAPH -->|no| READ{"read by the build?"}
 *   READ -->|"no"| NONE["no story"]
 *   READ -->|"a baseline"| ONE["that picture's story"]
 *   READ -->|"anything else"| FULL
 * ```
 */
import { BUILD_INPUTS } from "./buildStamp.ts";
import { closureOf, entriesReaching, type ImportGraph, isCodeFile } from "./affectedGraph.ts";
import { parsePictureName } from "./screenshotFiles.ts";

/**
 * One file a branch changed, as a path from the repository root with forward slashes.
 */
export interface Change {
  readonly path: string;
  readonly status: "added" | "modified" | "deleted";
}

/**
 * What the decision needs to know about the tree.
 */
export interface AffectedContext {
  /**
   * The graph crawled from every story file and from the global files below.
   */
  readonly graph: ImportGraph;
  /**
   * Every story file of the tree.
   */
  readonly storyFiles: readonly string[];
  /**
   * The files that every story depends on: what the preview, the page's style sheet and the
   * compare tools load. A change to one is a change to all.
   */
  readonly globalFiles: ReadonlySet<string>;
  /**
   * The pictures whose entry in the list of known differences changed, or undefined when the list
   * changed in a way that cannot be read as names (so the answer is all stories).
   */
  readonly knownDifferenceNames: readonly string[] | undefined;
  /**
   * Whether a change to a file of the folders Tailwind scans can change the page's style sheet: a
   * class name that no other scanned file holds appeared or went away.
   */
  readonly styleSheetMayChange: (path: string) => boolean;
  /**
   * Whether a JSON file differs from its base only where the build does not read it: in the root
   * `deno.json`, the `tasks` table.
   */
  readonly onlyUnreadFieldsChanged: (path: string) => boolean;
}

/**
 * The answer: every story, or the story files (and the pictures named by baselines) affected.
 */
export type Affected =
  | { readonly mode: "full"; readonly reason: string }
  | {
    readonly mode: "stories";
    readonly storyFiles: readonly string[];
    readonly pictureStoryIds: readonly string[];
    readonly lines: readonly string[];
  };

/**
 * What one changed file means.
 */
type Effect =
  | { readonly kind: "full"; readonly why: string }
  | { readonly kind: "none"; readonly why: string }
  | {
    readonly kind: "stories";
    readonly files: readonly string[];
    readonly why: string;
  }
  | {
    readonly kind: "pictures";
    readonly ids: readonly string[];
    readonly why: string;
  };

/**
 * The folders Tailwind scans for class names (`tools/tailwindPage.ts`).
 */
export function isTailwindScanned(path: string): boolean {
  return /^packages\/(ui|app|plugin-[^/]+)\/src\//.test(path);
}

/**
 * Whether a path is a story file the build lists.
 */
export function isStoryFile(path: string): boolean {
  return /^(packages\/[^/]+|tools\/devFeedback)\/stories\/[^/]+\.stories\.tsx$/
    .test(path);
}

/**
 * Whether a repository path is one the build reads (`BUILD_INPUTS`), which also covers what the
 * story tests read, since both load the same sources.
 */
export function readByBuild(path: string): boolean {
  const included = BUILD_INPUTS.filter((entry) => !entry.startsWith(":"));
  const excluded = BUILD_INPUTS.filter((entry) => entry.startsWith(":(exclude)")).map((entry) =>
    entry.slice(":(exclude)".length)
  );
  const inside = (entry: string) => path === entry || path.startsWith(`${entry}/`);
  return included.some(inside) && !excluded.some(inside);
}

/**
 * Why a path cannot be read as a file of the repository, or undefined when it can: it is
 * empty, absolute, climbs out of the repository, holds a backslash, a NUL, a drive letter or a
 * control character.
 */
export function pathRefusal(path: string): string | undefined {
  if (path === "" || path.length > 1000) return "an empty or very long path";
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path)) {
    return "an absolute path";
  }
  if (path.includes("\\") || path.includes("\0")) {
    return "a path with a backslash or a NUL";
  }
  if ([...path].some((character) => character.charCodeAt(0) < 32)) {
    return "a path with a control character";
  }
  if (
    path.split("/").some((part) => part === ".." || part === "." || part === "")
  ) {
    return "a path that leaves the repository or is not clean";
  }
  return undefined;
}

/**
 * What one changed file means for the stories.
 */
function effectOf(
  change: Change,
  context: AffectedContext,
  reaching: Map<string, Set<string>>,
): Effect {
  const { path } = change;
  const refusal = pathRefusal(path);
  if (refusal !== undefined) {
    return { kind: "full", why: `${path.slice(0, 80)}: ${refusal}` };
  }
  // A story file that is gone, or moved, takes its pictures with it: that is a full run's to judge.
  if (change.status === "deleted" && isStoryFile(path)) {
    return { kind: "full", why: `${path}: a story file was removed or moved` };
  }
  if (path.startsWith("storybook/baselines/")) return baselineEffect(path);
  if (path.startsWith("storybook/screenshots/")) {
    return {
      kind: "none",
      why: `${path}: a picture a run wrote, not committed`,
    };
  }
  if (path === "storybook/retakes.json") {
    return {
      kind: "none",
      why: `${path}: the log of retakes is read by a test only`,
    };
  }
  if (path === "storybook/knownDifferences.json") return knownEffect(context);
  if (context.globalFiles.has(path)) {
    return {
      kind: "full",
      why: `${path}: loaded by the preview, the page styles or the compare tool`,
    };
  }
  const owners = reaching.get(path);
  if (owners !== undefined && change.status !== "deleted") {
    return {
      kind: "stories",
      files: [...owners].sort(),
      why: `${path}: ${owners.size} story ${owners.size === 1 ? "file loads" : "files load"} it`,
    };
  }
  return unreachedEffect(change, context);
}

/**
 * What a changed baseline means: its story is compared again; a file that is not a picture of a
 * story means a full run.
 */
function baselineEffect(path: string): Effect {
  const name = parsePictureName(path.slice("storybook/baselines/".length));
  if (
    name === undefined ||
    path.slice("storybook/baselines/".length).includes("/")
  ) {
    return { kind: "full", why: `${path}: not the picture of a story` };
  }
  return {
    kind: "pictures",
    ids: [name.id],
    why: `${path}: the baseline of ${name.id}`,
  };
}

/**
 * What a change to the list of known differences means: the pictures whose entry changed.
 */
function knownEffect(context: AffectedContext): Effect {
  const names = context.knownDifferenceNames;
  if (names === undefined) {
    return {
      kind: "full",
      why: "storybook/knownDifferences.json: its change cannot be read as picture names",
    };
  }
  const ids = names.map((name) => parsePictureName(name)?.id).filter((id) => id !== undefined);
  if (ids.length !== names.length) {
    return {
      kind: "full",
      why: "storybook/knownDifferences.json: an entry is not a picture name",
    };
  }
  return {
    kind: "pictures",
    ids,
    why: `storybook/knownDifferences.json: ${names.length} picture ${
      names.length === 1 ? "entry" : "entries"
    } changed`,
  };
}

/**
 * What a file means that no story loads and the preview does not load.
 */
function unreachedEffect(change: Change, context: AffectedContext): Effect {
  const { path } = change;
  if (isTailwindScanned(path) && context.styleSheetMayChange(path)) {
    return {
      kind: "full",
      why: `${path}: a class name changed, so the page's style sheet may change`,
    };
  }
  if (!readByBuild(path)) {
    return {
      kind: "none",
      why: `${path}: the build and the story tests do not read it`,
    };
  }
  if (context.onlyUnreadFieldsChanged(path)) {
    return { kind: "none", why: `${path}: only a part the build does not read changed` };
  }
  // A test's own files (fixtures, helpers) are loaded by tests, and by a story only through an import.
  if (path.includes("/tests/")) {
    return { kind: "none", why: `${path}: a test file no story imports` };
  }
  // The few files outside packages/ and storybook/ that the build reads (the page's style sheet is
  // made from them) are not told apart by imports: any change to one is a change to all.
  if (!path.startsWith("packages/") && !path.startsWith("storybook/")) {
    return {
      kind: "full",
      why: `${path}: read by the build outside the packages and Storybook`,
    };
  }
  if (change.status === "deleted" && isCodeFile(path)) {
    // Whatever loaded it changed in the same branch (and is traced), or the build fails by name.
    return {
      kind: "none",
      why: `${path}: a removed module; the files that loaded it are in the change`,
    };
  }
  if (isCodeFile(path)) {
    return {
      kind: "none",
      why: `${path}: no story, and none of the preview, imports it`,
    };
  }
  if (path.endsWith(".md")) {
    return { kind: "none", why: `${path}: text no story loads` };
  }
  return {
    kind: "full",
    why: `${path}: read by the build and not by any import, so every story may use it`,
  };
}

/**
 * The stories one branch's changes can alter, or "all" with the reason. An empty list of changes
 * affects no story.
 */
export function affectedBy(
  changes: readonly Change[],
  context: AffectedContext,
): Affected {
  const reaching = entriesReaching(context.graph, context.storyFiles);
  const files = new Set<string>();
  const ids = new Set<string>();
  const lines: string[] = [];
  for (
    const change of [...changes].sort((left, right) => left.path.localeCompare(right.path))
  ) {
    const effect = effectOf(change, context, reaching);
    if (effect.kind === "full") return { mode: "full", reason: effect.why };
    lines.push(effect.why);
    if (effect.kind === "stories") {
      for (const file of effect.files) files.add(file);
    }
    if (effect.kind === "pictures") {
      for (const id of effect.ids) ids.add(id);
    }
  }
  return {
    mode: "stories",
    storyFiles: [...files].sort(),
    pictureStoryIds: [...ids].sort(),
    lines,
  };
}

/**
 * Why the graph cannot be trusted, or undefined when it can: among the files the stories load, one
 * with an import it cannot follow (a computed import or a glob), or a local specifier that
 * resolves to no file. The same in a file only the tools load does not matter here, since a change
 * to such a file is a full run already. A file imported and not found is a generated file or a
 * build error; the build says so by name.
 */
export function graphDoubt(context: AffectedContext): string | undefined {
  const { graph } = context;
  const loaded = closureOf(graph, context.storyFiles);
  const opaque = [...graph.opaque].filter((path) => loaded.has(path)).sort()[0];
  if (opaque !== undefined) {
    return `${opaque}: an import the graph cannot follow (a computed import or a glob)`;
  }
  const unresolved = graph.unresolved.find((line) =>
    loaded.has(line.slice(0, line.indexOf(" -> ")))
  );
  return unresolved === undefined ? undefined : `${unresolved}: an import that resolves to no file`;
}

/**
 * The ids of the stories a build lists whose story file is in `files`, read from the build's
 * `index.json` (each entry names its file as `importPath`, relative to Storybook's configuration
 * folder: `../packages/app/stories/a.stories.tsx`).
 */
export function idsOfStoryFiles(
  index: unknown,
  files: ReadonlySet<string>,
): string[] {
  if (typeof index !== "object" || index === null) return [];
  const entries: unknown = Reflect.get(index, "entries");
  if (typeof entries !== "object" || entries === null) return [];
  const ids: string[] = [];
  for (const entry of Object.values(entries)) {
    if (typeof entry !== "object" || entry === null) continue;
    const id: unknown = Reflect.get(entry, "id");
    const importPath: unknown = Reflect.get(entry, "importPath");
    if (
      Reflect.get(entry, "type") === "story" && typeof id === "string" &&
      typeof importPath === "string" &&
      files.has(importPath.replace(/^(?:\.{1,2}\/)+/, ""))
    ) ids.push(id);
  }
  return ids;
}

/**
 * The ids of every story an `index.json` lists.
 */
export function listedStoryIds(index: unknown): Set<string> {
  const listed = new Set<string>();
  const entries: unknown = typeof index === "object" && index !== null
    ? Reflect.get(index, "entries")
    : undefined;
  if (typeof entries !== "object" || entries === null) return listed;
  for (const entry of Object.values(entries)) {
    if (typeof entry !== "object" || entry === null) continue;
    const id: unknown = Reflect.get(entry, "id");
    if (Reflect.get(entry, "type") === "story" && typeof id === "string") listed.add(id);
  }
  return listed;
}

/**
 * The ids of the stories a `stories` answer names, read from the build's `index.json`, or the
 * reason all stories must run instead: a changed story file that has no story in the build (the
 * build is older than the tree, or the paths are not in the form read), and a baseline that names
 * a story the build does not list. An answer that cannot be matched to the build is never a pass.
 */
export function affectedStoryIds(
  index: unknown,
  answer: Extract<Affected, { readonly mode: "stories" }>,
): { readonly ids: ReadonlySet<string> } | { readonly reason: string } {
  const listed = listedStoryIds(index);
  const ids = new Set<string>();
  for (const file of answer.storyFiles) {
    const found = idsOfStoryFiles(index, new Set([file]));
    if (found.length === 0) {
      return {
        reason:
          `${file} is a changed story file with no story in the build; the build may be older than the tree`,
      };
    }
    for (const id of found) ids.add(id);
  }
  for (const id of answer.pictureStoryIds) {
    if (!listed.has(id)) {
      return {
        reason: `a baseline names the story ${id.slice(0, 80)}, which the build does not list`,
      };
    }
    ids.add(id);
  }
  return { ids };
}

/**
 * The global files of a graph: everything the entries load, which no change may skip.
 */
export function globalFilesOf(
  graph: ImportGraph,
  entries: readonly string[],
): Set<string> {
  return closureOf(graph, entries);
}
