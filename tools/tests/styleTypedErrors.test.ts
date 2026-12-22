/**
 * @module
 *
 * Tests of the `typed-errors` style rule (ADR-0321, ADR-0326): every banned form is found in
 * shipped code, written on one line or across several, and nowhere else (strings, patterns,
 * comments, tests); the one class over `Error` is `NotoriousError` in its own file; the rule has
 * no allowance, and none can come back; the repository holds no finding; and hostile sources are
 * read in time.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import {
  checkTypedErrors,
  findUntypedErrors,
  findUntypedErrorsInText,
  typedErrorsAreChecked,
} from "../style/typedErrors.ts";
import { checkSourceTypedErrors, listFiles, REPOSITORY_ROOT } from "../style/main.ts";
import { scanTypeScript } from "../style/scanner.ts";

/**
 * The kinds of untyped error found in a TypeScript source, line by line.
 */
function kinds(source: string, path = "packages/app/src/file.ts"): string[] {
  return findUntypedErrors(scanTypeScript(source), path).map((found) =>
    `${found.line} ${found.kind}`
  );
}

Deno.test("typed errors: each banned form is found on its line", () => {
  // One line for each form the rule bans: made errors, classes over Error, and catches and
  // handlers that drop what they caught.
  const source = [
    'throw new Error("plain");',
    'return Promise.reject(new Error("rejected"));',
    'throw new TypeError("not an object");',
    'throw new RangeError("too far");',
    "class Refusal extends Error {}",
    "try { run(); } catch {",
    "} catch (error) {}",
    "} catch (_refused) {",
    "promise.catch(() => {});",
    "promise.catch(() => null);",
    "promise.catch(() => undefined);",
    "promise.catch((_error) => fallback);",
    "promise.then(done, () => fallback);",
    "class Own extends NotoriousError {}",
    'throw Error("called");',
    "throw new SyntaxError(text);",
    'throw new DOMException("no", "NotAllowedError");',
    "class Look extends globalThis.Error {}",
    "promise.catch(async () => retry());",
    "promise.catch(function () { return 1; });",
  ].join("\n");
  assertEquals(kinds(source), [
    "1 plain-error",
    "2 plain-error",
    "3 built-in-error",
    "4 built-in-error",
    "5 extends-error",
    "6 bare-catch",
    "7 empty-catch",
    "8 unused-catch",
    "9 swallowing-handler",
    "10 swallowing-handler",
    "11 swallowing-handler",
    "12 swallowing-handler",
    "13 swallowing-handler",
    "14 extends-base",
    "15 plain-error",
    "16 built-in-error",
    "17 built-in-error",
    "18 extends-error",
    "19 swallowing-handler",
    "20 swallowing-handler",
  ]);
});

Deno.test("typed errors: a form written across lines is found where it starts", () => {
  const source = [
    "promise.catch(",
    "  () => {},",
    ");",
    "try {",
    "  run();",
    "} catch (error) {",
    "  // a comment is no handling",
    "}",
    "promise.then(",
    "  (value) => use(value),",
    "  () => null,",
    ");",
  ].join("\n");
  assertEquals(kinds(source), ["1 swallowing-handler", "6 empty-catch", "9 swallowing-handler"]);
});

Deno.test("typed errors: a catch that looks at its error is not found", () => {
  const source = [
    'throw new VaultRestarted("typed");',
    "} catch (error) {",
    "  ignoreExpected(error, SyntaxError);",
    "}",
    "promise.catch((error) => handle(error));",
    "promise.catch((error: unknown) => fallbackWhenExpected(error, null, DOMException));",
    "promise.catch(reportError);",
    "promise.then(done, (error) => loggedFallback(error, null, 'core'));",
    "promise.then(done);",
    "if (error instanceof TypeError) return null;",
    "const failures = [BridgeError, FormatError];",
    "class Refused extends InvalidOperationError {}",
  ].join("\n");
  assertEquals(kinds(source), []);
});

Deno.test("typed errors: text in strings, patterns and comments is never code", () => {
  const source = [
    'const words = "throw new Error(x) and catch {} and .catch(() => {})";',
    "const pattern = /new Error\\(|extends Error/;",
    "// a comment may say new Error( and catch { and catch (_x)",
    "const template = `catch { ${1} } new TypeError(`;",
    "const named = new TypeErrorLike(); const member = thing.new Error;",
    "const script = 'throw new Error(\"the second script asked for \"+name)';",
  ].join("\n");
  assertEquals(kinds(source), []);
});

