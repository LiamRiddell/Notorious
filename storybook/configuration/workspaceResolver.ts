/**
 * @module
 * The Vite plugin that resolves imports the way Deno resolves them in this workspace
 * (ADR-0020). Storybook builds with Vite, which knows nothing of `deno.json`, so this plugin
 * reads the root `deno.json` and answers two kinds of import:
 *
 * 1. A workspace package (`@notorious/canvas`, `@notorious/ui/kit`) becomes the file its
 *    member's `deno.json` exports.
 * 2. A library the root import map names (`react`, `pixi.js`, `react-dom/client`) is resolved
 *    from the repository root, so the page, the stories and Storybook itself share one copy,
 *    the version the app is built with.
 *
 * Everything else is left to Vite. The module runs inside Storybook's process, so it imports
 * nothing: it reads files with Deno's own API and works on plain strings.
 *
 * ```mermaid
 * flowchart LR
 *   IMPORT["import in a story or a package"] --> MEMBER{"@notorious/ package?"}
 *   MEMBER -->|yes| FILE["The member's exported file"]
 *   MEMBER -->|no| LIBRARY{"Named by the root import map?"}
 *   LIBRARY -->|yes| ROOT["Resolved from the repository root"]
 *   LIBRARY -->|no| VITE["Vite's own resolution"]
 * ```
 */

/**
 * Where an import goes: a file in the workspace, or a package resolved from the root.
 */
export type ResolvedImport =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "library"; readonly specifier: string };

/**
 * What the plugin knows about the workspace, read once from the root `deno.json`.
 */
export interface WorkspaceTables {
  /**
   * The repository root, with forward slashes and a trailing slash.
   */
  readonly root: string;
  /**
   * A workspace package's name or subpath (`@notorious/ui/kit`) to its file.
   */
  readonly members: ReadonlyMap<string, string>;
  /**
   * A bare name the import map lists to the npm specifier it stands for, without its version
   * (`loro-crdt` to `loro-crdt/base64`).
   */
  readonly libraries: ReadonlyMap<string, string>;
  /**
   * The npm package names the import map lists, so a subpath it does not list
   * (`react/jsx-dev-runtime`) still comes from the same copy.
   */
  readonly packages: ReadonlySet<string>;
}

/**
 * The longest specifier the plugin reads; anything longer is not an import it answers.
 */
const MAX_SPECIFIER_LENGTH = 512;

/**
 * Whether a value is a plain object with its own string keys.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The package name at the start of a bare specifier: `@scope/name` or `name`, or undefined
 * when the specifier is not a bare package specifier.
 */
