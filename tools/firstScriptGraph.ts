/**
 * @module
 * Names the import chain that brings what belongs to the page's second script into its first
 * (ADR-0167, #1174). The bundle keeps no module names, so the size and the class names
 * `deno task bundle:size` reads say that CodeMirror's view got into the first script, not how.
 * This walks the graph `deno info` reports from the page's entry, as the first bundle sees it
 * (with the files `tools/bundlePage.ts` swaps replaced, every import that loads code followed,
 * `import()` too since the bundle keeps those in the one script, and a type-only import left out
 * since it is erased), and names the path from the entry to each module of the second script.
 *
 * ```mermaid
 * flowchart LR
 *   INFO["deno info --json, from the entry and each swap"] --> EDGES["edges that load code"]
 *   EDGES --> WALK["walk from main.tsx, swapping as the bundle does"]
 *   WALK -->|"a second-script module reached"| CHAIN["main.tsx -> ... -> @codemirror/view"]
 * ```
 */
import {
  check,
  dictionary,
  fieldsOf,
  type Infer,
  list,
  optional,
  text,
} from "@notorious/validation";
import { ENTRY, FIRST_BUNDLE_SWAPS, onDisk, onDiskHref } from "./bundlePage.ts";
import { printLine } from "./terminal.ts";

/**
 * A module address as `deno info` writes it.
 */
const ADDRESS = text({ max: 4_096 });

/**
 * What `deno info --json` says, as far as the walk reads it: the modules with the imports that
 * load code, the redirects from an npm package's name to its module, and each npm package's own
 * dependencies.
 */
export const PAGE_GRAPH = fieldsOf({
  roots: list(ADDRESS, { max: 10 }),
  modules: list(
    fieldsOf({
      specifier: ADDRESS,
      dependencies: optional(
        list(fieldsOf({ code: optional(fieldsOf({ specifier: optional(ADDRESS) })) }), {
          max: 10_000,
        }),
      ),
    }),
    { max: 100_000 },
  ),
  redirects: optional(dictionary(ADDRESS, { max: 100_000 })),
  npmPackages: optional(
    dictionary(fieldsOf({ dependencies: optional(list(ADDRESS, { max: 10_000 })) }), {
      max: 100_000,
    }),
  ),
});

/**
 * A graph as {@link PAGE_GRAPH} reads it.
 */
export type PageGraph = Infer<typeof PAGE_GRAPH>;

/**
 * A module that belongs to the second script, or that the page's bundle replaces, and must never
 * be reached from the first script's entry: what it is, and the pattern that finds its address.
 */
export interface SecondScriptModule {
  readonly name: string;
  readonly pattern: RegExp;
}

/**
 * Everything the first script must not carry: CodeMirror's view and commands (and the language
 * package, which imports the view), the files the page's bundle swaps out, the second script's
 * entry and its editor parts, the lazy English messages, and the JSON Schema writer.
 */
export const SECOND_SCRIPT_MODULES: readonly SecondScriptModule[] = [
  { name: "@codemirror/view", pattern: /^npm:\/?@codemirror\/view@/ },
  { name: "@codemirror/commands", pattern: /^npm:\/?@codemirror\/commands@/ },
  { name: "@codemirror/language", pattern: /^npm:\/?@codemirror\/language@/ },
  { name: "@valibot/to-json-schema", pattern: /^npm:\/?@valibot\/to-json-schema@/ },
  {
    name: "the second script's own code",
    pattern: /\/packages\/app\/src\/codemirror\/(source|secondScript|editorParts|screenParts)\.ts$/,
  },
  {
    name: "a screen of the second script",
    pattern:
      /\/packages\/app\/src\/(crashScreen|crashDetails)\.tsx$|\/packages\/app\/src\/crashFacts\.ts$/,
  },
  {
    name: "an editor part of the second script",
    pattern: /\/packages\/app\/src\/(editing\/hiddenCharacters|blocks\/note\/suggestList)\.ts$/,
  },
  {
    name: "the lazy English messages",
    pattern: /\/packages\/app\/src\/messages\/(lazy\.ts|lazySource\.ts|lazy\/)/,
  },
  {
    name: "the second script's entry or a plugin's words (ADR-0401)",
    pattern:
      /\/apps\/desktop\/plugins\/(secondScript|words)\.ts$|\/packages\/app\/secondScript\.ts$|\/packages\/plugin-[a-z-]+\/words\.ts$/,
  },
  { name: "the JSON Schema writer", pattern: /\/packages\/validation\/src\/jsonSchema\.ts$/ },
];

/**
 * The npm package an npm module's address names, `npm:/@scope/name@1.2.3/sub/path` giving
 * `@scope/name@1.2.3`; undefined for an address that is not an npm module.
 */
export function npmPackageOf(address: string): string | undefined {
  const match = /^npm:\/?((?:@[^/@]+\/)?[^/@]+@[^/]+)/.exec(address);
  return match?.[1];
}

/**
 * The imports that load code, by module, across `graphs`: each module's code imports with their
 * redirects followed, and each npm module's package dependencies.
 */
