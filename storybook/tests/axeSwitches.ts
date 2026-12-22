/**
 * @module
 * Finds the places in a story file or a story harness file that could turn the accessibility check
 * off (#1888). Storybook 10.6.1's a11y addon skips a story whose `parameters.a11y.test` is "off" or
 * "todo", whose `parameters.a11y.disable` is true, or whose globals say `a11y.manual`, narrows or
 * switches off rules through `a11y.config`, and a story tagged with a leading "!" leaves the run
 * altogether. This finder does not try to understand those forms. It reads the code with its comments
 * blanked and reports every `a11y` token that is not exactly `a11y: { test: "error" }` (so quoted keys,
 * reordered keys, template literals, a constant that stands for the parameters, a spread and the old
 * `disable: true` form are all found, and so is a constant defined in a harness file), and every
 * `tags` list in a story file that holds a tag this repository does not use. A key built at run time
 * from pieces of text is the one thing it cannot see.
 */

/**
 * The tags the stories of this repository use, which each leave a story in every run (the first and the last add a run, the middle one marks a picture).
 * `drawn-pixels` skips a story on a hosted runner at a pixel ratio other than 1 (ADR-0668); at a ratio
 * of 1 it runs everywhere, so axe reads it on every machine.
 */
export const KNOWN_TAGS: readonly string[] = [
  "pixel-ratios",
  "unsteady-picture",
  "forced-colors",
  "drawn-pixels",
];

/**
 * One place that could turn the check off: the story it sits in ("(file)" above the first story) and
 * what was found there.
 */
export interface AxeSwitch {
  readonly story: string;
  readonly found: string;
}

/**
 * Whether a slash at `at` starts a regular expression and not a division, judged by the last
 * character of code before it.
 */
function startsRegularExpression(code: string, at: number): boolean {
  let back = at - 1;
  while (back >= 0 && /\s/.test(code[back] ?? "")) back--;
  const before = back < 0 ? "" : code[back] ?? "";
  return before === "" || "(,=:[!&|?{};+-*%<>~^".includes(before);
}

/**
 * Where a quoted string or a template literal that starts at `at` ends (the index after its closing
 * quote), or the end of the text when it never closes.
 */
function endOfQuoted(source: string, at: number): number {
  const quote = source[at];
  let index = at + 1;
  while (index < source.length) {
    const character = source[index];
    if (character === "\\") index += 2;
    else if (character === quote) return index + 1;
    else if (character === "\n" && quote !== "`") return index;
    else index++;
  }
  return source.length;
}

/**
 * Where a regular expression literal that starts at `at` ends, with its classes in brackets read as
 * one piece so a slash inside them does not end it.
 */
function endOfRegularExpression(source: string, at: number): number {
  let index = at + 1;
  let inClass = false;
  while (index < source.length && source[index] !== "\n") {
    const character = source[index];
    if (character === "\\") index++;
    else if (character === "[") inClass = true;
    else if (character === "]") inClass = false;
    else if (character === "/" && !inClass) return index + 1;
    index++;
  }
  return index;
}

/**
 * The source with every comment replaced by spaces and its line breaks kept, so a token inside a
 * comment is never read as code and every index stays where it was.
 */
export function blankComments(source: string): string {
  let result = "";
  let index = 0;
  while (index < source.length) {
    const two = source.slice(index, index + 2);
    const character = source[index] ?? "";
    let stop = index + 1;
    if (two === "//" || two === "/*") {
      const close = two === "//" ? source.indexOf("\n", index) : source.indexOf("*/", index + 2);
      stop = close === -1 ? source.length : two === "//" ? close : close + 2;
      result += source.slice(index, stop).replace(/[^\n]/g, " ");
      index = stop;
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      stop = endOfQuoted(source, index);
    } else if (character === "/" && startsRegularExpression(source, index)) {
      stop = endOfRegularExpression(source, index);
    }
    result += source.slice(index, stop);
    index = stop;
  }
  return result;
}

/**
 * The name of the last `export const` that starts before `at`, "(file)" for none.
 */
function storyAt(code: string, at: number): string {
  let name = "(file)";
  for (const match of code.slice(0, at).matchAll(/export\s+const\s+(\w+)/g)) {
    name = match[1] ?? name;
  }
  return name;
}

/**
 * What follows an `a11y` token when it is the one allowed form: an optional closing quote, a colon
 * and an object that holds only `test: "error"`.
 */
const ALLOWED_FORM = /^["'`]?\s*:\s*\{\s*test\s*:\s*["']error["']\s*,?\s*\}/;

/**
 * Every `a11y` token in `source` that is not exactly `a11y: { test: "error" }`.
 */
export function axeSwitchesIn(source: string): AxeSwitch[] {
  const code = blankComments(source);
  const found: AxeSwitch[] = [];
  for (const match of code.matchAll(/a11y/gi)) {
    const at = match.index ?? 0;
    if (ALLOWED_FORM.test(code.slice(at + 4))) continue;
    found.push({
      story: storyAt(code, at),
      found: code.slice(Math.max(0, at - 10), at + 50).replace(/\s+/g, " "),
    });
  }
  return found;
}

/**
 * Every `tags` list in `source` (a story file) that is not a list of tags this repository uses.
 */
export function strangeTagsIn(source: string): AxeSwitch[] {
  const code = blankComments(source);
  const found: AxeSwitch[] = [];
  for (const match of code.matchAll(/\btags\s*:\s*(\[[^\]]*\]|[^,}\n]*)/g)) {
    const at = match.index ?? 0;
    const value = match[1] ?? "";
    const names = [...value.matchAll(/["'`]([^"'`]*)["'`]/g)].map((one) => one[1] ?? "");
    const plain = value.startsWith("[") && names.every((name) => KNOWN_TAGS.includes(name));
    if (!plain) found.push({ story: storyAt(code, at), found: match[0].replace(/\s+/g, " ") });
  }
  return found;
}
