/**
 * @module
 *
 * Tests of the `no-escape-hatches` style rule (ADR-0044): the `any` type, comments that turn a
 * rule off, type assertions and non-null assertions are found in code and nowhere else; files
 * written before the rule keep to their allowance; and hostile sources are read in time.
 */
import { assert, assertEquals } from "@std/assert";
import {
  checkEscapeHatches,
  type EscapeHatch,
  findEscapeHatches,
  findRuleSwitches,
} from "../style/escapeHatches.ts";
import { ESCAPE_HATCHES_BEFORE_THE_RULE } from "../style/escapeHatchesBeforeTheRule.ts";
import { checkRepository, checkSourceEscapeHatches, REPOSITORY_ROOT } from "../style/main.ts";
import { scanTypeScript } from "../style/scanner.ts";
import { assertFasterThan } from "#test-kit";

/**
 * The kinds of escape hatch found in a TypeScript source, line by line.
 */
function kinds(source: string): string[] {
  return findEscapeHatches(scanTypeScript(source)).map((hatch) => `${hatch.line} ${hatch.kind}`);
}

Deno.test("escape hatches: each kind is found on its line", () => {
  const source = [
    "const value: any = read();",
    "// deno-lint-ignore no-console",
    "const shape = value as Shape;",
    "const first = list[0]!;",
    "const fine = 1;",
  ].join("\n");
  assertEquals(kinds(source), ["1 any", "2 rule-switch", "3 cast", "4 non-null"]);
});

Deno.test("escape hatches: every way to turn a checker off is found", () => {
  for (
    const comment of [
      "// deno-lint-ignore no-explicit-any",
      "// deno-lint-ignore-file",
      "// deno-fmt-ignore",
      "// @ts-ignore",
      "// @ts-expect-error",
      "// @ts-nocheck",
      "/* eslint-disable */",
      "// biome-ignore lint: reason",
      "// prettier-ignore",
    ]
  ) {
    assertEquals(kinds(comment), ["1 rule-switch"], comment);
  }
});

Deno.test("escape hatches: casts in every position are found", () => {
  for (
    const line of [
      "const a = value as Shape;",
      "const b = (value as Record<string, unknown>)[key];",
      'const c = "text" as Kind;',
      "const d = list[0] as number;",
      "const e = call() as { x: number };",
      "const f = value as unknown as Other;",
      "const g = first!.second as Third;",
    ]
  ) {
    assert(kinds(line).some((kind) => kind.endsWith("cast")), line);
  }
  assertEquals(kinds("const long = something\n  as Shape;"), ["2 cast"]);
});

Deno.test("escape hatches: as const, renames and look-alikes are not escape hatches", () => {
  const source = [
    'import * as path from "@std/path";',
    'import { join as joinPath, type Shape as Form } from "./shapes.ts";',
    "import {",
    "  first as one,",
    "  second as two,",
    '} from "./numbers.ts";',
    'export { joinPath as join } from "./paths.ts";',
    'export * as shapes from "./shapes.ts";',
    'export type { Form as Shape } from "./shapes.ts";',
    'const KINDS = ["a", "b"] as const;',
    "const any1 = Promise.any([one]);",
    "if (left !== right && left != null && !done) skip();",
    "const company = { anyone: true, many: 2 };",
  ].join("\n");
  assertEquals(kinds(source), []);
});

Deno.test("escape hatches: text in strings, patterns and comments is never code", () => {
  const source = [
    'const words = "value as Shape, any, list[0]!";',
    "const template = `${count} as many`;",
    "const pattern = /x as y!/;",
    "// a value as Shape is a cast; any is a type; this explains them",
    "/**",
    " * Read the value as text, then check any field.",
    " */",
  ].join("\n");
  assertEquals(kinds(source), []);
});

Deno.test("escape hatches: a .tsx file is read for rule switches only", () => {
  const source = [
    "// deno-lint-ignore no-explicit-any",
    "<p>Save as PDF, any time</p>",
    "{/* @ts-ignore */}",
    "const value = raw as Shape;",
  ].join("\n");
  assertEquals(findRuleSwitches(source).map((hatch) => hatch.line), [1, 3]);
  assertEquals(checkSourceEscapeHatches("brand/new.tsx", source).length, 2);
});

Deno.test("escape hatches: a file with no allowance reports each one", () => {
  const hatches: EscapeHatch[] = [{ line: 3, kind: "cast" }, { line: 9, kind: "any" }];
  const found = checkEscapeHatches("packages/new/src/fresh.ts", hatches, new Map());
  assertEquals(found.map((violation) => violation.line), [3, 9]);
  assert(found.every((violation) => violation.rule === "no-escape-hatches"));
  assert(found[0]?.message.includes("schema"));
});

Deno.test("escape hatches: an allowance caps a file written before the rule", () => {
  const allowances = new Map([["old.ts", 2]]);
  const two: EscapeHatch[] = [{ line: 1, kind: "cast" }, { line: 2, kind: "non-null" }];
  assertEquals(checkEscapeHatches("old.ts", two, allowances), []);
  assertEquals(checkEscapeHatches("old.ts", two.slice(1), allowances), []);
  const three = [...two, { line: 7, kind: "cast" } satisfies EscapeHatch];
  const [over, ...rest] = checkEscapeHatches("old.ts", three, allowances);
  assertEquals(rest, []);
  assertEquals(over?.line, 0);
  assert(over?.message.includes("lines 1, 2, 7"));
  assert(over?.message.includes("never raise the allowance"));
});

Deno.test("escape hatches: hostile: prototype names as paths have no allowance", () => {
  const hatch: EscapeHatch[] = [{ line: 1, kind: "any" }];
  for (const path of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assertEquals(checkEscapeHatches(path, hatch).length, 1, path);
  }
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("escape hatches: hostile: a huge source is read quickly", () => {
  const line = "const value = (list[0] as Shape)!.field; // deno-lint-ignore no-console\n";
  const started = performance.now();
  const found = findEscapeHatches(scanTypeScript(line.repeat(20_000)));
  assertEquals(found.length, 60_000);
  assertFasterThan(performance.now() - started, 5_000, "20,000 lines in under five seconds");
});

Deno.test("escape hatches: edge: empty sources, Windows line ends and odd spacing", () => {
  assertEquals(kinds(""), []);
  assertEquals(kinds("\n\n\n"), []);
  assertEquals(kinds("const a = b as C;\r\nconst d = e!;\r\n"), ["1 cast", "2 non-null"]);
  assertEquals(kinds("const a = b   as   C;"), ["1 cast"]);
  assertEquals(kinds("const asset = cast as;"), []);
});

Deno.test("escape hatches: the allowance list only holds positive counts", () => {
  for (const [path, count] of ESCAPE_HATCHES_BEFORE_THE_RULE) {
    assert(Number.isSafeInteger(count) && count > 0, `${path}: ${count}`);
    assert(/\.tsx?$/.test(path), path);
  }
});

Deno.test("escape hatches: the repository keeps to its allowances", async () => {
  const found = (await checkRepository(REPOSITORY_ROOT)).filter((violation) =>
    violation.rule === "no-escape-hatches"
  );
  assertEquals(found, []);
});
