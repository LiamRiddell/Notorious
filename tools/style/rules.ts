/**
 * @module
 *
 * The checks behind docs/style-guide.md. Each rule reads one file and answers the lines that
 * break it. The rules that need to tell code from comments use the scanner; the rest read the
 * text as it is.
 */
import { type ScannedLine, scanTypeScript } from "./scanner.ts";
import {
  ABBREVIATIONS,
  ALLOWED_SINGLE_LETTERS,
  AMERICAN_SPELLINGS,
  FILLER_WORDS,
} from "./wordLists.ts";

/**
 * One place a file breaks a rule.
 */
export interface Violation {
  readonly path: string;
  /**
   * The line, counted from 1; 0 for the file as a whole.
   */
  readonly line: number;
  readonly rule: RuleName;
  readonly message: string;
  /**
   * "warning" for a finding of a rule still on its dated plan (designPlan.ts): it is printed and
   * counted, and does not fail the check. Absent for an error.
   */
  readonly severity?: "warning";
}

/**
 * The rules, by the name the style guide gives them.
 */
export type RuleName =
  | "tsdoc-multiline"
  | "tsdoc-on-exports"
  | "spaces-not-tabs"
  | "no-dashes"
  | "no-emoji"
  | "american-english"
  | "full-names"
  | "file-names"
  | "plain-language"
  | "function-length"
  | "nesting-depth"
  | "comment-long-functions"
  | "mermaid-diagrams"
  | "no-escape-hatches"
  | "typed-errors"
  | "type-ramp"
  | "type-floor"
  | "timer-cleanup"
  | "token-durations"
  | "token-curves"
  | "motion-policy"
  | "token-colors"
  | "token-opacity"
  | "token-scale"
  | "file-size"
  | "control-states"
  | "nui-parts";

/**
 * The limits that keep code from becoming walls: lines in a function (source and tests),
 * how deeply blocks may nest, and how long a function may run without a comment.
 */
export const LIMITS = Object.freeze({
  functionLines: 60,
  testFunctionLines: 120,
  nestingDepth: 4,
  uncommentedLines: 25,
});

/**
 * Em dashes, en dashes and their look-alikes: never used, anywhere.
 */
const DASH_CHARACTERS = /[\u2012\u2013\u2014\u2015\u2E3A\u2E3B\uFE58\uFE63\uFF0D]/;

/**
 * A hyphen used as a dash in prose: one or two hyphens with a space on each side, between
 * words. Between numbers it is a minus sign, as in 2^53 - 1.
 */
const SPACED_HYPHEN = /[A-Za-z)\]"']\s+-{1,2}\s+[A-Za-z(]/;

/**
 * Emoji, but not the symbols that share the property and are ordinary text (copyright,
 * registered, trade mark, and the plain arrows).
 */
const EMOJI = /(?![\u00a9®\u2122↔-↙↩↪])\p{Extended_Pictographic}/u;

/**
 * The marker a file carries when it must name British spellings: only the word lists and the
 * tests of the spelling rule.
 */
export const ALLOW_BRITISH = "style-check: this file lists British spellings";

/**
 * Splits text into words, breaking names at underscores, hyphens and case changes, so
 * `colorRef` reads as "color" and "ref".
 */
export function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z]+/)
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());
}

/**
 * Rules that read any text file as it is: tabs, dash characters, emoji and spelling.
 */
export function checkText(path: string, text: string): Violation[] {
  const out: Violation[] = [];
  // The word lists, and the tests of the spelling rule, must name the British forms.
  const listsBritish = text.includes(ALLOW_BRITISH);
  text.split(/\r?\n/).forEach((line, index) => {
    const at = { path, line: index + 1 };
    if (line.includes("\t")) {
      out.push({ ...at, rule: "spaces-not-tabs", message: "indent and align with spaces" });
    }
    if (DASH_CHARACTERS.test(line)) {
      out.push({
        ...at,
        rule: "no-dashes",
        message: "an em or en dash; use a comma, a colon or two sentences",
      });
    }
    if (EMOJI.test(line)) {
      out.push({ ...at, rule: "no-emoji", message: "an emoji; say it in words" });
    }
    // Spelling is checked word by word, so names written in camel case are caught too.
    for (const word of listsBritish ? [] : words(line)) {
      const american = AMERICAN_SPELLINGS.get(word);
      if (american !== undefined) {
        out.push({
          ...at,
          rule: "american-english",
          message: `"${word}" is British; write "${american}"`,
        });
      }
    }
  });
  return out;
}

