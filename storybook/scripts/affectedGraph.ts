/**
 * @module
 * The import graph the affected-stories mode reads (ADR-0632): which files each story file loads,
 * through relative imports, the workspace's `@notorious/` packages and the root import map's `#`
 * names. Imports are read by pattern, not by Deno's module parser, because the Storybook scripts
 * run from `storybook/`, where the workspace's import map is not in force (`storybook/package.json`
 * is the nearest configuration). The pattern errs toward more edges: a specifier in a comment or a
 * string counts as an import, which can only make an answer more careful. Everything is read
 * through a `SourceReader` and resolved through a `Resolver`, so the rules are tested on an
 * in-memory tree.
 *
 * The graph errs toward more edges, never fewer: a file with an import it cannot follow (a
 * computed dynamic import, `import.meta.glob`) or a local specifier that resolves to no file is
 * recorded, and the decision in `affectedStories.ts` falls back to the full run for it.
 *
 * ```mermaid
 * flowchart LR
 *   STORY["story file"] -->|"imports"| HARNESS["harness file"]
 *   HARNESS -->|"imports"| PACKAGE["package file"]
 *   CHANGE["changed file"] -->|"reverse walk"| STORY
 * ```
 */
/**
 * What one specifier resolves to: a file of the repository (a path relative to its root, with
 * forward slashes), a library or built-in the repository does not own, or nothing that exists.
 */
export type Resolution =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "external" }
  | { readonly kind: "unresolved" };

/**
 * Resolves a specifier written in `from` (a repository path).
 */
export type Resolver = (specifier: string, from: string) => Resolution;

/**
 * Reads one file of the repository, or answers undefined when it does not exist.
 */
export type SourceReader = (path: string) => Promise<string | undefined>;

/**
 * The files each file loads, and the files whose loads the graph could not follow.
 */
export interface ImportGraph {
  /**
   * File to the repository files it imports, in path order. A file the reader could not find is
   * a key with no imports and is listed in `missing`.
   */
  readonly dependencies: ReadonlyMap<string, readonly string[]>;
  /**
   * Files that import something the graph cannot follow: a computed dynamic import or a glob.
   */
  readonly opaque: ReadonlySet<string>;
  /**
   * Files a file imports by a local specifier that resolves to nothing, as `file -> specifier`.
   */
  readonly unresolved: readonly string[];
  /**
   * Files that are imported and do not exist.
   */
  readonly missing: readonly string[];
}

/**
 * The extensions of the files the module parser reads; anything else is a leaf of the graph
 * (a style sheet, a picture, JSON).
 */
const CODE_EXTENSIONS: readonly string[] = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
];

/**
 * Whether a repository path names a file the module parser reads.
 */
export function isCodeFile(path: string): boolean {
  return CODE_EXTENSIONS.some((extension) => path.endsWith(extension));
}

/**
 * The specifier without a Vite query (`./a.svg?raw` is `./a.svg`) or fragment.
 */
