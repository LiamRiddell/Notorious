/**
 * @module
 * The kind name rule (docs/architecture/block-modules.md, how the boundaries are kept): outside
 * the `blocks/` folders, where each kind's module lives, no code decides by a block kind's name.
 * It refuses a kind's name in quotes compared with `===` or `!==`, a kind's name as a `case`
 * label, and an array or `Set` literal of two or more kind names and no other words, which is a
 * second list of the kinds that falls behind the protocol's `BLOCK_KINDS`; a list of other words
 * that some kinds share (the connector style fields `shape` and `stroke`) is not one. A constant
 * holding a kind's name is followed within its file, so a comparison or a `case` through it is
 * refused as the name itself would be (#100, ADR-0234). It does not refuse the words elsewhere,
 * because "note" and "frame" are also icon names and the protocol's command note. It reads code
 * with comments left out, through the style check's scanner. There is no exemption comment: a
 * comment that switches a rule off is an escape hatch (ADR-0044), so code that needs a kind's
 * name moves into the kind's module.
 *
 * ```mermaid
 * flowchart LR
 *   FILE["A file in scope"] --> SCAN["Scanner: code, strings marked"]
 *   SCAN --> MARK["Each quoted kind name marked"]
 *   MARK --> COMPARE["=== or !== beside one"] & CASE["case label"] & LIST["two or more in a list"]
 *   COMPARE & CASE & LIST --> REPORT["file, line, what to use instead"]
 * ```
 */
import { BLOCK_KINDS } from "@notorious/protocol";
import { scanTypeScript } from "./style/scanner.ts";

/**
 * One place a kind's name decides something outside the kinds' modules.
 */
export interface KindNameFinding {
  /**
   * The file, relative to the workspace root, with forward slashes.
   */
  readonly file: string;
  /**
   * The line, counted from 1.
   */
  readonly line: number;
  readonly message: string;
}

/**
 * The files the rule reads: the packages' sources, the apps' cores and the story harness.
 */
const IN_SCOPE: readonly RegExp[] = [
  /^packages\/[^/]+\/src\//,
  /^apps\/[^/]+\/core\//,
  /^storybook\/harness\//,
];

/**
 * The files the rule leaves out: the kinds' own modules (a plugin package's kind definition,
 * `src/<kind>Definition.ts`, among them, ADR-0368), the protocol's list of names, the UI kit's build
 * (copied unchanged from the design system, ADR-0018), tests and stories.
 */
const LEFT_OUT: readonly RegExp[] = [
  /^packages\/[^/]+\/src\/blocks\//,
  /^packages\/plugin-[a-z-]+\/src\/[a-zA-Z]+Definition\.ts$/,
  /^packages\/ui\/src\/kit\//,
  /^packages\/protocol\/src\/collaboration\.ts$/,
  /(?:^|\/)tests\//,
  /\.test\.tsx?$/,
  /(?:^|\/)stories\//,
  // The pin name read on an edited frame, moved as it was out of kitCards.tsx, whose length hid it from
  // the scanner; it belongs with its kind's module and is left out until it is moved there.
  /^packages\/app\/src\/kitCards\/kitCardLayer\.tsx$/,
];

/**
 * Whether the rule reads a file, by its path relative to the workspace root.
 */
export function inKindNameScope(path: string): boolean {
  return IN_SCOPE.some((pattern) => pattern.test(path)) &&
    !LEFT_OUT.some((pattern) => pattern.test(path));
}

/**
 * The kind names, looked up by value.
 */
const KIND_NAMES: ReadonlySet<string> = new Set<string>(BLOCK_KINDS);

/**
 * The code of each line, with every string that holds exactly a kind's name marked as
 * `KIND_<name>` and every other string as `TEXT`, so the patterns below read tokens, never text.
 */