/**
 * The prose rules for one piece of prose: no hyphen used as a dash, and no filler words.
 */
function checkProse(text: string, at: { path: string; line: number }): Violation[] {
  const out: Violation[] = [];
  // A word in quotation marks is mentioned, not used: "robust" in a list of words to avoid.
  const prose = text.replace(/"[^"]*"|\u201c[^\u201d]*\u201d/g, "quoted");
  if (SPACED_HYPHEN.test(prose)) {
    out.push({
      ...at,
      rule: "no-dashes",
      message: "a hyphen used as a dash; use a comma, a colon or two sentences",
    });
  }
  const lower = prose.toLowerCase();
  for (const [filler, instead] of FILLER_WORDS) {
    if (new RegExp(`(?<![\\w-])${filler}(?![\\w-])`).test(lower)) {
      out.push({ ...at, rule: "plain-language", message: `"${filler}": ${instead}` });
    }
  }
  return out;
}

/**
 * The Markdown rules: prose outside code, and a Mermaid diagram on every architecture page.
 */
export function checkMarkdown(path: string, text: string): Violation[] {
  const out: Violation[] = [];
  let fenced = false;
  text.split(/\r?\n/).forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return;
    }
    if (fenced || /^\s*\|?\s*:?-{3,}/.test(line)) return;
    // List markers and inline code are not prose.
    const prose = line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").replace(/`[^`]*`/g, "code");
    out.push(...checkProse(prose, { path, line: index + 1 }));
  });
  if (/(^|\/)docs\/architecture\/[^/]+\.md$/.test(path) && !text.includes("```mermaid")) {
    out.push({
      path,
      line: 0,
      rule: "mermaid-diagrams",
      message: "an architecture page explains its system with at least one Mermaid diagram",
    });
  }
  return out;
}

/**
 * The names in a path that are abbreviations, file name and folders alike. Folder names that
 * are conventions everyone shares (`docs`, `src`, `adr`) are allowed.
 */
export function checkPathNames(path: string): Violation[] {
  const allowed = new Set(["docs", "src", "adr", "e2e"]);
  const segments = path.split("/").map((segment, index, all) =>
    index === all.length - 1 ? segment.replace(/\.[^.]+$/, "") : segment
  );
  const out: Violation[] = [];
  for (const segment of segments) {
    if (allowed.has(segment)) continue;
    out.push(...checkSegmentName(path, segment));
  }
  return out;
}

/**
 * The abbreviations in one file or folder name of a path, reported against the whole file.
 */
function checkSegmentName(path: string, segment: string): Violation[] {
  return words(segment).flatMap((word): Violation[] => {
    const full = ABBREVIATIONS.get(word);
    if (full === undefined) return [];
    return [{
      path,
      line: 0,
      rule: "full-names",
      message: `"${segment}" abbreviates; write ${full}`,
    }];
  });
}

/**
 * The TypeScript rules: TSDoc form and coverage, prose in comments, names, and the limits on
 * functions.
 */
export function checkTypeScript(path: string, text: string): Violation[] {
  const lines = scanTypeScript(text);
  const raw = text.split(/\r?\n/);
  const test = /(^|\/)tests\//.test(path) || /\.test\.tsx?$/.test(path);
  return [
    ...checkDocumentationComments(path, raw, lines),
    ...lines.flatMap((line, index) =>
      line.comment === "" ? [] : checkProse(line.comment, { path, line: index + 1 })
    ),
    ...checkDeclaredNames(path, lines),
    ...checkFunctions(path, lines, test),
  ];
}

/**
 * TSDoc comments always span lines, and every top-level export has one.
 */
