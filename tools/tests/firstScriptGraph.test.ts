/**
 * @module
 * The import chain that brings what belongs to the second script into the page's first
 * (tools/firstScriptGraph.ts, #1174): a chain is named from the entry, only imports that load code
 * are followed (a dynamic `import()` too, since the bundle keeps it in the one script), the files
 * the bundle swaps are swapped, an npm package brings its own dependencies, and a graph that is
 * not what `deno info` writes is refused rather than read.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { check } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  codeEdges,
  firstScriptChains,
  npmPackageOf,
  PAGE_GRAPH,
  type PageGraph,
  reachedFrom,
  SECOND_SCRIPT_MODULES,
  secondScriptChains,
  shortAddress,
} from "../firstScriptGraph.ts";

const ROOT = "file:///C:/repository/packages/app/src/main.tsx";
const APP = "file:///C:/repository/packages/app/src/app.tsx";
const HOST = "file:///C:/repository/packages/app/src/codemirror/host.ts";
const SOURCE = "file:///C:/repository/packages/app/src/codemirror/source.ts";
const SCRIPTED = "file:///C:/repository/packages/app/src/codemirror/scriptedSource.ts";
const VIEW = "npm:/@codemirror/view@6.43.13";

/**
 * A module with imports that load code (`code`) and imports that only name types (`types`).
 */
function module(specifier: string, code: readonly string[], types: readonly string[] = []) {
  return {
    specifier,
    dependencies: [
      ...code.map((target) => ({ specifier: "./x.ts", code: { specifier: target } })),
      ...types.map((target) => ({ specifier: "./x.ts", type: { specifier: target } })),
    ],
  };
}

/**
 * A graph as `deno info --json` writes one, read through the schema.
 */
function graph(value: unknown): PageGraph {
  const read = check(PAGE_GRAPH, value, "graph");
  if (!read.ok) throw new Error(`${read.problem.path}: ${read.problem.message}`);
  return read.value;
}

/**
 * The page's entry, its app, the host, and the direct source that imports CodeMirror's view.
 */
function pageGraph(): PageGraph {
  return graph({
    roots: [ROOT],
    modules: [
      module(ROOT, [APP]),
      module(APP, [HOST]),
      module(HOST, [SOURCE]),
      module(SOURCE, ["npm:@codemirror/view@6.43.13"]),
      module(SCRIPTED, []),
    ],
    redirects: { "npm:@codemirror/view@6.43.13": VIEW },
    npmPackages: { "@codemirror/view@6.43.13": { dependencies: ["@codemirror/state@6.7.6"] } },
  });
}

Deno.test("chains: a first script that reaches CodeMirror's view is named with the whole chain", () => {
  const chains = secondScriptChains(codeEdges([pageGraph()]), ROOT, new Map());
  assertEquals(chains, [
    "the first script reaches @codemirror/view: packages/app/src/main.tsx -> " +
    "packages/app/src/app.tsx -> packages/app/src/codemirror/host.ts -> " +
    "packages/app/src/codemirror/source.ts -> @codemirror/view@6.43.13",
    "the first script reaches the second script's own code: packages/app/src/main.tsx -> " +
    "packages/app/src/app.tsx -> packages/app/src/codemirror/host.ts -> " +
    "packages/app/src/codemirror/source.ts",
  ]);
});

Deno.test("chains: the file the bundle swaps is swapped, so the split that holds names nothing", () => {
  const swaps = new Map([[SOURCE, SCRIPTED]]);
  assertEquals(secondScriptChains(codeEdges([pageGraph()]), ROOT, swaps), []);
  const reached = reachedFrom(codeEdges([pageGraph()]), ROOT, swaps);
  assertEquals(reached.get(SCRIPTED), HOST, "the swapped-in file is reached where the other was");
  assert(!reached.has(SOURCE));
});

Deno.test("chains: a type-only import is erased and followed nowhere", () => {
  const types = graph({
    roots: [ROOT],
    modules: [module(ROOT, [], [VIEW, SOURCE]), module(SOURCE, [VIEW])],
  });
  assertEquals(secondScriptChains(codeEdges([types]), ROOT, new Map()), []);
});

Deno.test("chains: an npm package brings its own dependencies, so CodeMirror's language reaches the view", () => {
  const language = graph({
    roots: [ROOT],
    modules: [module(ROOT, ["npm:/@codemirror/language@6.12.4/dist/index.js"])],
    npmPackages: {
      "@codemirror/language@6.12.4": { dependencies: ["@codemirror/view@6.43.13"] },
      "@codemirror/view@6.43.13": { dependencies: [] },
    },
  });
  const chains = secondScriptChains(codeEdges([language]), ROOT, new Map());
  assertEquals(chains.length, 2);
  assertStringIncludes(
    chains[0] ?? "",
    "@codemirror/view: packages/app/src/main.tsx -> @codemirror/language@6.12.4/dist/index.js -> " +
      "@codemirror/view@6.43.13",
  );
  assertStringIncludes(chains[1] ?? "", "@codemirror/language");
});

Deno.test("chains: a cycle is walked once, and each kind of module is named once", () => {
  const cycle = graph({
    roots: [ROOT],
    modules: [
      module(ROOT, [APP, ROOT]),
      module(APP, [ROOT, "file:///C:/repository/packages/app/src/messages/lazy/settings.ts"]),
      module("file:///C:/repository/packages/app/src/messages/lazy/settings.ts", [APP]),
    ],
  });
  const chains = secondScriptChains(codeEdges([cycle]), ROOT, new Map());
  assertEquals(chains, [
    "the first script reaches the lazy English messages: packages/app/src/main.tsx -> " +
    "packages/app/src/app.tsx -> packages/app/src/messages/lazy/settings.ts",
  ]);
});

