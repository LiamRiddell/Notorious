/**
 * @module
 * The scripts that run from inside Storybook's own install (`cd storybook && deno run -A
 * scripts/...`, ADR-0020) resolve every import there (#1599). Run from `storybook/`, Deno takes
 * `storybook/package.json` as the config, which is not a member of the root workspace, so a bare
 * `@notorious/*` or `@std/*` name does not resolve there and the probe stops before it measures
 * anything. Each script a task runs from there, and every probe (each can be run alone), is read
 * with everything it imports by a relative path, and each import that is not relative must be one
 * that config can resolve: a `node:`, `npm:`, `jsr:` or `https:` address, or a package Storybook's
 * install lists.
 */
import { assert, assertEquals } from "@std/assert";

const ROOT = new URL("../../", import.meta.url);
const SCRIPTS = new URL("storybook/scripts/", ROOT);

/**
 * The packages Storybook's install lists, read from `storybook/package.json`.
 */
async function installedPackages(): Promise<ReadonlySet<string>> {
  const read: unknown = JSON.parse(
    await Deno.readTextFile(new URL("storybook/package.json", ROOT)),
  );
  const names = new Set<string>();
  for (const field of ["dependencies", "devDependencies"]) {
    const listed = typeof read === "object" && read !== null && Object.hasOwn(read, field)
      ? Reflect.get(read, field)
      : undefined;
    if (typeof listed === "object" && listed !== null) {
      for (const name of Object.keys(listed)) names.add(name);
    }
  }
  return names;
}

/**
 * `source` with its comments blanked and everything else kept, quotes and all. The text is read
 * once, left to right, so a `/*` or `//` inside a string or a template (a glob such as
 * `"src/**\/*.ts"`, a URL) is text and starts no comment, and a comment that mentions a quote
 * does not start a string. Line breaks stay, so a line count does not move.
 */
