/**
 * @module
 * The parts of a Mermaid source line its editor colors (#1412): `%%` comments and `%%{ }%%`
 * directives, the words Mermaid gives a meaning (a diagram's keyword, `subgraph`, `participant`,
 * `end` and the rest), the arrows and links between shapes, and quoted labels. It is a light
 * reading of one line at a time, never a parse: it colors what a person types as they type it and
 * costs a few regular expressions per line on screen. Mermaid itself says what is wrong, by line
 * and column. Plain text, no CodeMirror, so it is tested on its own.
 */

/**
 * The kinds of part a line is colored by.
 */
export type SourceTokenKind = "comment" | "directive" | "keyword" | "arrow" | "string";

/**
 * One colored part of a line: where it starts and ends in the line, in UTF-16 units, and its kind.
 */
export interface SourceToken {
  readonly from: number;
  readonly to: number;
  readonly kind: SourceTokenKind;
}

/**
 * The words Mermaid gives a meaning at the start of a line: each diagram's keyword and the words
 * that open or close a part of one.
 */
const KEYWORDS: ReadonlySet<string> = new Set([
  "flowchart",
  "graph",
  "sequenceDiagram",
  "classDiagram",
  "classDiagram-v2",
  "stateDiagram",
  "stateDiagram-v2",
  "erDiagram",
  "journey",
  "gantt",
  "pie",
  "quadrantChart",
  "requirementDiagram",
  "gitGraph",
  "mindmap",
  "timeline",
  "sankey-beta",
  "xychart-beta",
  "block-beta",
  "packet-beta",
  "kanban",
  "architecture-beta",
  "radar-beta",
  "treemap-beta",
  "C4Context",
  "C4Container",
  "C4Component",
  "C4Dynamic",
  "C4Deployment",
  "subgraph",
  "end",
  "direction",
  "participant",
  "actor",
  "loop",
  "alt",
  "else",
  "opt",
  "par",
  "and",
  "critical",
  "break",
  "rect",
  "note",
  "Note",
  "activate",
  "deactivate",
  "autonumber",
  "class",
  "classDef",
  "style",
  "linkStyle",
  "click",
  "state",
  "section",
  "title",
  "dateFormat",
  "axisFormat",
  "commit",
  "branch",
  "checkout",
  "merge",
]);

/**
 * The longest line read, in UTF-16 units: past it a line is left plain, so one enormous line costs
 * no more than a long one.
 */
export const MAX_COLORED_LINE = 2_000;

/**
 * Arrows and links: `-->`, `---`, `==>`, `-.->`, `--x`, `--o`, `<-->`, `->>`, `-)` and the like.
 */
const ARROWS = /<?(?:-{2,}|={2,}|-\.+-?)(?:>>|>|x\b|o\b)?|-{1,2}>>?|-[x)]/g;

/**
 * Quoted labels.
 */
const STRINGS = /"[^"\n]*"/g;

/**
 * The colored parts of `line`, in order and never overlapping.
 */
export function sourceTokens(line: string): readonly SourceToken[] {
  if (line.length > MAX_COLORED_LINE) return [];
  // A comment or a directive is its whole line.
  const start = line.length - line.trimStart().length;
  if (line.startsWith("%%{", start)) return [{ from: start, to: line.length, kind: "directive" }];
  if (line.startsWith("%%", start)) return [{ from: start, to: line.length, kind: "comment" }];
  // The first word when Mermaid gives it a meaning, then the labels and the arrows outside them.
  const found: SourceToken[] = [];
  const word = /^[A-Za-z][\w-]*/.exec(line.slice(start))?.[0];
  if (word !== undefined && KEYWORDS.has(word)) {
    found.push({ from: start, to: start + word.length, kind: "keyword" });
  }
  const strings = [...line.matchAll(STRINGS)].map((match) => ({
    from: match.index,
    to: match.index + match[0].length,
    kind: "string" as const,
  }));
  const inString = (at: number) => strings.some((string) => at >= string.from && at < string.to);
  for (const match of line.matchAll(ARROWS)) {
    if (match[0] === "" || inString(match.index)) continue;
    found.push({ from: match.index, to: match.index + match[0].length, kind: "arrow" });
  }
  // In order, a part that starts inside the one before it left out.
  const ordered = [...found, ...strings].sort((first, second) => first.from - second.from);
  const kept: SourceToken[] = [];
  let end = 0;
  for (const token of ordered) {
    if (token.to <= token.from || token.from < end) continue;
    kept.push(token);
    end = token.to;
  }
  return kept;
}
