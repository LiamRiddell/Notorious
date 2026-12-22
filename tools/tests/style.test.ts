/**
 * @module
 *
 * Tests of the style check (docs/style-guide.md): the scanner that tells code from comments
 * and strings, and each rule, on code that keeps it, code that breaks it, and hostile input.
 *
 * style-check: this file lists British spellings
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { isAbsolute, join } from "@std/path";
import { TEXT_EDGES } from "#test-kit";
import { scanTypeScript } from "../style/scanner.ts";
import {
  checkMarkdown,
  checkPathNames,
  checkText,
  checkTypeScript,
  declaredNames,
  LIMITS,
  type RuleName,
  words,
} from "../style/rules.ts";
import {
  checkFile,
  countByRule,
  REPOSITORY_ROOT,
  repositoryRootOf,
  SKIPPED_FOLDERS,
} from "../style/main.ts";
import { AMERICAN_SPELLINGS } from "../style/wordLists.ts";

/**
 * The rule names a check reports, in order.
 */
function rules(found: readonly { rule: RuleName }[]): RuleName[] {
  return found.map((violation) => violation.rule);
}

Deno.test("style scanner: strings, templates and patterns are blanked, comments kept apart", () => {
  const lines = scanTypeScript([
    'const text = "a { b"; // the brace is in a string',
    "const pattern = /[/]{2}/g;",
    "const template = `x ${value + 1} { y`;",
    "/* block",
    "   comment */ const after = 1;",
    "const ratio = left / right / 2;",
  ].join("\n"));
  assertEquals(lines[0]?.code.includes("{"), false);
  assertEquals(lines[0]?.comment, "the brace is in a string");
  assertEquals(lines[1]?.code.includes("{2}"), false);
  assert(lines[2]?.code.includes("${value + 1}"), "code inside a template is code");
  assertEquals(lines[2]?.code.includes("{ y"), false);
  assertEquals(lines[3]?.comment, "block");
  assert(lines[4]?.code.includes("const after = 1;"));
  assert(lines[5]?.code.includes("left / right / 2"), "division is not a pattern");
});

Deno.test("style scanner: nested templates and escaped quotes keep their place", () => {
  const lines = scanTypeScript('const a1 = `outer ${`inner ${deep}`} "q\\"" {`;\nconst next = {};');
  assertEquals(lines.length, 2);
  assert(lines[1]?.code.includes("const next = {};"));
});

Deno.test("style scanner: hostile text never throws", () => {
  for (const text of TEXT_EDGES) scanTypeScript(text);
  scanTypeScript("`unterminated ${ {");
  scanTypeScript('"unterminated');
  scanTypeScript("/* unterminated");
});

Deno.test("style words: names split at case changes, underscores and hyphens", () => {
  assertEquals(words("colourRef"), ["colour", "ref"]);
  assertEquals(words("MAX_OP_TEXT"), ["max", "op", "text"]);
  assertEquals(words("CRDTDoc"), ["crdt", "doc"]);
  assertEquals(words("collab-server/mod.ts"), ["collab", "server", "mod", "ts"]);
});

Deno.test("style text: tabs, dash characters, emoji and British spellings are found", () => {
  assertEquals(rules(checkText("a.md", "\tindented")), ["spaces-not-tabs"]);
  assertEquals(rules(checkText("a.md", "one \u2014 two")), ["no-dashes"]);
  assertEquals(rules(checkText("a.md", "one \u2013 two")), ["no-dashes"]);
  assertEquals(rules(checkText("a.md", "ship it \u{1F680}")), ["no-emoji"]);
  assertEquals(
    rules(checkText("a.md", "\u00a9 2026, \u2122")),
    [],
    "copyright and trade mark are text",
  );
  assertEquals(rules(checkText("a.ts", "const colourRef = 1;")), ["american-english"]);
  assertEquals(rules(checkText("a.md", "Maximise the window")), ["american-english"]);
  assertEquals(rules(checkText("a.md", "realistic organization colors")), []);
  assertEquals(
    rules(checkText("a.ts", "// style-check: this file lists British spellings\ncolour")),
    [],
  );
});