function markedLines(source: string): string[] {
  const originals = source.split("\n");
  return scanTypeScript(source).map((scanned, index) => {
    const original = originals[index] ?? "";
    // A string is blanked by the scanner to its quotes with spaces between, at the same columns.
    return scanned.code.replace(/(["'`])( *)\1/g, (whole, _quote: string, inside: string, at) => {
      const text = original.slice(Number(at) + 1, Number(at) + 1 + inside.length);
      return KIND_NAMES.has(text) && whole.length === text.length + 2 ? `KIND_${text}` : "TEXT";
    });
  });
}

/**
 * The direct elements of the array literal whose `[` is at `start` in `code`, and where it
 * ends: split at commas outside any nested bracket.
 */
function arrayElements(code: string, start: number): { elements: string[]; end: number } {
  const elements: string[] = [];
  let depth = 0;
  let from = start + 1;
  for (let at = start + 1; at < code.length; at++) {
    const character = code[at];
    if (character === "[" || character === "(" || character === "{") depth++;
    else if ((character === ")" || character === "}") && depth > 0) depth--;
    else if (character === "]" && depth > 0) depth--;
    else if (character === "]" || (character === "," && depth === 0)) {
      elements.push(code.slice(from, at).trim());
      from = at + 1;
      if (character === "]") return { elements, end: at };
    }
  }
  return { elements, end: code.length };
}

/**
 * The line, counted from 1, of a position in text joined from lines.
 */
function lineAt(text: string, position: number): number {
  let line = 1;
  for (let at = 0; at < position; at++) if (text[at] === "\n") line++;
  return line;
}

/**
 * The constants of a file that hold exactly a kind's name (`const FRAME = "frame"`), by name.
 */
function kindConstants(code: string): Map<string, string> {
  const found = new Map<string, string>();
  const declared =
    /\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*KIND_(\w+)\s*(?:as\s+const\s*)?[;\n]/g;
  for (const match of code.matchAll(declared)) {
    const [, name, kind] = match;
    if (name !== undefined && kind !== undefined) found.set(name, kind);
  }
  return found;
}

/**
 * Whether an operand reads a block's kind: `kind`, `.kind`, or a name ending in `Kind`.
 */
function readsKind(operand: string): boolean {
  return /(?:^|\.)kind$|Kind$/.test(operand);
}

/**
 * Reports the comparisons with a block's kind, and the `case` labels of a switch on one, that
 * reach a kind's name through a constant of the same file: the name is the decision, whatever it
 * is called. A constant compared with something else (a file format's own `type`) is left alone.
 */
function aliasFindings(code: string, report: (position: number, message: string) => void): void {
  for (const [name, kind] of kindConstants(code)) {
    const escaped = name.replace(/\$/g, "\\$");
    const operand = "([\\w$.]+)";
    const compared = new RegExp(
      `${operand}\\s*(?:===|!==)\\s*${escaped}(?![\\w$])|(?<![\\w$.])${escaped}\\s*(?:===|!==)\\s*${operand}`,
      "g",
    );
    for (const match of code.matchAll(compared)) {
      if (!readsKind(match[1] ?? match[2] ?? "")) continue;
      report(
        match.index,
        `compares a block kind with "${kind}" through ${name}; ask its kind's module instead`,
      );
    }
    for (const match of code.matchAll(new RegExp(`\\bcase\\s+${escaped}\\s*:`, "g"))) {
      // The switch the label belongs to is the last one before it.
      const switches = [...code.slice(0, match.index).matchAll(/switch\s*\(\s*([\w$.]+)\s*\)/g)];
      if (!readsKind(switches.at(-1)?.[1] ?? "")) continue;
      report(
        match.index,
        `switches on the block kind "${kind}" through ${name}; ask its kind's module instead`,
      );
    }
  }
}

/**
 * Every place in one file's source where a kind's name decides something.
 */
export function findKindNames(file: string, source: string): KindNameFinding[] {
  const code = markedLines(source).join("\n");
  const findings: KindNameFinding[] = [];
  const report = (position: number, message: string) =>
    findings.push({ file, line: lineAt(code, position), message });
  for (const match of code.matchAll(/(?:===|!==)\s*KIND_(\w+)|KIND_(\w+)\s*(?:===|!==)/g)) {
    const kind = match[1] ?? match[2];
    report(match.index, `compares a block kind with "${kind}"; ask its kind's module instead`);
  }
  for (const match of code.matchAll(/\bcase\s+KIND_(\w+)\s*:/g)) {
    report(match.index, `switches on the block kind "${match[1]}"; ask its kind's module instead`);
  }
  aliasFindings(code, report);
  // Arrays (and the arrays a Set is made from) that list two or more kinds by name, and no other
  // text: a list of words some kinds share, such as style fields, is no list of kinds.
  for (let at = code.indexOf("["); at !== -1; at = code.indexOf("[", at + 1)) {
    const { elements } = arrayElements(code, at);
    const kinds = elements.filter((element) => /^KIND_\w+(?:\s+as\s+const)?$/.test(element));
    const words = elements.filter((element) => /^TEXT(?:\s+as\s+const)?$/.test(element));
    if (kinds.length >= 2 && words.length === 0) {
      report(at, "lists block kinds by name; use BLOCK_KINDS or the kinds' tables instead");
    }
  }
  return findings;
}
