/**
 * @module
 *
 * Tests of the errors split (ADR-0326): the slim entry every layer imports, the page included,
 * reaches no schema, no wire reading, no log and no library, and runs nothing as it loads; a
 * script that makes one `FormatError` carries the base, that class and its codes, and nothing of
 * the heavy module; and the heavy entry is where reading back, logging and capture live.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { dirname, fromFileUrl, join, toFileUrl } from "@std/path";
import * as slim from "../errors.ts";
import * as heavy from "../errorReports.ts";
import { removeWithRetry } from "#test-kit";

/**
 * The validation package's folder.
 */
const PACKAGE = fromFileUrl(new URL("../", import.meta.url));

/**
 * The modules only the heavy entry may reach: the schemas, the wire reading, the log and
 * capture, and the validation library behind the schemas.
 */
const HEAVY_MODULES = [
  "src/errors/errorSchemas.ts",
  "src/errors/errorRead.ts",
  "src/errors/errorLog.ts",
  "src/errors/errorCapture.ts",
  "src/reading.ts",
  "src/values.ts",
  "src/shapes.ts",
  "src/schema.ts",
];

/**
 * The modules a file imports for their values (type-only imports leave nothing in a bundle), as
 * paths relative to the package, and the bare specifiers it imports.
 */
async function importsOf(path: string): Promise<{ local: string[]; bare: string[] }> {
  const text = await Deno.readTextFile(join(PACKAGE, path));
  const local: string[] = [];
  const bare: string[] = [];
  const statements = /^(import|export)\s+(type\s+)?[^;]*?from\s+"([^"]+)";/gms;
  for (const match of text.matchAll(statements)) {
    const specifier = match[3] ?? "";
    if (match[2] !== undefined) continue;
    if (!specifier.startsWith(".")) bare.push(specifier);
    else local.push(join(dirname(path), specifier).replaceAll("\\", "/"));
  }
  return { local, bare };
}

/**
 * Every module the file at `entry` reaches by value imports, and every bare specifier among them.
 */
async function graphOf(entry: string): Promise<{ modules: Set<string>; bare: Set<string> }> {
  const modules = new Set<string>();
  const bare = new Set<string>();
  const waiting = [entry];
  while (waiting.length > 0) {
    const next = waiting.pop() ?? "";
    if (modules.has(next)) continue;
    modules.add(next);
    const found = await importsOf(next);
    for (const specifier of found.bare) bare.add(specifier);
    waiting.push(...found.local);
  }
  return { modules, bare };
}

Deno.test("errors split: the slim entry reaches no schema, no log and no library", async () => {
  const { modules, bare } = await graphOf("errors.ts");
  for (const module of HEAVY_MODULES) assertFalse(modules.has(module), module);
  // Nothing outside the package: not Valibot, not the standard library.
  assertEquals([...bare], []);
  // The heavy entry is the one that reaches them.
  const reports = await graphOf("errorReports.ts");
  for (const module of HEAVY_MODULES.slice(0, 4)) assert(reports.modules.has(module), module);
});

Deno.test("errors split: each entry holds its own half, and no name is in both", () => {
  for (const name of ["fromWire", "toLogEntry", "logError", "routeErrorLog", "captureErrors"]) {
    assert(Object.hasOwn(heavy, name), name);
    assertFalse(Object.hasOwn(slim, name), name);
  }
  for (const name of ["FormatError", "toWire", "ignoreExpected", "isNotoriousError"]) {
    assert(Object.hasOwn(slim, name), name);
    assertFalse(Object.hasOwn(heavy, name), name);
  }
  for (const name of Object.keys(heavy)) assertFalse(Object.hasOwn(slim, name), name);
});

/**
 * The text of a minified browser bundle of `source`, written as an entry in a folder of its own.
 */
async function bundled(source: string): Promise<string> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-errors-split-" });
  try {
    const entry = join(folder, "entry.ts");
    const output = join(folder, "entry.js");
    await Deno.writeTextFile(entry, source);
    const run = await new Deno.Command(Deno.execPath(), {
      args: ["bundle", "--platform", "browser", "--minify", "--output", output, entry],
      cwd: PACKAGE,
      stdout: "null",
      stderr: "piped",
    }).output();
    assert(run.success, new TextDecoder().decode(run.stderr));
    return await Deno.readTextFile(output);
  } finally {
    await removeWithRetry(folder);
  }
}

Deno.test("errors split: one FormatError carries its class and codes, nothing heavy", async () => {
  const slimEntry = toFileUrl(join(PACKAGE, "errors.ts")).href;
  const text = await bundled(
    `import { FormatError } from "${slimEntry}";\n` +
      'Reflect.set(globalThis, "made", new FormatError());\n',
  );
  // What it carries is the point, not a byte count (2,620 bytes when the split landed, from 31,106
  // before it): the class and its own codes, and nothing of the other classes or the heavy half.
  // Its own codes are there; another class's codes, the wire reading and the schemas are not.
  assert(text.includes("wire.unreadable"));
  for (const absent of ["vault.restarted", "an error did not read", "accepted forms", "Users"]) {
    assertFalse(text.includes(absent), absent);
  }
});