Deno.test("style spelling: every British form maps to a different American one", () => {
  for (const [british, american] of AMERICAN_SPELLINGS) {
    assert(british !== american, british);
    assertEquals(british, british.toLowerCase());
  }
  assertEquals(AMERICAN_SPELLINGS.get("minimised"), "minimized");
  assertEquals(AMERICAN_SPELLINGS.get("licence"), "license");
  assertEquals(AMERICAN_SPELLINGS.get("realistic"), undefined);
  assertEquals(AMERICAN_SPELLINGS.get("exercise"), undefined, "-ise in American English too");
});

Deno.test("style markdown: dashes and filler in prose, not in code, lists, tables or quotes", () => {
  assertEquals(rules(checkMarkdown("a.md", "This - that.")), ["no-dashes"]);
  assertEquals(rules(checkMarkdown("a.md", "This -- that.")), ["no-dashes"]);
  assertEquals(rules(checkMarkdown("a.md", "- a list item\n| --- | --- |\n`a - b`")), []);
  assertEquals(rules(checkMarkdown("a.md", "```ts\nconst a = b - c;\n```")), []);
  assertEquals(rules(checkMarkdown("a.md", "A robust design.")), ["plain-language"]);
  assertEquals(rules(checkMarkdown("a.md", 'Avoid "robust" and "this - that".')), []);
  assertEquals(rules(checkMarkdown("a.md", "A write-once file.")), []);
});

Deno.test("style markdown: every architecture page has a Mermaid diagram", () => {
  assertEquals(rules(checkMarkdown("docs/architecture/x.md", "# X\nText.")), ["mermaid-diagrams"]);
  assertEquals(rules(checkMarkdown("docs/architecture/x.md", "```mermaid\nflowchart LR\n```")), []);
  assertEquals(rules(checkMarkdown("docs/product/x.md", "# X")), []);
});

Deno.test("style paths: abbreviated file and folder names are found, shared conventions are not", () => {
  assertEquals(rules(checkPathNames("packages/model/mod.ts")), ["full-names"]);
  assertEquals(rules(checkPathNames("packages/collab-server/src/ops.ts")), [
    "full-names",
    "full-names",
  ]);
  assertEquals(rules(checkPathNames("docs/adr/0001-foundations.md")), []);
  assertEquals(rules(checkPathNames("packages/model/src/module.ts")), []);
});

Deno.test("style TSDoc: one-line comments and undocumented exports are found", () => {
  assertEquals(rules(checkTypeScript("a.ts", "/** Short. */\nexport const a1 = 1;")), [
    "tsdoc-multiline",
  ]);
  assertEquals(rules(checkTypeScript("a.ts", "export const value = 1;")), ["tsdoc-on-exports"]);
  assertEquals(
    rules(checkTypeScript("a.ts", "/**\n * A value.\n */\n\nexport const value = 1;")),
    [],
  );
  assertEquals(
    rules(checkTypeScript("a.ts", 'export { value } from "./b.ts";\nexport * from "./c.ts";')),
    [],
  );
});

Deno.test("style names: declarations are read from every kind of declaration", () => {
  assertEquals(declaredNames("const { first, second: renamed, ...rest } = value;"), [
    "first",
    "renamed",
    "rest",
  ]);
  assertEquals(declaredNames("function applyOps(board: Board, ops: Op[]): void {"), [
    "applyOps",
    "board",
    "ops",
  ]);
  assertEquals(declaredNames("items.sort((a, b) => a - b);"), ["a", "b"]);
  assertEquals(declaredNames("} catch (e) {"), ["e"]);
  assertEquals(declaredNames("  readonly doc: CrdtDoc;"), ["doc"]);
  assertEquals(declaredNames("  if (ready) {"), []);
});

Deno.test("style names: abbreviations and single letters are refused, allowed short forms pass", () => {
  const found = checkTypeScript(
    "a.ts",
    "const doc = 1;\nconst n = 2;\nconst x = 3;\nconst id = 4;\nconst urlText = 5;\n",
  );
  assertEquals(found.map((violation) => violation.line), [1, 2]);
  assertEquals(rules(checkTypeScript("a.ts", "for (let i = 0; i < 2; i++) {}")), []);
});

