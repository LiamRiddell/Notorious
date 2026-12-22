/**
 * @module
 *
 * The `typed-errors` rule of docs/style-guide.md (ADR-0321, ADR-0326). Every error Notorious
 * throws is a `NotoriousError` with a registered code, so the watchdog can tell what failed and
 * what to do, and no error is swallowed. The rule has no allowance and no exceptions; it finds,
 * in the shipped code under `packages/`, `apps/`, `tools/`, `storybook/` and `benchmarks/`:
 *
 * - a plain `new Error(...)` or `Error(...)`, thrown or rejected, which carries no code, part or
 *   recovery;
 * - a built-in error made by hand: `new TypeError(...)`, `new RangeError(...)` and the rest of
 *   the platform's errors, `DOMException` among them;
 * - a class that extends `Error` or a built-in error directly, and a class that extends
 *   `NotoriousError` directly: the one class over `Error` is `NotoriousError` itself, in the
 *   errors module, and every other error extends a standard class;
 * - a `catch {` that binds nothing, a `catch (error) {}` with nothing inside, and a
 *   `catch (_error)` bound with an underscore: each drops what it caught;
 * - a promise handler that takes no error or an underscore one, `.catch(() => {})`,
 *   `.catch(() => null)`, `.catch((_error) => fallback)` and the second handler of
 *   `.then(done, () => ...)`: each answers without looking at what failed.
 *
 * A catch handles an error by its class or its code and throws the rest on (`ignoreExpected`,
 * `fallbackWhenExpected`), or hands it to the log (`logError`, `logFailure`, `loggedFallback`,
 * `UnexpectedError.from`). The lint rule `no-unused-vars` holds every other catch binding to
 * being used. Tests, stories and fixtures are left out: they throw to fail a test, not to be
 * recovered. Text inside strings is never code: the JavaScript written as text for the page
 * (`tools/bundlePage.ts`, `tools/pageDev.ts`) is out of the rule's reach, and ADR-0326 says why.
 */
import type { ScannedLine } from "./scanner.ts";
import type { Violation } from "./rules.ts";

/**
 * The kinds of untyped error the rule finds.
 */
export type UntypedErrorKind =
  | "plain-error"
  | "built-in-error"
  | "extends-error"
  | "extends-base"
  | "bare-catch"
  | "empty-catch"
  | "unused-catch"
  | "swallowing-handler";

/**
 * One untyped error in a file.
 */
export interface UntypedError {
  /**
   * The line, counted from 1.
   */
  readonly line: number;
  readonly kind: UntypedErrorKind;
}

/**
 * The platform's own error classes, which shipped code never makes or extends by hand.
 */
const BUILT_IN = "(?:TypeError|RangeError|SyntaxError|ReferenceError|EvalError|URIError|" +
  "AggregateError|DOMException)";

/**
 * Each kind found by one pattern over a file's code, with the code joined by line breaks so a
 * form written across lines is found too.
 */
const PATTERNS: readonly (readonly [UntypedErrorKind, RegExp])[] = [
  ["plain-error", /(?<![\w$.])(?:new\s+)?Error\s*\(/g],
  ["built-in-error", new RegExp(`(?<![\\w$.])(?:new\\s+)?${BUILT_IN}\\s*\\(`, "g")],
  [
    "extends-error",
    new RegExp(`(?<![\\w$.])extends\\s+(?:globalThis\\s*\\.\\s*)?(?:Error|${BUILT_IN})\\b`, "g"),
  ],
  ["extends-base", /(?<![\w$.])extends\s+NotoriousError\b/g],
  ["bare-catch", /(?<![\w$.])catch\s*\{/g],
  ["empty-catch", /(?<![\w$.])catch\s*\([^)]*\)\s*\{\s*\}/g],
  ["unused-catch", /(?<![\w$.])catch\s*\(\s*_/g],
  // A promise handler that takes no error, or one bound with an underscore.
  [
    "swallowing-handler",
    /\.catch\s*\(\s*(?:async\s+)?(?:\(\s*(?:_[\w$]*)?\s*(?::[^)]*)?\)\s*(?::[^=]*)?=>|_[\w$]*\s*=>|function\s*[\w$]*\s*\(\s*(?:_[\w$]*)?\s*(?::[^)]*)?\))/g,
  ],
];

/**
 * The one class over `Error`: `NotoriousError`, in the slim errors module. It is the definition
 * of the base, not an allowance: every other error class extends a standard class over it.
 */
const BASE_CLASS = {
  path: "packages/validation/src/errors/notoriousError.ts",
  declaration: /(?<![\w$.])class\s+NotoriousError\s+extends\s+Error\b/g,
  standard: /(?<![\w$.])class\s+[A-Z][\w$]*Error\s+extends\s+NotoriousError\b/g,
};

/**
 * The untyped errors in scanned TypeScript: code with strings and comments apart, so a message
 * that says "new Error(" is never counted.
 */
export function findUntypedErrors(
  lines: readonly ScannedLine[],
  path = "",
): UntypedError[] {
  return findInCode(lines.map((scanned) => scanned.code), path);
}

/**
 * The untyped errors in a file the scanner does not read (a `.tsx` file), from its lines with
 * their `//` comments taken off. JSX text rarely says `new Error(`, and when it does the rule
 * errs toward asking for a look.
 */
export function findUntypedErrorsInText(text: string, path = ""): UntypedError[] {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/^\s*(?:\/\/|\*|\/\*).*$/, ""));
  return findInCode(lines, path);
}

