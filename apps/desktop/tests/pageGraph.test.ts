/**
 * The page never loads Loro. Loro is WebAssembly, and the page's Content Security Policy lets
 * one script run and nothing compile, so a page that imports it stops at its first line and
 * draws nothing. The page reaches the model only through its `blocks` and `import` entry
 * points (docs/architecture/engineering.md); this test walks the modules the page loads
 * (type-only imports are erased) and fails on any path to the model's main entry or to Loro.
 */
import { assertEquals } from "@std/assert";
import { check, fieldsOf, list, optional, text, unknownValue } from "@notorious/validation";

/**
 * What `deno info --json` says, as far as this test reads it.
 */
const GRAPH = fieldsOf({
  roots: list(text({ max: 4_096 }), { max: 10 }),
  modules: list(
    fieldsOf({
      specifier: text({ max: 4_096 }),
      dependencies: optional(list(unknownValue(), { max: 10_000 })),
    }),
    { max: 100_000 },
  ),
});

/**
 * A module the page must never load: the model's main entry, its CRDT adapter, or Loro.
 */
const FORBIDDEN = /packages\/model\/module\.ts$|packages\/model\/src\/crdt\.ts$|loro-crdt/;

/**
 * The module a dependency loads when the page runs; a type-only import, erased by the bundle,
 * loads nothing.
 */
function specifiersOf(dependency: unknown): string[] {
  const out: string[] = [];
  if (typeof dependency !== "object" || dependency === null) return out;
  for (const part of ["code"]) {
    const value = Object.getOwnPropertyDescriptor(dependency, part)?.value;
    const specifier = typeof value === "object" && value !== null
      ? Object.getOwnPropertyDescriptor(value, "specifier")?.value
      : undefined;
    if (typeof specifier === "string") out.push(specifier);
  }
  return out;
}

Deno.test("app page: no import path reaches Loro or the model's main entry", async () => {
  const entry = new URL("../plugins/pageEntry.ts", import.meta.url);
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["info", "--json", entry.href],
    stdout: "piped",
    stderr: "null",
  }).output();
  const graph = check(GRAPH, JSON.parse(new TextDecoder().decode(output.stdout)), "deno info");
  if (!graph.ok) throw new Error(`${graph.problem.path}: ${graph.problem.message}`);
  const edges = new Map(
    graph.value.modules.map((module) => [
      module.specifier,
      (module.dependencies ?? []).flatMap(specifiersOf),
    ]),
  );
  // Walk from the page's entry, keeping how each module was reached, to name the path.
  const reachedFrom = new Map<string, string | null>(graph.value.roots.map((root) => [root, null]));
  const queue = [...graph.value.roots];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const dependency of edges.get(next) ?? []) {
      if (reachedFrom.has(dependency)) continue;
      reachedFrom.set(dependency, next);
      queue.push(dependency);
    }
  }
  const forbidden = [...reachedFrom.keys()].filter((module) => FORBIDDEN.test(module));
  const paths = forbidden.map((module) => {
    const path: string[] = [];
    for (let at: string | null | undefined = module; at; at = reachedFrom.get(at)) {
      path.unshift(at.replace(/^.*\/(packages|apps)\//, "$1/"));
    }
    return path.join(" -> ");
  });
  assertEquals(paths, [], "the page imports what it cannot run");
});

/**
 * What a module needs the moment it is evaluated: its static imports, in the modules that
 * `import()` brings in later left out, and a type-only import (erased) left out too.
 */
function staticSpecifiersOf(dependency: unknown): string[] {
  if (typeof dependency !== "object" || dependency === null) return [];
  if (Object.getOwnPropertyDescriptor(dependency, "isDynamic")?.value === true) return [];
  return specifiersOf(dependency);
}

/**
 * The modules the page's first script evaluates at start, found by following static imports from
 * the entry, leaving `source.ts` out: it is the one file the page's bundle replaces, so what it
 * imports is not in the first script.
 */
async function startUpModules(): Promise<Map<string, string | null>> {
  // The graph is the one `deno info` reports for the entry, read through a schema.
  const entry = new URL("../plugins/pageEntry.ts", import.meta.url);
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["info", "--json", entry.href],
    stdout: "piped",
    stderr: "null",
  }).output();
  const graph = check(GRAPH, JSON.parse(new TextDecoder().decode(output.stdout)), "deno info");
  if (!graph.ok) throw new Error(`${graph.problem.path}: ${graph.problem.message}`);
  // Only the imports a module needs when it is evaluated count as edges.
  const edges = new Map(
    graph.value.modules.map((module) => [
      module.specifier,
      (module.dependencies ?? []).flatMap(staticSpecifiersOf),
    ]),
  );
  // Walk from the entry; `source.ts` is the file the page's bundle replaces, so it is not walked.
  const reachedFrom = new Map<string, string | null>(graph.value.roots.map((root) => [root, null]));
  const queue = [...graph.value.roots];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const dependency of edges.get(next) ?? []) {
      if (reachedFrom.has(dependency) || dependency.endsWith("/codemirror/source.ts")) continue;
      reachedFrom.set(dependency, next);
      queue.push(dependency);
    }
  }
  return reachedFrom;
}

Deno.test("app page: start-up never waits for CodeMirror's second script (ADR-0167)", async () => {
  const reached = [...(await startUpModules()).keys()];
  // The three facades (the view, the commands and the editor parts) wait for the second script
  // with a top-level await, so a module the page evaluates at start that imported one would hold
  // the whole page until the script arrived, and blank it when the script was refused.
  const waiting = reached.filter((module) =>
    /\/blocks\/shared\/codemirror(View|Commands|Parts)\.ts$/.test(module)
  );
  assertEquals(waiting, [], "a start-up module imports a facade that waits for the second script");
  // Nor does the first script carry CodeMirror's view or commands any other way.
  const libraries = reached.filter((module) => /@codemirror\/(view|commands)/.test(module));
  assertEquals(libraries, [], "the first script reaches CodeMirror's view or commands");
});
