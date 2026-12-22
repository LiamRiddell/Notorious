/**
 * @module
 *
 * The `no-escape-hatches` rule of docs/style-guide.md (ADR-0044). An escape hatch is code that
 * tells a checker to look away instead of satisfying it: the `any` type, a comment that turns
 * a lint, format or type rule off, a type assertion (`value as Shape`) and a non-null
 * assertion (`value!`). Each one is a place where the types say something nobody proved, so
 * none is written. A value from outside is read through a schema (ADR-0045), and a value the
 * compiler cannot narrow is narrowed with a check it can follow.
 *
 * Files written before the rule hold at most the number of escape hatches listed for them in
 * `escapeHatchesBeforeTheRule.ts`; every other file holds none.
 */
import type { ScannedLine } from "./scanner.ts";
import type { Violation } from "./rules.ts";
import { ESCAPE_HATCHES_BEFORE_THE_RULE } from "./escapeHatchesBeforeTheRule.ts";

/**
 * The kinds of escape hatch the rule finds.
 */
export type EscapeHatchKind = "any" | "rule-switch" | "cast" | "non-null";

/**
 * One escape hatch in a file.
 */
export interface EscapeHatch {
  /**
   * The line, counted from 1.
   */
  readonly line: number;
  readonly kind: EscapeHatchKind;
}

/**
 * Comments that switch a checker off: Deno's lint and format ignores, TypeScript's ignores,
 * and the same from the tools other projects use, in case one is pasted in.
 */
const RULE_SWITCH =
  /^(?:deno-lint-ignore|deno-fmt-ignore|@ts-ignore|@ts-expect-error|@ts-nocheck|eslint-disable|biome-ignore|prettier-ignore)\b/;

/**
 * The `any` type: the word on its own, not a member such as `Promise.any`.
 */
const ANY_TYPE = /(?<![\w$.])any(?![\w$])/;

/**
 * A type assertion after a value: `value as Shape`, but not `as const`, which only keeps a
 * literal's exact type and asserts nothing.
 */
const CAST_AFTER_VALUE = /[\w$)\]}"'`!]\s+as\s+(?!const\b)[\w${(\[<"'`]/;

/**
 * A type assertion that starts a line, continuing the expression on the line before.
 */
const CAST_AT_LINE_START = /^\s+as\s+(?!const\b)[\w${(\[<"'`]/;

/**
 * A non-null assertion: `value!` before a member, a call, an index, a separator or the end of
 * the line. A `!` before `=` is part of `!=` or `!==`.
 */
const NON_NULL = /[\w$)\]]!(?!=)(?=[.\[(),;:\s}\]>]|$)/;

/**
 * The start of an import or export clause, whose `as` renames a binding rather than asserting
 * a type: `import * as name`, `import { a as b }`, `export { a as b }`.
 */
const MODULE_CLAUSE = /^\s*(?:import\b|export\s+(?:type\s+)?[{*])/;

/**
 * The escape hatches in scanned TypeScript: code with strings and comments apart.
 */
export function findEscapeHatches(lines: readonly ScannedLine[]): EscapeHatch[] {
  const out: EscapeHatch[] = [];
  let inClause = false;
  lines.forEach((scanned, index) => {
    const line = index + 1;
    const code = scanned.code;
    if (RULE_SWITCH.test(scanned.comment)) out.push({ line, kind: "rule-switch" });
    // An import or export clause may span lines: its `as` renames until the brace closes.
    const opens = !inClause && MODULE_CLAUSE.test(code);
    const clause = inClause || opens;
    if (opens) inClause = code.includes("{") && !code.includes("}");
    else if (inClause && code.includes("}")) inClause = false;
    if (ANY_TYPE.test(code)) out.push({ line, kind: "any" });
    if (!clause && (CAST_AFTER_VALUE.test(code) || CAST_AT_LINE_START.test(code))) {
      out.push({ line, kind: "cast" });
    }
    if (NON_NULL.test(code)) out.push({ line, kind: "non-null" });
  });
  return out;
}

/**
 * The rule-switching comments in a file the scanner does not read (a `.tsx` file, whose JSX
 * text it cannot tell from code): `// deno-lint-ignore` and `{/* @ts-ignore *}` lines.
 */
export function findRuleSwitches(text: string): EscapeHatch[] {
  const out: EscapeHatch[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const comment = raw.match(/^\s*(?:\/\/|\{?\/\*+)\s*(.*)$/)?.[1] ?? "";
    if (RULE_SWITCH.test(comment)) out.push({ line: index + 1, kind: "rule-switch" });
  });
  return out;
}

/**
 * What each kind of escape hatch is, and what to write instead.
 */
const ADVICE: Readonly<Record<EscapeHatchKind, string>> = {
  "any": "the any type; name the type, or take unknown and read it through a schema",
  "rule-switch": "a comment that turns a rule off; change the code so the rule passes",
  "cast": "a type assertion; read the value through a schema or narrow it with a check",
  "non-null": "a non-null assertion; check for the missing value and handle it",
};

/**
 * The `no-escape-hatches` findings for one file: every escape hatch in a file that is
 * allowed none, or one finding for the whole file when it holds more than its allowance.
 */
export function checkEscapeHatches(
  path: string,
  hatches: readonly EscapeHatch[],
  allowances: ReadonlyMap<string, number> = ESCAPE_HATCHES_BEFORE_THE_RULE,
): Violation[] {
  const allowed = allowances.get(path) ?? 0;
  if (hatches.length <= allowed) return [];
  if (allowed === 0) {
    return hatches.map((hatch) => ({
      path,
      line: hatch.line,
      rule: "no-escape-hatches",
      message: ADVICE[hatch.kind],
    }));
  }
  const lines = hatches.map((hatch) => hatch.line).join(", ");
  return [{
    path,
    line: 0,
    rule: "no-escape-hatches",
    message: `${hatches.length} escape hatches (lines ${lines}) where the file was written ` +
      `with ${allowed}; remove the new ones, never raise the allowance`,
  }];
}