Deno.test("typed errors: the one class over Error is NotoriousError, in its own file", () => {
  const base = "packages/validation/src/errors/notoriousError.ts";
  const source = [
    "export abstract class NotoriousError extends Error {}",
    "export class FormatError extends NotoriousError {}",
    "export class Odd extends Error {}",
  ].join("\n");
  // In its own file the base and the standard classes over it are the definition; any other
  // class over Error there is still found.
  assertEquals(kinds(source, base), ["3 extends-error"]);
  // Anywhere else every one of them is found.
  assertEquals(kinds(source), ["1 extends-error", "2 extends-base", "3 extends-error"]);
});

Deno.test("typed errors: a .tsx file is read without its comment lines", () => {
  const source = [
    "// throw new Error(in a comment)",
    " * catch { in a doc comment",
    'if (bad) throw new Error("x");',
    "void save().catch(() => {});",
  ].join("\n");
  assertEquals(
    findUntypedErrorsInText(source, "packages/app/src/view.tsx").map((found) => found.line),
    [3, 4],
  );
});

Deno.test("typed errors: shipped code under every folder is checked, tests are not", () => {
  // Shipped code in every folder the rule reads.
  for (
    const path of [
      "packages/core/src/supervisor.ts",
      "apps/desktop/coreHost.ts",
      "packages/app/src/app.tsx",
      "tools/bundlePage.ts",
      "storybook/harness/fakeBoard/fakeBoard.ts",
      "storybook/scripts/toolbarProbe.ts",
      "benchmarks/rendering.ts",
    ]
  ) {
    assert(typedErrorsAreChecked(path), path);
  }
  // Tests, stories, fixtures and anything that is not TypeScript are left out.
  for (
    const path of [
      "packages/core/tests/supervisor.test.ts",
      "packages/app/stories/screens.stories.tsx",
      "apps/desktop/tests/fixtures/broken.ts",
      "tools/tests/styleTypedErrors.test.ts",
      "storybook/tests/harness.test.ts",
      "packages/core/src/notes.md",
      "docs/architecture/errors.md",
    ]
  ) {
    assertFalse(typedErrorsAreChecked(path), path);
  }
});

Deno.test("typed errors: every finding is reported on its line, with no allowance", () => {
  const found = findUntypedErrors(scanTypeScript('throw new Error("a");\ntry {} catch {}'));
  const violations = checkTypedErrors("packages/app/src/app.tsx", found);
  assertEquals(violations.map((violation) => violation.line), [1, 2]);
  assert(violations.every((violation) => violation.rule === "typed-errors"));
});

Deno.test("typed errors: the allowance is gone and cannot come back", async () => {
  // The file that once listed the files written before the rule is deleted for good.
  const allowance = join(REPOSITORY_ROOT, "tools/style/typedErrorsBeforeTheRule.ts");
  assertFalse(await Deno.stat(allowance).then(() => true, (error) => missing(error)));
  // The rule takes a file's findings and nothing else, so no list can let one through.
  assertEquals(checkTypedErrors.length, 2);
  const rule = await Deno.readTextFile(join(REPOSITORY_ROOT, "tools/style/typedErrors.ts"));
  const imported = [...rule.matchAll(/^import[^;]*from "([^"]+)";/gm)].map((match) => match[1]);
  assertEquals(imported, ["./scanner.ts", "./rules.ts"]);
  assertFalse(/ReadonlyMap<string, number>|BeforeTheRule/.test(rule));
});

/**
 * False for a file that is not there; anything else that failed is thrown on.
 */
function missing(error: unknown): false {
  if (error instanceof Deno.errors.NotFound) return false;
  throw error;
}

Deno.test("typed errors: hostile: prototype names as paths are checked like any other", () => {
  const found = [{ line: 1, kind: "plain-error" as const }];
  for (const word of PROTOTYPE_WORDS) assertEquals(checkTypedErrors(word, found).length, 1);
});

Deno.test("typed errors: hostile: a huge line of catches is read in time", () => {
  const started = performance.now();
  const found = findUntypedErrors(scanTypeScript("catch {".repeat(50_000)));
  assertEquals(found.length, 50_000);
  const handlers = findUntypedErrors(scanTypeScript(".then(a, () => b)".repeat(20_000)));
  assertEquals(handlers.length, 20_000);
  assertFasterThan(performance.now() - started, 4_000, "the time limit");
});

Deno.test("typed errors: the repository holds no untyped error anywhere", async () => {
  const findings: string[] = [];
  for (const path of await listFiles(REPOSITORY_ROOT, new Set([".ts", ".tsx"]))) {
    if (!typedErrorsAreChecked(path)) continue;
    const text = await Deno.readTextFile(join(REPOSITORY_ROOT, path));
    for (const violation of checkSourceTypedErrors(path, text)) {
      findings.push(`${violation.path}:${violation.line} ${violation.message}`);
    }
  }
  assertEquals(findings, []);
});