/**
 * The offsets in `code` that the base class's own declaration and the standard classes over it
 * take, in its own file: those are the definition of the base, never a finding.
 */
function baseOffsets(code: string, path: string): Set<number> {
  const offsets = new Set<number>();
  if (path !== BASE_CLASS.path) return offsets;
  for (const pattern of [BASE_CLASS.declaration, BASE_CLASS.standard]) {
    for (const match of code.matchAll(pattern)) {
      offsets.add(match.index + match[0].lastIndexOf("extends"));
    }
  }
  return offsets;
}

/**
 * Every untyped error in lines of code, in line order.
 */
function findInCode(code: readonly string[], path: string): UntypedError[] {
  const joined = code.join("\n");
  const starts = lineStarts(code);
  const base = baseOffsets(joined, path);
  const out: UntypedError[] = [];
  for (const [kind, pattern] of PATTERNS) {
    for (const match of joined.matchAll(pattern)) {
      const at = kind.startsWith("extends") ? match.index + match[0].indexOf("extends") : -1;
      if (base.has(at)) continue;
      out.push({ line: lineOf(starts, match.index), kind });
    }
  }
  for (const offset of swallowingThens(joined)) {
    out.push({ line: lineOf(starts, offset), kind: "swallowing-handler" });
  }
  return out.sort((first, second) => first.line - second.line);
}

/**
 * The offset each line starts at in the joined code.
 */
function lineStarts(code: readonly string[]): number[] {
  const starts: number[] = [];
  let offset = 0;
  for (const line of code) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return starts;
}

/**
 * The line, counted from 1, of `offset` in the joined code.
 */
function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((starts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

/**
 * A rejection handler that takes no error, or one bound with an underscore.
 */
const IGNORING_HANDLER =
  /^\s*(?:async\s+)?(?:\(\s*(?:_[\w$]*)?\s*(?::[^)]*)?\)\s*(?::[^=]*)?=>|_[\w$]*\s*=>|function\s*[\w$]*\s*\(\s*(?:_[\w$]*)?\s*(?::[^)]*)?\))/;

/**
 * The offsets of each `.then(done, rejected)` whose rejection handler ignores what failed.
 */
function swallowingThens(code: string): number[] {
  const out: number[] = [];
  for (const match of code.matchAll(/\.then\s*\(/g)) {
    const second = secondArgument(code, match.index + match[0].length);
    if (second !== undefined && IGNORING_HANDLER.test(second)) out.push(match.index);
  }
  return out;
}

/**
 * The text of the second argument of the call whose arguments start at `start`, up to the end
 * of the call or a third argument, or undefined for a call with one argument.
 */
function secondArgument(code: string, start: number): string | undefined {
  let depth = 0;
  let second = -1;
  for (let index = start; index < code.length; index++) {
    const character = code[index];
    if (character === "(" || character === "[" || character === "{") depth += 1;
    else if (character === ")" || character === "]" || character === "}") {
      if (depth === 0) return second === -1 ? undefined : code.slice(second, index);
      depth -= 1;
    } else if (character === "," && depth === 0) {
      if (second !== -1) return code.slice(second, index);
      second = index + 1;
    }
  }
  return undefined;
}

/**
 * True for a file the rule reads: shipped TypeScript under `packages/`, `apps/`, `tools/`,
 * `storybook/` or `benchmarks/`, not a test, a story or a test fixture.
 */
export function typedErrorsAreChecked(path: string): boolean {
  if (!/^(?:packages|apps|tools|storybook|benchmarks)\//.test(path)) return false;
  if (!/\.tsx?$/.test(path) || /(?:^|\/)node_modules\//.test(path)) return false;
  return !/(?:^|\/)(?:tests|stories|fixtures)\//.test(path) &&
    !/\.(?:test|stories)\.tsx?$/.test(path);
}

/**
 * What each kind is, and what to write instead.
 */
const ADVICE: Readonly<Record<UntypedErrorKind, string>> = {
  "plain-error":
    "a plain Error; throw a NotoriousError (or a subclass) with a registered code (errors.md)",
  "built-in-error":
    "a built-in error made by hand; throw the standard class that says what failed (errors.md)",
  "extends-error":
    "a class over Error or a built-in error; extend the closest standard class (errors.md)",
  "extends-base":
    "a class over NotoriousError itself; extend the closest standard class (errors.md)",
  "bare-catch":
    "a catch that binds nothing; handle the error by its class or code, or hand it to the log",
  "empty-catch": "an empty catch; handle the error by its class or code, or hand it to the log",
  "unused-catch":
    "a catch that drops its error; name the failure it expects (ignoreExpected) or log it",
  "swallowing-handler":
    "a handler that drops its error; name the failure it expects (fallbackWhenExpected) or log " +
    "it (loggedFallback)",
};

/**
 * The `typed-errors` findings for one file: every untyped error it holds, each on its line.
 */
export function checkTypedErrors(path: string, found: readonly UntypedError[]): Violation[] {
  return found.map((untyped) => ({
    path,
    line: untyped.line,
    rule: "typed-errors",
    message: ADVICE[untyped.kind],
  }));
}
