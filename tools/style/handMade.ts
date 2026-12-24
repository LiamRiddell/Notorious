/**
 * @module
 *
 * The `nui-parts` rule of docs/style-guide.md (#4171, ADR-0686): the app and the plugins build
 * what a person sees from Nui parts, and make no control or floating surface of their own. The
 * rule reads the shipped code of the app, every plugin and the canvas, never the UI package,
 * where parts are made. It finds two things: a plain `button`, `input`, `select` or `textarea`,
 * written as a tag or made with `createElement`, and the kit's floating material taken by its
 * class name, `nui-float`, where a part should have carried it.
 *
 * The ones that stood when the rule arrived are listed by file, with how many of each kind the
 * file held, in `handMadeParts.json`. The list can only shrink: a file not listed may hold none,
 * a listed file may not hold more than its listed counts, a listed file that holds fewer must
 * have its counts lowered, and one that holds none, or is gone, must leave the list.
 */
import { designCodeLines, designSourceIsChecked, foldLookAlikes } from "./designSource.ts";
import type { Violation } from "./rules.ts";
import { scanTypeScript, scanTypeScriptKeepingText } from "./scanner.ts";

/**
 * How many hand-made controls and floating surfaces one file held when it was listed.
 */
export interface HandMadeCount {
  readonly controls: number;
  readonly surfaces: number;
}

/**
 * Today's hand-made parts, by path.
 */
export type HandMade = Readonly<Record<string, HandMadeCount>>;

/**
 * Where the list is kept.
 */
export const HAND_MADE_LIST = "tools/style/handMadeParts.json";

/**
 * What every finding ends with: where a builder goes instead.
 */
const INSTEAD = "use a Nui part; if none fits, widen one or add one in packages/ui/src/parts " +
  "(docs/contributing/ui-components.md)";

/**
 * A plain control as a tag. The name must end at a space, a `>` or a `/`, so `<inputs>` and a
 * component named `<Button>` are not taken for one.
 */
const CONTROL_TAG = /<(?:button|input|select|textarea)(?=[\s>/]|$)/g;

/**
 * The name of React's and the document's call that makes an element.
 */
const MAKE_CALL = /createElement/g;

/**
 * What follows that name, and its type arguments, when it makes a plain control: the tag's name
 * as the first argument, on the same line or a later one.
 */
