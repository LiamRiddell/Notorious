/**
 * @module
 * A cheap count of the nodes a flowchart's source names (#1904), for the mirror a screen reader
 * hears ("Flowchart, 6 nodes"). It reads the text only, never the parser, so it costs a scan and
 * runs before any drawing exists; it counts a flowchart and leaves every other type to be heard by
 * its type alone, since a count that may be wrong is worse than none.
 */
import { mermaidKeyword } from "./mermaidSource.ts";

/**
 * The most lines read for a count: a source longer than this is counted from its first lines.
 */
const MOST_LINES = 2_000;

/**
 * The most distinct nodes counted, so a hostile source cannot grow the set without end.
 */
export const MOST_COUNTED_NODES = 5_000;

/**
 * The words that open a line which names no node: a block's own lines, styling and clicks.
 */
const NO_NODE_LINE =
  /^(?:subgraph|end|style|classDef|class|click|linkStyle|direction|accTitle|accDescr|%%|---)(?![\p{L}\p{N}_])/u;

/**
 * Quoted text, and what sits inside brackets, braces and parentheses: the label of a node, which
 * is never its id. Applied until nothing more is taken, so `a[(db)]` and `b((x))` empty out.
 */
const LABEL_TEXT = /"[^"]*"|\[[^[\]]*\]|\([^()]*\)|\{[^{}]*\}/g;

/**
 * A link whose words sit inside it, written with dashes or with equals signs.
 */
const SPOKEN_LINK = /(?:--|==)[ \t][^\-=>|\n]*?[ \t](?:-->|---|==>|===)/g;

/**
 * An arrow or a plain link, its head and tail marks and its dotted and thick forms included.
 */
const LINK = /(?:[ \t][xo]|<)?(?:-{2,}|={2,}|-\.+-)[>xo]?|~{3,}/;

/**
 * The id a node statement opens with.
 */
const NODE_ID = /^[ \t]*([\p{L}\p{N}_]+)/u;

/**
 * The keyword a flowchart opens with, and its direction when it gives one.
 */
const OPENING = /^(?:flowchart-elk|flowchart|graph)(?:[ \t]+(?:TB|TD|BT|RL|LR))?/;

/**
 * The flowchart keywords: the types whose nodes are counted.
 */
const COUNTED_KEYWORDS: ReadonlySet<string> = new Set(["flowchart", "graph", "flowchart-elk"]);

/**
 * Takes the labels out of a statement until none is left (at most four rounds, since each round
 * takes the innermost pair).
 */
function withoutLabels(statement: string): string {
  let text = statement;
  for (let round = 0; round < 4; round++) {
    const next = text.replace(LABEL_TEXT, "");
    if (next === text) break;
    text = next;
  }
  return text.replace(/\|[^|]*\|/g, "");
}

/**
 * The node ids one statement names: the ids before and after each link, with `&` joining several.
 */
function idsOfStatement(statement: string, into: Set<string>): void {
  const bare = withoutLabels(statement.replace(SPOKEN_LINK, "-->"));
  for (const piece of bare.split(new RegExp(LINK.source, "g"))) {
    for (const part of piece.split("&")) {
      const id = NODE_ID.exec(part)?.[1];
      if (id !== undefined && into.size < MOST_COUNTED_NODES) into.add(id);
    }
  }
}

/**
 * The number of distinct nodes a flowchart's source names, or undefined for a source that is no
 * flowchart or names none (a count of zero is not worth saying). Never throws, whatever the
 * source; only the first 2,000 lines are read, and at most `MOST_COUNTED_NODES` nodes counted.
 */
export function mermaidNodeCount(source: string): number | undefined {
  const keyword = mermaidKeyword(source);
  if (keyword === undefined || !COUNTED_KEYWORDS.has(keyword)) return undefined;
  const ids = new Set<string>();
  const lines = source.split(/\r?\n/, MOST_LINES);
  // Front matter, a first line of `---` up to the next one, names no node.
  let at = 0;
  if (lines[0]?.trim() === "---") {
    at = lines.findIndex((line, index) => index > 0 && line.trim() === "---") + 1;
    if (at === 0) return undefined;
  }
  let opened = false;
  for (; at < lines.length; at++) {
    let trimmed = (lines[at] ?? "").trim();
    if (trimmed === "" || trimmed.startsWith("%%")) continue;
    // The first line left holds the keyword and a direction, and may go on with statements.
    if (!opened) {
      opened = true;
      trimmed = trimmed.replace(OPENING, "");
    }
    for (const statement of trimmed.split(";")) {
      if (!NO_NODE_LINE.test(statement.trim())) idsOfStatement(statement, ids);
    }
  }
  return ids.size === 0 ? undefined : ids.size;
}