function checkDocumentationComments(
  path: string,
  raw: readonly string[],
  scanned: readonly ScannedLine[],
): Violation[] {
  const out: Violation[] = [];
  raw.forEach((line, index) => {
    // A TSDoc opener inside a string or a pattern is text, not a comment: only a line that holds
    // a comment counts.
    if (/\/\*\*.*\*\//.test(line) && (scanned[index]?.comment ?? "") !== "") {
      out.push({
        path,
        line: index + 1,
        rule: "tsdoc-multiline",
        message: "write TSDoc over several lines: /**, then * text, then */",
      });
    }
    const exported =
      /^export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function|class|const|let|var|interface|type|enum)\s+(?![{*])/
        .test(line);
    if (!exported) return;
    // Blank lines may sit between a comment and its export, so look past them.
    let before = index - 1;
    while (before >= 0 && (raw[before] ?? "").trim() === "") before--;
    const previous = (raw[before] ?? "").trim();
    if (previous !== "*/" && !previous.endsWith("*/")) {
      out.push({
        path,
        line: index + 1,
        rule: "tsdoc-on-exports",
        message: "every export has a TSDoc comment above it",
      });
    }
  });
  return out;
}

/**
 * The names a line declares: variables, functions, classes, types, parameters and members.
 */
export function declaredNames(code: string): string[] {
  const names: string[] = [];
  const add = (name: string | undefined) => {
    if (name !== undefined && /^[A-Za-z_$][\w$]*$/.test(name)) names.push(name);
  };
  for (const match of code.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) add(match[1]);
  for (const match of code.matchAll(/\b(?:const|let|var)\s+[{[]([^=]*)[}\]]\s*=/g)) {
    for (const part of (match[1] ?? "").split(",")) {
      add(part.split(":").pop()?.split("=")[0]?.replace("...", "").trim());
    }
  }
  for (
    const match of code.matchAll(
      /\b(?:function\*?|class|interface|enum|type)\s+([A-Za-z_$][\w$]*)/g,
    )
  ) add(match[1]);
  for (const match of code.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][\w$]*)/g)) add(match[1]);
  // Parameters: a parenthesized list followed by `=>`, a return type or a block.
  for (
    const match of code.matchAll(
      /(?<!\b(?:if|for|while|switch|catch|with)\s*)\(([^()]*)\)\s*(?::\s*[^={;]+)?\s*(?:=>|\{)/g,
    )
  ) {
    for (const part of (match[1] ?? "").split(",")) {
      const name = part.replace(/^\s*(?:readonly|public|private|protected|\.\.\.)\s*/g, "").match(
        /^\s*([A-Za-z_$][\w$]*)\s*\??\s*(?::|=|$)/,
      );
      add(name?.[1]);
    }
  }
  // Members of classes and interfaces: `name:`, `name?:`, `name(` or `#name` at the start.
  const member = code.match(
    /^\s+(?:(?:readonly|static|private|protected|public|async|get|set|abstract)\s+)*#?([A-Za-z_$][\w$]*)\??\s*[:(<]/,
  );
  if (
    member !== null &&
    !/^\s*(if|for|while|switch|catch|return|case|default|else|new|typeof|await|yield)\b/.test(code)
  ) add(member[1]);
  return [...new Set(names)];
}

/**
 * Declared names say what they hold: no abbreviation, and no single letter but a coordinate,
 * a size or a loop counter.
 */
function checkDeclaredNames(path: string, lines: readonly ScannedLine[]): Violation[] {
  const out: Violation[] = [];
  lines.forEach((line, index) => {
    const seen = new Set<string>();
    for (const name of declaredNames(line.code)) {
      if (seen.has(name) || name === "_") continue;
      // An object key that an outside API names (Deno's `fn`, Windows' `SetWindowPos`) keeps
      // that API's spelling; the same name as our own parameter or variable is still refused.
      const isKey = new RegExp(`^\\s*${name.replaceAll("$", "\\$")}\\s*:`).test(line.code);
      if (isKey && OUTSIDE_API_KEYS.has(name)) continue;
      seen.add(name);
      out.push(...checkName(path, index + 1, name));
    }
  });
  return out;
}

/**
 * Object keys that outside APIs name, which must keep that API's spelling: Deno's test
 * options, the Windows functions loaded through FFI, the fields MCP names, Loro's span
 * length ("len"), and the method of a Playwright browser context that runs a script in each of
 * its pages first.
 */
export const OUTSIDE_API_KEYS: ReadonlySet<string> = new Set([
  "fn",
  "len",
  "sanitizeOps",
  "sanitizeResources",
  "sanitizeExit",
  "SetWindowPos",
  "GetCursorPos",
  "GetMonitorInfoW",
  "clientInfo",
  "serverInfo",
  "addInitScript",
]);

/**
 * The ways one declared name breaks the naming rule: a single letter that is not a
 * coordinate, a size or a loop counter, or a word that abbreviates.
 */
function checkName(path: string, line: number, name: string): Violation[] {
  if (name.length === 1 && !ALLOWED_SINGLE_LETTERS.has(name)) {
    return [{
      path,
      line,
      rule: "full-names",
      message: `"${name}" is a single letter; name what it holds`,
    }];
  }
  return words(name).flatMap((word): Violation[] => {
    const full = ABBREVIATIONS.get(word);
    if (full === undefined) return [];
    return [{
      path,
      line,
      rule: "full-names",
      message: `"${name}" abbreviates "${word}"; write ${full}`,
    }];
  });
}

/**
 * Where a function's body opens: a `{` after a parameter list (and any return type) or an
 * arrow, but not after `if`, `for`, `while`, `switch` or `catch`.
 */
function opensFunction(codeBeforeBrace: string): boolean {
  const before = codeBeforeBrace.trimEnd();
  if (before.endsWith("=>")) return true;
  const close = before.lastIndexOf(")");
  if (close === -1) return false;
  const between = before.slice(close + 1).trim();
  if (between !== "" && !/^:\s*[^=]+$/.test(between)) return false;
  const head = before.slice(0, close);
  return !/\b(if|for|while|switch|catch|with)\s*\([^()]*(\([^()]*\)[^()]*)*$/.test(head);
}

interface OpenFunction {
  readonly line: number;
  readonly depth: number;
  maxDepth: number;
  commented: boolean;
}

/**
 * Function length, nesting depth and comments in long functions, by matching braces in the
 * scanned code.
 */
function checkFunctions(path: string, lines: readonly ScannedLine[], test: boolean): Violation[] {
  const out: Violation[] = [];
  const limit = test ? LIMITS.testFunctionLines : LIMITS.functionLines;
  const blocks: ("function" | "block")[] = [];
  const functions: OpenFunction[] = [];
  lines.forEach((line, index) => {
    if (line.comment !== "") { for (const open of functions) open.commented = true; }
    // Each opening brace starts a function body or an ordinary block, and each closing brace
    // ends the innermost one; a function is measured when its own body closes.
    const code = line.code;
    for (let column = 0; column < code.length; column++) {
      const character = code[column];
      if (character === "{") {
        const kind = opensFunction(code.slice(0, column)) ? "function" : "block";
        blocks.push(kind);
        if (kind === "function") {
          functions.push({ line: index, depth: blocks.length, maxDepth: 0, commented: false });
        }
        const inner = functions.at(-1);
        if (inner !== undefined) {
          inner.maxDepth = Math.max(inner.maxDepth, blocks.length - inner.depth);
        }
      } else if (character === "}") {
        const inner = functions.at(-1);
        if (inner !== undefined && blocks.length === inner.depth) {
          functions.pop();
          out.push(...measure(path, inner, index, limit));
        }
        blocks.pop();
      }
    }
  });
  return out;
}

/**
 * The limits one function breaks, measured from its opening line to its closing line.
 */
function measure(path: string, open: OpenFunction, closeLine: number, limit: number): Violation[] {
  const out: Violation[] = [];
  const length = closeLine - open.line + 1;
  const at = { path, line: open.line + 1 };
  // Each limit is reported on its own, so one function can break several at once.
  if (length > limit) {
    out.push({
      ...at,
      rule: "function-length",
      message: `a function of ${length} lines; split it below ${limit}`,
    });
  }
  if (open.maxDepth > LIMITS.nestingDepth) {
    out.push({
      ...at,
      rule: "nesting-depth",
      message: `blocks nest ${open.maxDepth} deep; keep to ${LIMITS.nestingDepth}`,
    });
  }
  if (length > LIMITS.uncommentedLines && !open.commented) {
    out.push({
      ...at,
      rule: "comment-long-functions",
      message: `${length} lines with no comment; explain the steps`,
    });
  }
  return out;
}