export function withoutComments(source: string): string {
  let out = "";
  let at = 0;
  while (at < source.length) {
    const here = source[at] ?? "";
    const next = source[at + 1] ?? "";
    if (here === "/" && next === "/") {
      while (at < source.length && source[at] !== "\n") at++;
    } else if (here === "/" && next === "*") {
      const end = source.indexOf("*/", at + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(at, stop).replace(/[^\n]/g, " ");
      at = stop;
    } else if (here === '"' || here === "'" || here === "`") {
      let end = at + 1;
      while (end < source.length && source[end] !== here) end += source[end] === "\\" ? 2 : 1;
      out += source.slice(at, end + 1);
      at = end + 1;
    } else {
      out += here;
      at++;
    }
  }
  return out;
}

/**
 * Every module specifier a source text imports or re-exports, statically or by a literal dynamic
 * import. Comments are skipped, since a TSDoc may show an import line as an example. Type-only
 * imports and re-exports (`import type`, `export type`) are skipped too: `deno run` erases them
 * and never loads or resolves them, as a run of a script that reaches one shows (#3640).
 */
export function specifiersOf(source: string): string[] {
  const code = withoutComments(source)
    .replace(/\b(?:import|export)\s+type\s+(?:[^'";]*?\sfrom\s*)?["'][^"'\n]+["'];?/g, "");
  const pattern =
    /(?:^|[\s;}])(?:import|export)\s(?:[^'"]*?\sfrom\s*)?["']([^"'\n]+)["']|import\(\s*["']([^"'\n]+)["']\s*\)/g;
  return [...code.matchAll(pattern)].map((found) => found[1] ?? found[2] ?? "");
}

/**
 * Whether a config with `installed` packages, and no import map, resolves a specifier that is not
 * relative: an address with a scheme Deno reads, or a listed package or a path inside one.
 */
export function resolvesWithout(specifier: string, installed: ReadonlySet<string>): boolean {
  if (/^(node|npm|jsr|https):/.test(specifier)) return true;
  const parts = specifier.split("/");
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0] ?? "";
  return name !== "" && installed.has(name);
}

/**
 * The scripts a task runs from inside `storybook/`, by file name.
 */
async function scriptsRunThere(): Promise<string[]> {
  const tasks = await Deno.readTextFile(new URL("deno.json", ROOT));
  return [
    ...tasks.matchAll(/cd storybook &&[^"]*?deno run -A scripts\/([A-Za-z]+(?:\/[A-Za-z]+)?\.ts)/g),
  ]
    .map((found) => found[1] ?? "");
}

/**
 * Every import, not relative, reached from `entry` through relative imports inside the
 * repository, with the file that makes it.
 */
async function bareImportsFrom(entry: URL): Promise<{ file: string; specifier: string }[]> {
  const seen = new Set<string>();
  const found: { file: string; specifier: string }[] = [];
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || seen.has(file.href)) continue;
    seen.add(file.href);
    const source = await Deno.readTextFile(file);
    for (const specifier of specifiersOf(source)) {
      if (specifier.startsWith(".")) queue.push(new URL(specifier, file));
      else found.push({ file: file.href.slice(ROOT.href.length), specifier });
    }
  }
  return found;
}

Deno.test("probe imports: every script run from storybook/ resolves each import there", async () => {
  const installed = await installedPackages();
  const run = await scriptsRunThere();
  assert(
    run.includes("performanceProbe/performanceProbe.ts"),
    "storybook:perf runs the performance probe",
  );
  const probes: string[] = [];
  for await (const entry of Deno.readDir(SCRIPTS)) {
    if (entry.isFile && entry.name.endsWith("Probe.ts")) probes.push(entry.name);
  }
  const unresolved: string[] = [];
  for (const name of new Set([...run, ...probes])) {
    for (const { file, specifier } of await bareImportsFrom(new URL(name, SCRIPTS))) {
      if (!resolvesWithout(specifier, installed)) unresolved.push(`${file}: ${specifier}`);
    }
  }
  assertEquals([...new Set(unresolved)], [], "imports storybook/package.json cannot resolve");
});

Deno.test("probe imports: a bare workspace or std name is caught, an installed package or scheme is not", () => {
  const installed = new Set(["playwright", "@storybook/react-vite", "vite"]);
  assertEquals(resolvesWithout("@notorious/common", installed), false);
  assertEquals(resolvesWithout("@std/path", installed), false);
  assertEquals(resolvesWithout("@storybook", installed), false, "a scope alone is no package");
  assertEquals(resolvesWithout("", installed), false);
  assertEquals(resolvesWithout("__proto__", installed), false);
  assertEquals(resolvesWithout("playwright", installed), true);
  assertEquals(resolvesWithout("playwright/test", installed), true);
  assertEquals(resolvesWithout("@storybook/react-vite/preset", installed), true);
  const addresses = ["node:fs", "npm:storybook@10.6.1", "jsr:@std/path@1", "https://x.y/z.ts"];
  for (const address of addresses) {
    assertEquals(resolvesWithout(address, installed), true, address);
  }
});

Deno.test("probe imports: imports and re-exports are read, comments and strings that only look alike are not", () => {
  // Real imports and re-exports of every shape, with look-alikes in comments, strings and types.
  const source = [
    'import { delay } from "../../packages/common/module.ts";',
    'import { type Page, chromium } from "playwright";',
    'import type { Gone } from "playwright-types";',
    'export type { Gone2 } from "./gone2.ts";',
    "import type {",
    "  Many,",
    '} from "./many.ts";',
    'export { x } from "./x.ts";',
    'import "./sideEffect.ts";',
    'const later = await import("@notorious/common");',
    "const words = 'we import nothing from here';",
    '}export * from "./star.ts";',
    "/**",
    ' * import type { WORDS } from "../words.ts";',
    " */",
    '// import { gone } from "./gone.ts";',
    'const url = "https://example.com/x";',
  ].join("\n");
  assertEquals(specifiersOf(source), [
    "../../packages/common/module.ts",
    "playwright",
    "./x.ts",
    "./sideEffect.ts",
    "@notorious/common",
    "./star.ts",
  ]);
});

Deno.test("probe imports: a comment opener inside a string or a template hides no import", () => {
  const source = [
    'const glob = "src/**/*.ts";',
    'import { real } from "pkg-after-glob";',
    'const tail = "*/";',
    "const template = `/* ${1} `;",
    'import { second } from "pkg-after-template";',
    'const url = "https://example.com/a//b";',
    'import { third } from "pkg-after-url";',
    '// a comment with a quote \' and an import { x } from "hidden"',
    'import { fourth } from "pkg-after-quote-comment";',
    '/* a block with a quote " and */ import { fifth } from "pkg-after-block";',
    "const unterminated = 'it is \\' fine';",
    'import { sixth } from "pkg-last";',
  ].join("\n");
  // Only the real imports come back, in order; a string never ends or starts a comment.
  assertEquals(specifiersOf(source), [
    "pkg-after-glob",
    "pkg-after-template",
    "pkg-after-url",
    "pkg-after-quote-comment",
    "pkg-after-block",
    "pkg-last",
  ]);
  assertEquals(specifiersOf('/* never closed import x from "gone";'), []);
  assertEquals(specifiersOf('const open = "never closed'), []);
});
