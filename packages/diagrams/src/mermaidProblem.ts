/**
 * @module
 * What Mermaid's refusal of a source says, in the words a person reads, and where it is: the line
 * and the column (#1263, #1412, ADR-0334). Mermaid throws three shapes of error for a source it
 * cannot read: the older grammars' parse error carries a `hash` whose `loc` names the line (from
 * 1) and the column (from 0), or whose `line` names the line alone (from 0); the newer grammars'
 * `MermaidParseError` carries its `result`, whose first lexer error names a `line` and a `column`
 * and whose first parser error's `token` a `startLine` and a `startColumn` (each from 1), and says
 * them in its message too ("on line 3, column 7"). Anything else it throws is read for its message
 * only. The error is a value from a library, so each field is read as an own field of whatever it
 * is, and nothing about its shape is trusted.
 *
 * Mermaid counts in the text it read, after it took the front matter, directives and comment lines
 * out; with the source given, the place is read back to the source's own (`mermaidLines.ts`).
 */
import { ownField } from "@notorious/validation";
import { type DiagramProblem, diagramProblem } from "./renderer.ts";
import { sourcePlace } from "./mermaidLines.ts";

/**
 * A place an error names, counted from 1, as Mermaid read the text: its line, and its column or
 * null.
 */
interface NamedPlace {
  readonly line: number;
  readonly column: number | null;
}

/**
 * A whole number at or above `least`, or null.
 */
function wholeFrom(value: unknown, least: number): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= least ? value : null;
}

/**
 * The place a parse error's `hash` names: `loc.first_line` (from 1) with `loc.first_column` (from
 * 0), or `line` (from 0) alone; null when it names neither.
 */
function hashPlace(error: unknown): NamedPlace | null {
  const hash = ownField(error, "hash");
  const loc = ownField(hash, "loc");
  const first = wholeFrom(ownField(loc, "first_line"), 1);
  if (first !== null) {
    const column = wholeFrom(ownField(loc, "first_column"), 0);
    return { line: first, column: column === null ? null : column + 1 };
  }
  const line = wholeFrom(ownField(hash, "line"), 0);
  return line === null ? null : { line: line + 1, column: null };
}

/**
 * The first entry of a list an error's `result` holds under `key`, or undefined.
 */
function firstOf(error: unknown, key: string): unknown {
  const list = ownField(ownField(error, "result"), key);
  return Array.isArray(list) ? ownField(list, "0") : undefined;
}

/**
 * The place a newer grammar's parse error names in its `result`: the first lexer error's, else
 * the first parser error's token's; null when it names neither.
 */
function resultPlace(error: unknown): NamedPlace | null {
  const lexer = firstOf(error, "lexerErrors");
  const lexerLine = wholeFrom(ownField(lexer, "line"), 1);
  if (lexerLine !== null) {
    return { line: lexerLine, column: wholeFrom(ownField(lexer, "column"), 1) };
  }
  const token = ownField(firstOf(error, "parserErrors"), "token");
  const tokenLine = wholeFrom(ownField(token, "startLine"), 1);
  if (tokenLine === null) return null;
  return { line: tokenLine, column: wholeFrom(ownField(token, "startColumn"), 1) };
}

/**
 * The place a message names ("Parse error on line 3", "on line 3, column 7"), or null.
 */
function messagePlace(message: string): NamedPlace | null {
  const found = /\bline\s+(\d{1,9})(?:\s*,\s*column\s+(\d{1,9}))?/i.exec(message);
  if (found === null) return null;
  const column = found[2] === undefined ? null : Number(found[2]);
  return { line: Number(found[1]), column: column !== null && column >= 1 ? column : null };
}

/**
 * The text of what was thrown: an error's message, a string itself, or nothing.
 */
function thrownText(error: unknown): string {
  if (typeof error === "string") return error;
  const message = ownField(error, "message");
  if (typeof message === "string") return message;
  const text = ownField(error, "str");
  return typeof text === "string" ? text : "";
}

/**
 * A parse error's words: its first line without the place it names (Mermaid counts it in the
 * text it read, and the problem carries the place in the source), and, when its last line says
 * what Mermaid expected, that too. The lines between are the source with a caret under the fault,
 * which the editor marks by the line and column instead.
 */
function sentenceOf(message: string): string {
  const lines = message.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  const first = (lines[0] ?? "")
    .replace(/^Error:\s*/, "")
    .replace(/\s+on line \d+(?:\s*,\s*column \d+)?\s*:?\s*$/i, "")
    .replace(/\s+on line \d+(?:\s*,\s*column \d+)?\s*:\s*/gi, ": ");
  const last = lines.length > 1 ? lines.at(-1) ?? "" : "";
  return /^expecting\b/i.test(last) ? `${first}: ${last}` : first;
}

/**
 * The place an error names, read back to `source` when it is given.
 */
function placeIn(error: unknown, message: string, source: string | undefined): NamedPlace | null {
  const named = hashPlace(error) ?? resultPlace(error) ?? messagePlace(message);
  if (named === null || source === undefined) return named;
  const place = sourcePlace(source, named.line, named.column ?? 1);
  if (place === null) return named;
  return { line: place.line, column: named.column === null ? null : place.column };
}

/**
 * The problem with a source that Mermaid threw `error` for; with `source`, the source it was
 * given, its place is the source's own line and column.
 */
export function mermaidProblem(error: unknown, source?: string): DiagramProblem {
  const message = thrownText(error);
  const place = placeIn(error, message, source);
  const line = place?.line ?? null;
  const column = place?.column ?? null;
  const sentence = sentenceOf(message);
  if (/no diagram type detected/i.test(sentence)) {
    return diagramProblem(
      "The first line does not name a diagram Mermaid draws, such as flowchart or sequenceDiagram",
      line,
      column,
    );
  }
  return diagramProblem(
    sentence === "" ? "Mermaid could not read the diagram" : sentence,
    line,
    column,
  );
}
