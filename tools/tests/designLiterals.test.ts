/**
 * @module
 *
 * Tests of the declared literals (ADR-0506, issue 1747): a file may hold exactly the number of
 * color or opacity literals its declaration names, each with a reason it cannot be a token. More
 * findings than declared stand in full, fewer are a stale declaration, and another file or rule
 * is untouched. The repository holds no finding of the color and opacity rules once the table is
 * applied, which proves each declared count is exact and each declared file exists.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  DECLARED_LITERALS,
  type DeclaredLiterals,
  withoutDeclared,
} from "../style/designLiterals.ts";
import { checkRepository, REPOSITORY_ROOT } from "../style/main.ts";
import type { Violation } from "../style/rules.ts";

const PATH = "packages/canvas/src/example.ts";
const TABLE: readonly DeclaredLiterals[] = [
  { path: PATH, rule: "token-colors", count: 2, reason: "Drawn in numbers." },
];

/**
 * A finding of `rule` at `line` of `path`.
 */
function found(rule: Violation["rule"], line: number, path = PATH): Violation {
  return { path, line, rule, message: "m" };
}

Deno.test("declared literals: the declared number of findings is taken out", () => {
  const colors = [found("token-colors", 1), found("token-colors", 2)];
  assertEquals(withoutDeclared(PATH, colors, TABLE), []);
});

Deno.test("declared literals: a new literal among the declared ones stands with all of them", () => {
  const colors = [found("token-colors", 1), found("token-colors", 2), found("token-colors", 3)];
  assertEquals(withoutDeclared(PATH, colors, TABLE), colors);
});

Deno.test("declared literals: fewer than declared is a stale declaration, at line 0", () => {
  const stale = withoutDeclared(PATH, [found("token-colors", 1)], TABLE);
  assertEquals(stale.length, 1);
  assertEquals(stale[0]?.line, 0);
  assertStringIncludes(stale[0]?.message ?? "", "holds 2 but the file has 1");
  // A file that no longer has any is stale too, even with no finding at all.
  assertEquals(withoutDeclared(PATH, [], TABLE).length, 1);
});

Deno.test("declared literals: another rule or another file is left as it is", () => {
  const others = [found("token-opacity", 1), found("token-scale", 2)];
  const mixed = [...others, found("token-colors", 3), found("token-colors", 4)];
  assertEquals(withoutDeclared(PATH, mixed, TABLE), others);
  const elsewhere = [found("token-colors", 1, "packages/app/src/panel.tsx")];
  assertEquals(withoutDeclared("packages/app/src/panel.tsx", elsewhere, TABLE), elsewhere);
  assertEquals(withoutDeclared("packages/app/src/panel.tsx", [], TABLE), []);
});

Deno.test("declared literals: every entry has a path, a count of at least one and a reason", () => {
  const seen = new Set<string>();
  for (const entry of DECLARED_LITERALS) {
    assert(entry.path.startsWith("packages/"), entry.path);
    assert(Number.isInteger(entry.count) && entry.count >= 1, entry.path);
    assert(entry.reason.trim().length >= 20, `${entry.path} needs a reason`);
    const key = `${entry.path} ${entry.rule}`;
    assert(!seen.has(key), `${key} is declared twice`);
    seen.add(key);
  }
});

Deno.test("declared literals: the repository holds no color or opacity finding past the table", async () => {
  const left = (await checkRepository(REPOSITORY_ROOT)).filter((violation) =>
    violation.rule === "token-colors" || violation.rule === "token-opacity"
  );
  assertEquals(left, []);
});