export function codeEdges(graphs: readonly PageGraph[]): Map<string, string[]> {
  const redirects = new Map<string, string>();
  const packages = new Map<string, readonly string[]>();
  for (const graph of graphs) {
    for (const [from, to] of Object.entries(graph.redirects ?? {})) redirects.set(from, to);
    for (const [name, found] of Object.entries(graph.npmPackages ?? {})) {
      packages.set(name, found.dependencies ?? []);
    }
  }
  const resolved = (address: string): string => redirects.get(address) ?? address;
  const edges = new Map<string, string[]>();
  for (const module of graphs.flatMap((graph) => graph.modules)) {
    const code = (module.dependencies ?? []).flatMap((dependency) =>
      dependency.code?.specifier === undefined ? [] : [resolved(dependency.code.specifier)]
    );
    edges.set(module.specifier, [...(edges.get(module.specifier) ?? []), ...code]);
  }
  // An npm module loads its package's dependencies, which `deno info` lists by package.
  for (const address of [...edges.values()].flat()) {
    const name = npmPackageOf(address);
    if (name === undefined || edges.has(address)) continue;
    edges.set(address, (packages.get(name) ?? []).map((dependency) => `npm:/${dependency}`));
  }
  return edges;
}

/**
 * An address shortened for a person: a file of the repository from its top folder, an npm
 * module as its package.
 */
export function shortAddress(address: string): string {
  const repository = /\/((?:packages|apps|tools)\/.*)$/.exec(address);
  if (address.startsWith("file:") && repository !== null) return repository[1] ?? address;
  return address.replace(/^npm:\/?/, "");
}

/**
 * The modules reached from `root` along `edges`, each with the module it was first reached
 * from. A module named in `swaps` is replaced by the module it is swapped for, as the page's
 * bundle replaces it.
 */
export function reachedFrom(
  edges: ReadonlyMap<string, readonly string[]>,
  root: string,
  swaps: ReadonlyMap<string, string>,
): Map<string, string | null> {
  const reached = new Map<string, string | null>([[root, null]]);
  const queue = [root];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const imported of edges.get(next) ?? []) {
      const loaded = swaps.get(imported) ?? imported;
      if (reached.has(loaded)) continue;
      reached.set(loaded, next);
      queue.push(loaded);
    }
  }
  return reached;
}

/**
 * The chain from the root to `module` in `reached`, shortened, joined by arrows.
 */
function chainTo(reached: ReadonlyMap<string, string | null>, module: string): string {
  const chain: string[] = [];
  const seen = new Set<string>();
  for (let at: string | null | undefined = module; typeof at === "string"; at = reached.get(at)) {
    // A walk only ever reaches a module once, so a repeat is a hand-made map, and it stops.
    if (seen.has(at)) break;
    seen.add(at);
    chain.unshift(shortAddress(at));
  }
  return chain.join(" -> ");
}

/**
 * One problem for each kind of second-script module the first script reaches, naming the import
 * chain from the entry to the first such module found; none when the first script reaches none.
 */
export function secondScriptChains(
  edges: ReadonlyMap<string, readonly string[]>,
  root: string,
  swaps: ReadonlyMap<string, string>,
  modules: readonly SecondScriptModule[] = SECOND_SCRIPT_MODULES,
): string[] {
  const reached = reachedFrom(edges, root, swaps);
  return modules.flatMap((module) => {
    const found = [...reached.keys()].find((address) => module.pattern.test(address));
    if (found === undefined) return [];
    return [`the first script reaches ${module.name}: ${chainTo(reached, found)}`];
  });
}

/**
 * What `deno info --json` reports for `file`, read through {@link PAGE_GRAPH}, or why it could not
 * be read. It runs in the repository's root as the disk spells it, as the bundle does.
 */
export async function graphOf(file: URL): Promise<PageGraph | string> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["info", "--json", onDiskHref(file)],
    cwd: onDisk(new URL("../", import.meta.url)),
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!output.success) return `deno info failed: ${new TextDecoder().decode(output.stderr)}`;
  try {
    const read = check(PAGE_GRAPH, JSON.parse(new TextDecoder().decode(output.stdout)), "graph");
    return read.ok ? read.value : `${read.problem.path}: ${read.problem.message}`;
  } catch (thrown) {
    return thrown instanceof Error ? thrown.message : String(thrown);
  }
}

/**
 * Every chain by which the page's first script, as the bundle builds it, reaches a module of the
 * second script; or the reason the graph could not be read. None when the split holds.
 */
export async function firstScriptChains(): Promise<string[]> {
  // The swapped-in files are not imported by the entry, so their graphs are read beside its own.
  const files = [ENTRY, ...FIRST_BUNDLE_SWAPS.map(([, to]) => to)];
  const graphs = await Promise.all(files.map(graphOf));
  const unread = graphs.filter((graph) => typeof graph === "string");
  if (unread.length > 0) return [`the page's import graph could not be read: ${unread[0]}`];
  const read = graphs.filter((graph) => typeof graph !== "string");
  const swaps = new Map(FIRST_BUNDLE_SWAPS.map(([from, to]) => [onDiskHref(from), onDiskHref(to)]));
  return secondScriptChains(codeEdges(read), onDiskHref(ENTRY), swaps);
}

if (import.meta.main) {
  const chains = await firstScriptChains();
  printLine(
    chains.length === 0 ? "The first script reaches nothing of the second." : chains.join("\n"),
  );
  if (chains.length > 0) Deno.exit(1);
}