const CONTROL_ARGUMENT = /\s*\(\s*["'`](?:button|input|select|textarea)["'`]/y;

/**
 * The floating material's class as a whole word: `nui-floating` and `nui-float-x` are other names.
 */
const SURFACE_CLASS = /(?<![\w-])nui-float(?![\w-])/g;

/**
 * Whether the rule reads a path: the shipped code the design rules read.
 */
export function nuiPartsAreChecked(path: string): boolean {
  return designSourceIsChecked(path);
}

/**
 * The lines a tag can stand on. A `.ts` file holds a tag only in the text of a string, so a `<`
 * in its code, a comparison or a type argument, is taken off.
 */
function tagLines(path: string, text: string): string[] {
  if (!path.endsWith(".ts")) return designCodeLines(path, text);
  const blanked = scanTypeScript(text);
  return scanTypeScriptKeepingText(text).map((line, index) => {
    // The scanner writes one blank for each whole character, not for each code unit.
    const code = [...(blanked[index]?.code ?? "")];
    const kept = [...line.code].map((character, at) => code[at] === "<" ? " " : character);
    return foldLookAlikes(kept.join(""));
  });
}

/**
 * Where the type arguments that open at `at` end, or `at` itself when none open there or they
 * never close. The `>` of an arrow closes nothing.
 */
function afterTypeArguments(code: string, at: number): number {
  if (code[at] !== "<") return at;
  let depth = 0;
  for (let next = at; next < code.length; next += 1) {
    if (code[next] === "<") depth += 1;
    if (code[next] === ">" && code[next - 1] !== "=") depth -= 1;
    if (depth === 0) return next + 1;
  }
  return at;
}

/**
 * The line (from 1) each call that makes a plain control starts on. The lines are read as one
 * text, because the formatter puts the arguments of a long call on lines of their own.
 */
function madeControls(lines: readonly string[]): number[] {
  const code = lines.join("\n");
  const found: number[] = [];
  let line = 1;
  let counted = 0;
  for (const call of code.matchAll(MAKE_CALL)) {
    line += code.slice(counted, call.index).split("\n").length - 1;
    counted = call.index;
    CONTROL_ARGUMENT.lastIndex = afterTypeArguments(code, call.index + call[0].length);
    if (CONTROL_ARGUMENT.test(code)) found.push(line);
  }
  return found;
}

/**
 * The line (from 1) of each match of `pattern`, so a line with two is told twice.
 */
function linesMatching(lines: readonly string[], pattern: RegExp): number[] {
  return lines.flatMap((code, index) => (code.match(pattern) ?? []).map(() => index + 1));
}

/**
 * The lines (from 1) of each hand-made control and floating surface in one file, one entry per
 * finding, so a line with two holds two. Comments are never read.
 */
export function findHandMade(
  path: string,
  text: string,
): { readonly controls: readonly number[]; readonly surfaces: readonly number[] } {
  const lines = designCodeLines(path, text);
  const controls = [...linesMatching(tagLines(path, text), CONTROL_TAG), ...madeControls(lines)];
  return {
    controls: controls.sort((one, other) => one - other),
    surfaces: linesMatching(lines, SURFACE_CLASS),
  };
}

/**
 * The findings of one kind for one file, given how many the list allows it.
 */
function checkKind(
  path: string,
  lines: readonly number[],
  allowed: number | undefined,
  kind: string,
): Violation[] {
  if (allowed === undefined) {
    return lines.map((line) => ({
      path,
      line,
      rule: "nui-parts",
      message: `a hand-made ${kind}: ${INSTEAD}`,
    }));
  }
  // A listed file that gained one is the one thing the list must never allow.
  if (lines.length > allowed) {
    return [{
      path,
      line: lines[allowed] ?? 1,
      rule: "nui-parts",
      message: `holds ${lines.length} of hand-made ${kind}, up from the ${allowed} it is listed ` +
        `at in ${HAND_MADE_LIST}; the list only shrinks: ${INSTEAD}`,
    }];
  }
  if (lines.length < allowed) {
    return [{
      path,
      line: 1,
      rule: "nui-parts",
      message: `holds ${lines.length} of hand-made ${kind} now, down from ${allowed}: lower its ` +
        `count in ${HAND_MADE_LIST}`,
    }];
  }
  return [];
}

/**
 * The `nui-parts` findings for one file, given the list.
 */
export function checkHandMade(path: string, text: string, listed: HandMade): Violation[] {
  const found = findHandMade(path, text);
  const known = Object.hasOwn(listed, path) ? listed[path] : undefined;
  if (known !== undefined && found.controls.length === 0 && found.surfaces.length === 0) {
    return [{
      path,
      line: 1,
      rule: "nui-parts",
      message: `holds no hand-made part now: take it off ${HAND_MADE_LIST}`,
    }];
  }
  return [
    ...checkKind(path, found.controls, known?.controls, "control"),
    ...checkKind(path, found.surfaces, known?.surfaces, "floating surface"),
  ];
}

/**
 * The list's entries whose file is gone or is no longer read, so a file that was removed leaves
 * the list with it.
 */
export function staleHandMade(listed: HandMade, existing: ReadonlySet<string>): Violation[] {
  return Object.keys(listed).filter((path) => !existing.has(path)).map((path) => ({
    path: HAND_MADE_LIST,
    line: 1,
    rule: "nui-parts",
    message: `lists ${path}, which is gone: take it off the list`,
  }));
}