Deno.test("style functions: length, nesting and comments in long functions", () => {
  const body = (lines: number) =>
    Array.from({ length: lines }, (_, index) => `  step(${index});`).join("\n");
  const long = `function long() {\n${body(LIMITS.functionLines)}\n}`;
  assertEquals(rules(checkTypeScript("a.ts", long)), ["function-length", "comment-long-functions"]);
  const commented = `function medium() {\n  // The steps, in order.\n${body(30)}\n}`;
  assertEquals(rules(checkTypeScript("a.ts", commented)), []);
  assertEquals(
    rules(
      checkTypeScript(
        "tests/a.test.ts",
        `function long() {\n  // Steps.\n${body(LIMITS.functionLines)}\n}`,
      ),
    ),
    [],
  );
  const deep =
    "function deep() {\n  if (a1) {\n    if (a2) {\n      if (a3) {\n        if (a4) {\n          if (a5) {\n            go();\n          }\n        }\n      }\n    }\n  }\n}";
  assertEquals(rules(checkTypeScript("a.ts", deep)), ["nesting-depth"]);
  assertEquals(
    rules(checkTypeScript("a.ts", "const fine = () => {\n  return { a1: 1, b1: { c1: 2 } };\n};")),
    [],
  );
});

Deno.test("style files: every rule for a file kind runs, and counts add up", () => {
  const found = checkFile(
    "packages/x/mod.ts",
    '/** Bad. */\nexport const colour = "robust \u2014";',
  );
  const counts = countByRule(found);
  assertEquals(counts.get("tsdoc-multiline"), 1);
  assertEquals(counts.get("full-names"), 1);
  assertEquals(counts.get("american-english"), 1);
  assertEquals(counts.get("no-dashes"), 1);
});

Deno.test("style root: the repository folder is a real absolute path that holds deno.json", () => {
  assert(isAbsolute(REPOSITORY_ROOT), REPOSITORY_ROOT);
  // The hand-made path this replaced kept the URL's percent escapes and, on Windows, a slash
  // before the drive letter.
  assert(!REPOSITORY_ROOT.includes("%"), REPOSITORY_ROOT);
  assert(!/^[\\/][A-Za-z]:/.test(REPOSITORY_ROOT), REPOSITORY_ROOT);
  assert(Deno.statSync(join(REPOSITORY_ROOT, "deno.json")).isFile);
});

Deno.test("style root: spaces, accents and script-shaped folder names are decoded", () => {
  const windows = Deno.build.os === "windows";
  const drive = windows ? "D:/" : "home/";
  const folder = "My%20Work/N%C3%B6torious%20%3Cscript%3E/";
  const root = repositoryRootOf(`file:///${drive}${folder}tools/style/main.ts`);
  const expected = windows
    ? "D:\\My Work\\Nötorious <script>\\"
    : "/home/My Work/Nötorious <script>/";
  assertEquals(root, expected);
});

Deno.test("style root: climbing past the top stops at the drive or file system root", () => {
  const windows = Deno.build.os === "windows";
  const root = repositoryRootOf(windows ? "file:///D:/main.ts" : "file:///main.ts");
  assertEquals(root, windows ? "D:\\" : "/");
});

Deno.test("style root: a module that is not a file is refused, never guessed", () => {
  assertThrows(() => repositoryRootOf("https://jsr.io/@notorious/tools/style/main.ts"), TypeError);
  assertThrows(() => repositoryRootOf("data:text/plain,constructor"), TypeError);
  assertThrows(() => repositoryRootOf("__proto__"), TypeError);
});

Deno.test("style walk: the UI check's local drafts are skipped, the tools beside them are not", () => {
  assert(SKIPPED_FOLDERS.has(".uicheck"));
  assert(SKIPPED_FOLDERS.has(".workbench"));
  assert(!SKIPPED_FOLDERS.has("workbench"));
  assert(!SKIPPED_FOLDERS.has("uiCheck"));
  assert(!SKIPPED_FOLDERS.has(".uicheck/"));
});
