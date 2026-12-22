/**
 * @module
 * Where a place Mermaid names is in the source as it is stored (#1412). Mermaid reads a diagram
 * after taking its front matter, its `%%{ }%%` directives and its comment lines out and trimming
 * the blank lines it opens with, so the line and column its parse errors give count in that
 * shorter text, not in what the person typed. This module takes the same steps with the same
 * patterns Mermaid 11 uses (`preprocessDiagram`: `cleanupText`, `extractFrontMatter`,
 * `removeDirectives`, `cleanupComments`), keeping for every character that is left the line and
 * column it came from, so a place Mermaid names is read back to the source's own.
 *
 * ```mermaid
 * flowchart LR
 *   SOURCE["The source: each character's line and column"] --> STEPS["Mermaid's steps:<br/>line breaks, front matter,<br/>directives, comments, trim"]
 *   STEPS --> READ["The text Mermaid reads,<br/>each character still knowing its place"]
 *   READ --> PLACE["A line and column Mermaid names<br/>read back to the source's"]
 * ```
 */

/**
 * A place in a text: a line and a column, each counted from 1.
 */
export interface SourcePlace {
  readonly line: number;
  readonly column: number;
}

/**
 * Mermaid's front matter: a first line of `---`, up to the next line of `---` at the same indent.
 */
const FRONT_MATTER = /^([^\S\n\r]*)-{3}\s*[\n\r](.*?)[\n\r]\1-{3}\s*[\n\r]+/s;

/**
 * Mermaid's directives: `%%{init: { ... }}%%`, `%%{wrap}%%`, over one line or several.
 */
const DIRECTIVES =
  /%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi;

/**
 * Mermaid's comment lines: a line opening with `%%` that is not a directive, with its line break.
 */
const COMMENT_LINES = /^\s*%%(?!{)[^\n]+\n?/gm;

/**
 * A text and, for each of its UTF-16 units, the place in the source it came from.
 */
interface TrackedText {
  readonly text: string;
  readonly places: readonly SourcePlace[];
}

/**
 * The source with every unit's own place: a line feed, a carriage return and the pair of them
 * each end a line, as they do in the editor and in Mermaid.
 */
function tracked(source: string): TrackedText {
  const places: SourcePlace[] = [];
  let line = 1;
  let column = 1;
  for (let at = 0; at < source.length; at++) {
    places.push({ line, column });
    const unit = source[at];
    const pairedReturn = unit === "\r" && source[at + 1] === "\n";
    if ((unit === "\n" || unit === "\r") && !pairedReturn) {
      line += 1;
      column = 1;
    } else if (!pairedReturn) column += 1;
  }
  return { text: source, places };
}

/**
 * The text with every match of `pattern` taken out, each unit left keeping its place. Mermaid
 * replaces these matches with nothing; a line break stands in for a carriage return.
 */
function without(from: TrackedText, pattern: RegExp): TrackedText {
  let text = "";
  const places: SourcePlace[] = [];
  // Copied one by one: a spread of a long source's places could pass the engine's room for
  // arguments.
  const keep = (start: number, end: number) => {
    text += from.text.slice(start, end);
    for (let at = start; at < end; at++) {
      const place = from.places[at];
      if (place !== undefined) places.push(place);
    }
  };
  let kept = 0;
  for (const match of from.text.matchAll(pattern)) {
    if (match[0] === "") continue;
    keep(kept, match.index);
    kept = match.index + match[0].length;
  }
  keep(kept, from.text.length);
  return { text, places };
}

/**
 * Mermaid's first step: a carriage return and line feed become a line feed, a lone carriage
 * return a line feed.
 */
function lineBreaksMade(from: TrackedText): TrackedText {
  const dropped = without(from, /\r(?=\n)/g);
  return { text: dropped.text.replace(/\r/g, "\n"), places: dropped.places };
}

/**
 * The text as Mermaid's parsers read it, each unit knowing its place in `source`.
 */
function asMermaidReads(source: string): TrackedText {
  const broken = lineBreaksMade(tracked(source));
  const front = FRONT_MATTER.exec(broken.text);
  const afterFront = front === null ? broken : {
    text: broken.text.slice(front[0].length),
    places: broken.places.slice(front[0].length),
  };
  const comments = without(without(afterFront, DIRECTIVES), COMMENT_LINES);
  const trimmed = comments.text.length - comments.text.trimStart().length;
  return { text: comments.text.slice(trimmed), places: comments.places.slice(trimmed) };
}

/**
 * The place in `source` of the place Mermaid named, line `line` and column `column` (each from 1,
 * the column 1 when it named none) of the text it read; null when that text has no such line.
 * Past the end of a line, the place after its last character.
 */
export function sourcePlace(source: string, line: number, column = 1): SourcePlace | null {
  if (!Number.isSafeInteger(line) || line < 1) return null;
  const read = asMermaidReads(source);
  let start = 0;
  for (let counted = 1; counted < line; counted++) {
    const next = read.text.indexOf("\n", start);
    if (next === -1) return null;
    start = next + 1;
  }
  const end = read.text.indexOf("\n", start);
  const lineEnd = end === -1 ? read.text.length : end;
  const wanted = Number.isSafeInteger(column) && column >= 1 ? column : 1;
  const at = start + wanted - 1;
  if (at < lineEnd) return read.places[at] ?? null;
  // Past the line's end: the place after its last character, or its own start when empty.
  const last = read.places[lineEnd - 1];
  if (lineEnd > start && last !== undefined) return { line: last.line, column: last.column + 1 };
  return read.places[start] ?? endOf(source);
}

/**
 * The place after the source's last character.
 */
function endOf(source: string): SourcePlace {
  const lines = source.split(/\r\n|\r|\n/);
  return { line: lines.length, column: (lines.at(-1) ?? "").length + 1 };
}