Deno.test("chains: graphs read apart are joined, as the entry's and the swapped-in files' are", () => {
  const entry = graph({ roots: [ROOT], modules: [module(ROOT, [SOURCE])] });
  const swapped = graph({
    roots: [SCRIPTED],
    modules: [module(SCRIPTED, ["file:///C:/repository/packages/validation/src/jsonSchema.ts"])],
  });
  const chains = secondScriptChains(
    codeEdges([entry, swapped]),
    ROOT,
    new Map([[SOURCE, SCRIPTED]]),
  );
  assertEquals(chains, [
    "the first script reaches the JSON Schema writer: packages/app/src/main.tsx -> " +
    "packages/app/src/codemirror/scriptedSource.ts -> packages/validation/src/jsonSchema.ts",
  ]);
});

Deno.test("chains: every module of the second script is found by its own pattern", () => {
  const addresses = [
    VIEW,
    "npm:/@codemirror/commands@6.11.1",
    "npm:/@codemirror/language@6.12.4",
    "npm:/@valibot/to-json-schema@1.8.0",
    SOURCE,
    "file:///C:/repository/packages/app/src/crashScreen.tsx",
    "file:///C:/repository/packages/app/src/editing/hiddenCharacters.ts",
    "file:///C:/repository/packages/app/src/messages/lazy.ts",
    "file:///C:/repository/packages/plugin-timers/words.ts",
    "file:///C:/repository/packages/validation/src/jsonSchema.ts",
  ];
  for (const [index, kind] of SECOND_SCRIPT_MODULES.entries()) {
    assert(kind.pattern.test(addresses[index] ?? ""), kind.name);
  }
  // Look-alikes of the first script's own files are not mistaken for them.
  for (
    const kept of [
      "npm:/@codemirror/state@6.7.6",
      SCRIPTED,
      "file:///C:/repository/packages/app/src/messages/lazyHost.ts",
      "file:///C:/repository/packages/app/src/crashParts.tsx",
      "file:///C:/repository/packages/app/src/crashNotice.tsx",
      "file:///C:/repository/packages/app/src/messages/scriptedLazySource.ts",
      "file:///C:/repository/packages/validation/src/pageJsonSchema.ts",
      "file:///C:/repository/packages/app/src/blocks/shared/codemirrorParts.ts",
      "file:///C:/repository/packages/app/src/codemirror/hostShape.ts",
      "npm:/@codemirror/view-like@1.0.0",
      // A plugin's words part and the app's page list are the first script's (ADR-0401).
      "file:///C:/repository/packages/plugin-timers/src/timerWords.ts",
      "file:///C:/repository/apps/desktop/plugins/page.ts",
      "file:///C:/repository/packages/plugin-timers/words.tsx",
    ]
  ) {
    assertEquals(SECOND_SCRIPT_MODULES.filter((kind) => kind.pattern.test(kept)), [], kept);
  }
});

Deno.test("addresses: an npm module names its package, and a repository file is shortened", () => {
  assertEquals(
    npmPackageOf("npm:/@codemirror/view@6.43.13/dist/index.js"),
    "@codemirror/view@6.43.13",
  );
  assertEquals(npmPackageOf("npm:react@19.2.0"), "react@19.2.0");
  assertEquals(
    npmPackageOf("npm:/react-dom@19.2.0_react@19.2.0/client"),
    "react-dom@19.2.0_react@19.2.0",
  );
  for (
    const address of ["file:///C:/a.ts", "npm:", "npm:/@scope", "npm:/name", "jsr:@std/path@1"]
  ) {
    assertEquals(npmPackageOf(address), undefined, address);
  }
  assertEquals(shortAddress(ROOT), "packages/app/src/main.tsx");
  assertEquals(shortAddress("file:///C:/elsewhere/a.ts"), "file:///C:/elsewhere/a.ts");
  assertEquals(shortAddress(VIEW), "@codemirror/view@6.43.13");
  for (const text of TEXT_EDGES) assertEquals(typeof shortAddress(text), "string");
});

Deno.test("graph: what is not a graph as deno info writes it is refused, never walked", () => {
  const values = [...VALUE_EDGES, { roots: "x", modules: [] }, { roots: [], modules: {} }];
  for (const [index, value] of values.entries()) {
    assertEquals(check(PAGE_GRAPH, value, "graph").ok, false, `value ${index}`);
  }
  // An address longer than any path is refused, as is a graph larger than any page's.
  const long = { roots: ["x".repeat(4_097)], modules: [] };
  assertEquals(check(PAGE_GRAPH, long, "graph").ok, false);
  const many = { roots: [], modules: Array.from({ length: 100_001 }, () => ({ specifier: "a" })) };
  assertEquals(check(PAGE_GRAPH, many, "graph").ok, false);
});

Deno.test("graph: prototype names as addresses are walked as text and change nothing", async () => {
  await expectPrototypeUntouched(() => {
    const hostile = graph({
      roots: [ROOT],
      modules: [
        module(ROOT, [...PROTOTYPE_WORDS]),
        ...PROTOTYPE_WORDS.map((word) => module(word, [SOURCE])),
      ],
    });
    const chains = secondScriptChains(codeEdges([hostile]), ROOT, new Map());
    assertEquals(chains.length, 1);
    assertStringIncludes(chains[0] ?? "", "the second script's own code");
  });
});

Deno.test("the page's own graph, as the bundle builds it, reaches nothing of the second script", async () => {
  assertEquals(await firstScriptChains(), []);
});