export function packageNameOf(specifier: string): string | undefined {
  if (
    typeof specifier !== "string" || specifier.length > MAX_SPECIFIER_LENGTH
  ) return undefined;
  const match = /^((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)(?:\/|$)/i.exec(
    specifier,
  );
  return match?.[1];
}

/**
 * The bare specifier an import map target stands for: `npm:react@19.2.0/jsx-runtime` is
 * `react/jsx-runtime`. Anything that is not an npm target (a `jsr:` package, a local file) is
 * undefined, because the browser never loads it.
 */
export function npmSpecifierOf(target: string): string | undefined {
  if (typeof target !== "string" || target.length > MAX_SPECIFIER_LENGTH) {
    return undefined;
  }
  const match = /^npm:\/?((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)(?:@[^/]+)?(\/.*)?$/i.exec(
    target,
  );
  if (match === null) return undefined;
  return `${match[1]}${match[2] ?? ""}`;
}

/**
 * The names the import map points at a file the Deno processes load, with the entry that lists
 * the build a browser loads instead: `loro-crdt` is a raw import of WebAssembly bytes in Deno,
 * which a browser cannot take, so Storybook reads it as `loro-crdt-inline` (ADR-0493).
 */
const BROWSER_BUILDS: ReadonlyMap<string, string> = new Map([["loro-crdt", "loro-crdt-inline"]]);

/**
 * The libraries an import map names, as bare specifiers without versions.
 */
export function librariesOf(
  imports: unknown,
): { libraries: Map<string, string>; packages: Set<string> } {
  const libraries = new Map<string, string>();
  const packages = new Set<string>();
  if (!isRecord(imports)) return { libraries, packages };
  for (const key of Object.keys(imports)) {
    const target = imports[key];
    const specifier = typeof target === "string" ? npmSpecifierOf(target) : undefined;
    const name = specifier === undefined ? undefined : packageNameOf(specifier);
    if (specifier === undefined || name === undefined) continue;
    libraries.set(key, specifier);
    packages.add(name);
  }
  for (const [name, browserName] of BROWSER_BUILDS) {
    const browserBuild = libraries.get(browserName);
    if (browserBuild !== undefined) libraries.set(name, browserBuild);
  }
  return { libraries, packages };
}

/**
 * Joins a folder and a relative path with forward slashes, refusing a path that leaves the
 * folder, so a member's `exports` can never point outside the member.
 */
export function joinInside(
  folder: string,
  relative: string,
): string | undefined {
  if (typeof relative !== "string" || relative.length > MAX_SPECIFIER_LENGTH) {
    return undefined;
  }
  const parts: string[] = [];
  for (const part of relative.replaceAll("\\", "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." || part.includes(":")) return undefined;
    parts.push(part);
  }
  if (parts.length === 0) return undefined;
  return `${folder.replace(/\/+$/, "")}/${parts.join("/")}`;
}

/**
 * The entries one workspace member adds: its name to its main export, and its name plus each
 * subpath to that export's file.
 */
export function memberEntries(
  folder: string,
  config: unknown,
): Map<string, string> {
  const entries = new Map<string, string>();
  if (!isRecord(config)) return entries;
  const name = config["name"];
  const exports = config["exports"];
  if (typeof name !== "string" || packageNameOf(name) !== name) return entries;
  // `exports` is either one file or a map from "." and "./subpath" to files.
  const table: Record<string, unknown> = typeof exports === "string"
    ? { ".": exports }
    : isRecord(exports)
    ? exports
    : {};
  for (const key of Object.keys(table)) {
    const target = table[key];
    if (typeof target !== "string" || (key !== "." && !key.startsWith("./"))) {
      continue;
    }
    const file = joinInside(folder, target);
    if (file === undefined) continue;
    entries.set(key === "." ? name : `${name}/${key.slice(2)}`, file);
  }
  return entries;
}

/**
 * Builds the tables from the root `deno.json` and a reader for each member's `deno.json`.
 */
export function workspaceTables(
  root: string,
  rootConfig: unknown,
  readMember: (folder: string) => unknown,
): WorkspaceTables {
  const base = `${root.replaceAll("\\", "/").replace(/\/+$/, "")}/`;
  const members = new Map<string, string>();
  const workspace = isRecord(rootConfig) ? rootConfig["workspace"] : undefined;
  for (const member of Array.isArray(workspace) ? workspace : []) {
    if (typeof member !== "string") continue;
    const folder = joinInside(base, member);
    if (folder === undefined) continue;
    for (const [key, file] of memberEntries(folder, readMember(folder))) {
      members.set(key, file);
    }
  }
  const imports = isRecord(rootConfig) ? rootConfig["imports"] : undefined;
  return { root: base, members, ...librariesOf(imports) };
}

/**
 * Where one import goes, or undefined to leave it to Vite. A `npm:` specifier written in
 * source is read as the bare specifier it names.
 */
export function resolveImport(
  tables: WorkspaceTables,
  specifier: string,
): ResolvedImport | undefined {
  if (
    typeof specifier !== "string" || specifier.length > MAX_SPECIFIER_LENGTH
  ) return undefined;
  const member = tables.members.get(specifier);
  if (member !== undefined) return { kind: "file", path: member };
  const bare = specifier.startsWith("npm:") ? npmSpecifierOf(specifier) : specifier;
  if (bare === undefined) return undefined;
  const listed = tables.libraries.get(bare);
  if (listed !== undefined) return { kind: "library", specifier: listed };
  const name = packageNameOf(bare);
  if (name !== undefined && tables.packages.has(name)) {
    return { kind: "library", specifier: bare };
  }
  return undefined;
}

/**
 * The part of Vite's plugin context the resolver uses.
 */
export interface ResolverContext {
  resolve(
    source: string,
    importer: string,
    options: { readonly skipSelf: boolean },
  ): Promise<{ readonly id: string } | null>;
}

/**
 * The Vite plugin, typed as the part of Vite's plugin shape it fills.
 */
export interface WorkspaceResolverPlugin {
  readonly name: string;
  readonly enforce: "pre";
  resolveId(
    this: ResolverContext,
    source: string,
    importer: string | undefined,
  ): Promise<string | { readonly id: string } | null>;
}

/**
 * The plugin for the tables: workspace packages become their files, and listed libraries are
 * resolved as if imported from a file at the repository root.
 */
export function workspaceResolver(
  tables: WorkspaceTables,
): WorkspaceResolverPlugin {
  const anchor = `${tables.root}deno.json`;
  return {
    name: "notorious-workspace-resolver",
    enforce: "pre",
    async resolveId(source) {
      const resolved = resolveImport(tables, source);
      if (resolved === undefined) return null;
      if (resolved.kind === "file") return resolved.path;
      // Resolved as if the repository root imported it, so every importer gets the same copy.
      return await this.resolve(resolved.specifier, anchor, { skipSelf: true });
    },
  };
}

/**
 * The libraries Storybook's own install holds as well as the workspace's: React and React DOM.
 * Two copies of React on one page break it, so both installs pin the same version and these
 * are aliased to the workspace's copy (ADR-0020).
 */
export const SHARED_LIBRARIES: readonly string[] = ["react", "react-dom"];

/**
 * One Vite alias: a pattern and what a match becomes.
 */
export interface ViteAlias {
  readonly find: RegExp;
  readonly replacement: string;
}

/**
 * Aliases that send each shared library, and every path inside it (`react/jsx-runtime`), to
 * the workspace's install in `root`'s `node_modules`. Vite's dependency bundler honors aliases
 * but not plugins, so this is what keeps a single React inside the bundled dependencies too.
 */
export function sharedLibraryAliases(
  root: string,
  names: readonly string[] = SHARED_LIBRARIES,
): ViteAlias[] {
  const base = `${root.replaceAll("\\", "/").replace(/\/+$/, "")}/node_modules/`;
  return names.flatMap((name) => {
    if (packageNameOf(name) !== name) return [];
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return [{
      find: new RegExp(`^${escaped}(?=/|$)`),
      replacement: `${base}${name}`,
    }];
  });
}

/**
 * The alias that gives the stories React DOM's profiling build in place of `react-dom/client`.
 * React's production build never calls a `<Profiler>`'s `onRender`, so in the built Storybook
 * the performance probe would read 0 React draws of the context toolbar whatever happened; the
 * profiling build is the production build with those timings kept. Development already has
 * them, and gets the same file's development build.
 */
export function profilingAlias(root: string): ViteAlias {
  const base = `${root.replaceAll("\\", "/").replace(/\/+$/, "")}/node_modules/`;
  return {
    find: /^react-dom\/client$/,
    replacement: `${base}react-dom/profiling.js`,
  };
}

/**
 * Every alias the stories are built with: the profiling build of React DOM first, so Vite takes
 * it for `react-dom/client`, then the shared libraries.
 */
export function storyAliases(root: string): ViteAlias[] {
  return [profilingAlias(root), ...sharedLibraryAliases(root)];
}

/**
 * A file URL as a path with forward slashes: `file:///D:/a/b/` is `D:/a/b/`.
 */
export function pathOfFileUrl(url: URL): string {
  const path = decodeURIComponent(url.pathname);
  return /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path;
}

/**
 * Reads the workspace's tables from disk, at the root above this folder.
 */
export function readWorkspaceTables(root: URL): WorkspaceTables {
  const readJson = (path: string): unknown => {
    try {
      return JSON.parse(Deno.readTextFileSync(path));
    } catch (error) {
      // A file not there, or not JSON, reads as nothing, which the tables refuse by name; any
      // other failure is passed on.
      if (error instanceof Deno.errors.NotFound || error instanceof SyntaxError) return undefined;
      throw error;
    }
  };
  const base = pathOfFileUrl(root);
  return workspaceTables(base, readJson(`${base}deno.json`), (folder) => {
    return readJson(`${folder}/deno.json`);
  });
}
