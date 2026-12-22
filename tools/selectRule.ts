/**
 * @module
 * The select rule (#3005): the kit's `Select` keeps no open state of its own, so a Select written
 * with no `open` and no `onClick` never shows its list and a person cannot choose from it. Shipped
 * source renders the kit's Select only with both wired (the app's `OpenSelect` does, and the rail's
 * library picker does it by hand); this scan finds each `<Nui.Select` or `<Select` element that
 * lacks either, so the same fault is never written again. Tests and stories are not shipped source.
 */
import { withoutComments } from "./iconRule.ts";

/**
 * A Select element that cannot open, with where it is.
 */
export interface SelectFinding {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

/**
 * The attributes of each Select element in `text`, with where it starts: from its name to the `>`
 * that ends its opening tag, braces balanced and strings skipped, so an arrow function or a string
 * in an attribute does not end it.
 */
function selectTags(text: string): { readonly offset: number; readonly attributes: string }[] {
  const tags: { offset: number; attributes: string }[] = [];
  const opening = /<(?:Nui\.Select|Select)(?=[\s/>])/g;
  for (let match = opening.exec(text); match !== null; match = opening.exec(text)) {
    let depth = 0;
    let quote = "";
    let end = match.index + match[0].length;
    while (end < text.length) {
      const character = text.charAt(end);
      // A string, in an attribute or an expression, may hold braces and a `>` that mean nothing.
      if (quote !== "") {
        if (character === quote) quote = "";
      } else if (character === '"' || character === "'" || character === "`") quote = character;
      else if (character === "{") depth++;
      else if (character === "}") depth--;
      else if (character === ">" && depth === 0) break;
      end++;
    }
    tags.push({ offset: match.index, attributes: text.slice(match.index + match[0].length, end) });
  }
  return tags;
}

/**
 * The line a character offset is on, counted from 1.
 */
function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index++) if (text.charCodeAt(index) === 10) line++;
  return line;
}

/**
 * The attributes of a tag as written at its own level: what is inside braces or quotes is left
 * out, so `data-open=`, an `onClick=` inside a child or a string, and text that only looks like an
 * attribute are never read as the Select's own. A brace with no closing one in a quote is text.
 */
function ownLevel(attributes: string): string {
  let level = "";
  let depth = 0;
  let quote = "";
  for (const character of attributes) {
    if (quote !== "") {
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'") quote = character;
    else if (depth === 0 && character !== "{" && character !== "}") level += character;
    else if (character === "{") depth++;
    else if (character === "}") depth = Math.max(0, depth - 1);
  }
  return level;
}

/**
 * How many Select elements `source` writes, so a scan that finds none can be told from one that
 * finds all of them well written.
 */
export function selectCount(source: string): number {
  return selectTags(withoutComments(source)).length;
}

/**
 * Each Select element of `source` (a file's text) that is given no `open` or no `onClick` of its
 * own, or an `open` that is plainly false, so its list could never be shown. Words in comments are
 * not elements.
 */
export function findSelectViolations(file: string, source: string): SelectFinding[] {
  const text = withoutComments(source);
  const findings: SelectFinding[] = [];
  for (const tag of selectTags(text)) {
    const own = ownLevel(tag.attributes);
    const plainlyFalse = /(^|\s)open=\{\s*false\s*\}/.test(tag.attributes);
    const missing = [
      /(^|\s)open=/.test(own) && !plainlyFalse ? "" : "open",
      /(^|\s)onClick=/.test(own) ? "" : "onClick",
    ].filter((name) => name !== "");
    if (missing.length === 0) continue;
    findings.push({
      file,
      line: lineOf(text, tag.offset),
      message: `a kit Select with no ${
        missing.join(" and no ")
      } never shows its list; use OpenSelect`,
    });
  }
  return findings;
}