export function withoutQuery(specifier: string): string {
  const cut = specifier.search(/[?#]/);
  // A `#` at the start is an import map name (`#test-kit`), not a fragment.
  if (specifier.startsWith("#")) return specifier;
  return cut === -1 ? specifier : specifier.slice(0, cut);
}

/**
 * A path joined onto a folder and cleaned of `.` and `..`, or undefined when it climbs out of the
 * repository, holds a backslash, a NUL or a drive letter.
 */
export function joinWithin(
  folder: string,
  relative: string,
): string | undefined {
  if (
    relative.includes("\\") || relative.includes("\0") ||
    /^[a-zA-Z]:/.test(relative)
  ) {
    return undefined;
  }
  const parts = relative.startsWith("/") ? [] : folder.split("/").filter((part) => part !== "");
  for (const part of relative.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length === 0 ? undefined : parts.join("/");
}

/**
 * The folder of a repository path.
 */
export function folderOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut === -1 ? "" : path.slice(0, cut);
}

/**
 * The source without its comments, which hold no import and often mention one in words: a line
 * that starts with `//`, and a block comment from its `/*` to its closing star and slash. The text
 * after a block comment's end on the same line is kept (`/* note *\/ import x from "y"` is an
 * import), and a line that starts with `*` outside a block comment is code (`* as ns from "y"` can
 * continue an import). A block comment that never closes is not trusted to be one: the source is
 * then answered whole, which only adds edges.
 */
export function withoutCommentLines(source: string): string {
  const kept: string[] = [];
  let inBlock = false;
  for (const line of source.split("\n")) {
    let rest = line;
    if (inBlock) {
      const end = rest.indexOf("*/");
      if (end === -1) continue;
      inBlock = false;
      rest = rest.slice(end + 2);
    }
    // A block comment can open and close several times on one line.
    while (rest.trimStart().startsWith("/*")) {
      const open = rest.indexOf("/*");
      const end = rest.indexOf("*/", open + 2);
      if (end === -1) {
        inBlock = true;
        rest = "";
        break;
      }
      rest = rest.slice(end + 2);
    }
    if (!rest.trimStart().startsWith("//")) kept.push(rest);
  }
  return inBlock ? source : kept.join("\n");
}

/**
 * Whether a source holds an import the graph cannot follow: `import.meta.glob`, or a dynamic
 * `import(...)` whose argument is not a plain string. A mention inside a comment counts too,
 * which only makes the answer more careful.
 */
export function hasOpaqueImport(text: string): boolean {
  const source = withoutCommentLines(text);
  if (source.includes("import.meta.glob")) return true;
  const calls = source.match(/(?<![\w$.])import\s*\(/g)?.length ?? 0;
  const plain = source.match(/(?<![\w$.])import\s*\(\s*(["'])[^"'\n$]*\1\s*[,)]/g)
    ?.length ?? 0;
  // A method named `import` declares typed parameters (`import(bytes: Uint8Array)`), which a call never does.
  const declared = source.match(/(?<![\w$.])import\s*\(\s*[\w$]+\s*\??:/g)?.length ?? 0;
  return calls > plain + declared;
}

/**
 * The files a source names with `new URL("./file", import.meta.url)`, which Vite bundles as an
 * asset: as specifiers, in the order written.
 */
export function assetSpecifiers(source: string): string[] {
  const found: string[] = [];
  const pattern = /new\s+URL\(\s*(["'])([^"'\n]+)\1\s*,\s*import\.meta\.url\s*\)/g;
  for (const match of source.matchAll(pattern)) found.push(match[2] ?? "");
  // A folder (`new URL("../../", import.meta.url)`) is a place to read from, not a file loaded.
  return found.filter((specifier) => specifier !== "" && !specifier.endsWith("/"));
}

/**
 * The files a source names as `new Worker("./file")` or `new SharedWorker("./file")`: a worker's
 * module is loaded by the page even though no import names it. A worker given a variable is not
 * followed (the build does not bundle it either).
 */
export function workerSpecifiers(source: string): string[] {
  const pattern = /new\s+(?:Shared)?Worker\(\s*(["'])([^"'\n]+)\1/g;
  return [...source.matchAll(pattern)].map((match) => match[2] ?? "").filter((each) => each !== "");
}

/**
 * Whether a specifier names a file in the repository by its form: relative, rooted or an import
 * map name. These must resolve; a bare library name need not.
 */
function isLocalSpecifier(specifier: string): boolean {
  return specifier.startsWith(".") || specifier.startsWith("/") ||
    specifier.startsWith("#") ||
    specifier.startsWith("@notorious/");
}

/**
 * The specifiers a code source names: `from "x"` (imports and re-exports, any line), `import "x"`,
 * `import("x")` and `require("x")`, and the assets named with `new URL(..., import.meta.url)`.
 */
export function importSpecifiers(text: string): string[] {
  const source = withoutCommentLines(text);
  const found: string[] = [];
  const pattern = /(?<![\w$.])(?:from|import|require)\s*\(?\s*(["'])([^"'\n]+)\1/g;
  for (const match of source.matchAll(pattern)) found.push(match[2] ?? "");
  // `import type` and `export type` statements are erased by the build, so they load nothing; a
  // specifier is dropped once for each such statement that names it.
  const erased = new Map<string, number>();
  // Only the clause forms that have a `from`: `import type X from`, `import type {..} from`,
  // `import type * as X from`, `export type {..} from` and `export type * from`. A declaration such
  // as `export type X = number` is no import and must not swallow the import after it.
  const typeOnly = new RegExp(
    String
      .raw`(?<![\w$.])(?:import\s+type\s+(?:[\w$]+\s*(?:,\s*\{[^}]*\})?|\{[^}]*\}|\*\s*as\s+[\w$]+)` +
      String.raw`|export\s+type\s+(?:\{[^}]*\}|\*(?:\s*as\s+[\w$]+)?))\s*from\s*(["'])([^"'\n]+)\1`,
    "g",
  );
  for (const match of source.matchAll(typeOnly)) {
    erased.set(match[2] ?? "", (erased.get(match[2] ?? "") ?? 0) + 1);
  }
  const loaded = found.filter((specifier) => {
    const left = erased.get(specifier) ?? 0;
    if (left > 0) erased.set(specifier, left - 1);
    return left === 0;
  });
  return [...loaded, ...assetSpecifiers(source), ...workerSpecifiers(source)];
}

/**
 * Reads the files reachable from `entries`, and everything they import, once each. A file is read
 * only when it is code; a style sheet or a picture is a leaf.
 */
export async function crawlImports(
  entries: readonly string[],
  resolve: Resolver,
  read: SourceReader,
): Promise<ImportGraph> {
  // Each file is read once; its imports are resolved to repository files, and what cannot be
  // followed is recorded for the decision to doubt.
  const dependencies = new Map<string, readonly string[]>();
  const opaque = new Set<string>();
  const unresolved: string[] = [];
  const missing: string[] = [];
  const queue = [...entries];
  while (queue.length > 0) {
    const path = queue.pop();
    if (path === undefined || dependencies.has(path)) continue;
    if (!isCodeFile(path)) {
      dependencies.set(path, []);
      continue;
    }
    const source = await read(path);
    if (source === undefined) {
      dependencies.set(path, []);
      missing.push(path);
      continue;
    }
    if (hasOpaqueImport(source)) opaque.add(path);
    const files = new Set<string>();
    for (const raw of importSpecifiers(source)) {
      const specifier = withoutQuery(raw);
      const resolution = resolve(specifier, path);
      if (resolution.kind === "file") files.add(resolution.path);
      else if (
        resolution.kind === "unresolved" && isLocalSpecifier(specifier)
      ) {
        unresolved.push(`${path} -> ${raw}`);
      }
    }
    const sorted = [...files].sort();
    dependencies.set(path, sorted);
    queue.push(...sorted.filter((file) => !dependencies.has(file)));
  }
  return {
    dependencies,
    opaque,
    unresolved: unresolved.sort(),
    missing: missing.sort(),
  };
}

/**
 * Every file reachable from `entries` in `graph`, the entries included.
 */
export function closureOf(
  graph: ImportGraph,
  entries: readonly string[],
): Set<string> {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const path = queue.pop();
    if (path === undefined || seen.has(path)) continue;
    seen.add(path);
    queue.push(...(graph.dependencies.get(path) ?? []));
  }
  return seen;
}

/**
 * The entries from which each file is reachable, as file to the entries that load it, directly
 * or not: the reverse of `closureOf`, computed once for every entry.
 */
export function entriesReaching(
  graph: ImportGraph,
  entries: readonly string[],
): Map<string, Set<string>> {
  const reaching = new Map<string, Set<string>>();
  for (const entry of entries) {
    for (const file of closureOf(graph, [entry])) {
      const owners = reaching.get(file) ?? new Set<string>();
      owners.add(entry);
      reaching.set(file, owners);
    }
  }
  return reaching;
}
