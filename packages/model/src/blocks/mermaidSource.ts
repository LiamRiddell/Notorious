/**
 * @module
 * What a Mermaid source is (#1263, ADR-0334), for every reader of a board whatever the diagrams
 * plugin's switch: the keyword a source opens with and the words for its type of diagram, the
 * fence it is written between in Markdown and read back from, the file extension Mermaid's own
 * tools give it and the source a diagram placed with none starts with. The diagram's definition,
 * its size, style and writers, is the diagrams plugin's model part
 * (`@notorious/plugin-diagrams/model`, ADR-0391); the core's import reads a JSON Canvas node
 * holding one `mermaid` fence as a diagram, a note's reader leaves such a node to the diagram, and
 * the core's export names each diagram's file by its type, so these stay here.
 */

/**
 * The source a diagram added with no text of its own starts with: two steps and a line between
 * them, which shows what the kind is for.
 */
export const MERMAID_STARTER = "flowchart LR\n  idea[Idea] --> plan[Plan]";

/**
 * The file extension Mermaid's own tools give a diagram's source.
 */
export const MERMAID_FILE_EXTENSION = ".mmd";

/**
 * The stable id of each diagram type a source may open with. A page that speaks another language
 * names a type by this id (`mermaidTypeId`) and says it from its catalog; the English below is for
 * what is not said to a person, such as a file name or an agent's reading.
 */
export const MERMAID_TYPE_IDS = [
  "flowchart",
  "sequence",
  "class",
  "state",
  "entityRelationship",
  "journey",
  "gantt",
  "pie",
  "quadrant",
  "requirement",
  "gitGraph",
  "c4",
  "mindMap",
  "timeline",
  "sankey",
  "xyChart",
  "block",
  "packet",
  "kanban",
  "architecture",
  "radar",
  "treemap",
  "venn",
] as const;

/**
 * One of `MERMAID_TYPE_IDS`.
 */
export type MermaidTypeId = typeof MERMAID_TYPE_IDS[number];

/**
 * The English words for each diagram type, by id.
 */
const TYPE_ENGLISH: Readonly<Record<MermaidTypeId, string>> = Object.freeze({
  flowchart: "Flowchart",
  sequence: "Sequence diagram",
  class: "Class diagram",
  state: "State diagram",
  entityRelationship: "Entity relationship diagram",
  journey: "User journey",
  gantt: "Gantt chart",
  pie: "Pie chart",
  quadrant: "Quadrant chart",
  requirement: "Requirement diagram",
  gitGraph: "Git graph",
  c4: "C4 diagram",
  mindMap: "Mind map",
  timeline: "Timeline",
  sankey: "Sankey diagram",
  xyChart: "XY chart",
  block: "Block diagram",
  packet: "Packet diagram",
  kanban: "Kanban board",
  architecture: "Architecture diagram",
  radar: "Radar chart",
  treemap: "Treemap",
  venn: "Venn diagram",
});

/**
 * The type id for each keyword a source may open with, by Mermaid's keyword, read through
 * `mermaidTypeId`, never by a property read on a keyword from outside.
 */
const TYPE_IDS: ReadonlyMap<string, MermaidTypeId> = new Map([
  ["flowchart", "flowchart"],
  ["graph", "flowchart"],
  ["flowchart-elk", "flowchart"],
  ["sequenceDiagram", "sequence"],
  ["classDiagram", "class"],
  ["classDiagram-v2", "class"],
  ["stateDiagram", "state"],
  ["stateDiagram-v2", "state"],
  ["erDiagram", "entityRelationship"],
  ["journey", "journey"],
  ["gantt", "gantt"],
  ["pie", "pie"],
  ["quadrantChart", "quadrant"],
  ["requirementDiagram", "requirement"],
  ["gitGraph", "gitGraph"],
  ["C4Context", "c4"],
  ["C4Container", "c4"],
  ["C4Component", "c4"],
  ["C4Dynamic", "c4"],
  ["C4Deployment", "c4"],
  ["mindmap", "mindMap"],
  ["timeline", "timeline"],
  ["sankey", "sankey"],
  ["sankey-beta", "sankey"],
  ["xychart", "xyChart"],
  ["xychart-beta", "xyChart"],
  ["block", "block"],
  ["block-beta", "block"],
  ["packet", "packet"],
  ["packet-beta", "packet"],
  ["kanban", "kanban"],
  ["architecture", "architecture"],
  ["architecture-beta", "architecture"],
  ["radar", "radar"],
  ["radar-beta", "radar"],
  ["treemap", "treemap"],
  ["treemap-beta", "treemap"],
  ["venn", "venn"],
  ["venn-beta", "venn"],
]);

/**
 * What a diagram is called when its source opens with no keyword this build knows.
 */
export const UNKNOWN_DIAGRAM = "Mermaid diagram";

/**
 * The keyword a Mermaid source opens with: the first word of its first line that is not blank, a
 * `%%` comment or directive, or part of the front matter between two `---` lines. Undefined for a
 * source that holds none. Only the first 200 lines are looked at, so a hostile source of a million
 * blank lines costs no more than a short one.
 */
export function mermaidKeyword(source: string): string | undefined {
  const lines = source.split(/\r?\n/, 200);
  let index = 0;
  // Front matter: a first line of `---`, up to the next line of `---`.
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, at) => at > 0 && line.trim() === "---");
    if (end === -1) return undefined;
    index = end + 1;
  }
  for (; index < lines.length; index++) {
    const line = (lines[index] ?? "").trim();
    if (line === "" || line.startsWith("%%")) continue;
    return /^[A-Za-z][\w-]*/.exec(line)?.[0];
  }
  return undefined;
}

/**
 * The words for the type of diagram a source draws ("Sequence diagram"), or `UNKNOWN_DIAGRAM` for
 * one that opens with no keyword this build knows. Never throws, whatever the source.
 */
export function mermaidType(source: string): string {
  const id = mermaidTypeId(source);
  return id === null ? UNKNOWN_DIAGRAM : TYPE_ENGLISH[id];
}

/**
 * The id of the type of diagram a source draws, or null for one that opens with no keyword this
 * build knows. Never throws, whatever the source.
 */
export function mermaidTypeId(source: string): MermaidTypeId | null {
  const keyword = mermaidKeyword(source);
  return (keyword === undefined ? undefined : TYPE_IDS.get(keyword)) ?? null;
}

/**
 * The English words for a type id, for what is not said to a person (a parity test holds the
 * diagrams plugin's catalog to them).
 */
export function mermaidTypeEnglish(id: MermaidTypeId): string {
  return TYPE_ENGLISH[id];
}

/**
 * The longest title a diagram's header reads from its source, in characters.
 */
export const MAX_MERMAID_TITLE = 120;

/**
 * Whether `character` is one a title is cleaned of: a control, or a mark that reorders or hides
 * text (a bidirectional override, a zero-width character), so a title can never read as something
 * it is not.
 */
function unsafeInTitle(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x61c ||
    (code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2069) || code === 0xfeff;
}

/**
 * A title as the header shows it: unsafe characters taken out, blank runs one space, one pair of
 * quotes round it taken off, at most MAX_MERMAID_TITLE characters; undefined when nothing is left.
 * Only the first 1,000 characters of a line are read, so one enormous line costs no more.
 */
function cleanedTitle(raw: string): string | undefined {
  const safe = [...raw.slice(0, 1_000)].map((character) =>
    unsafeInTitle(character) ? " " : character
  ).join("");
  const plain = safe.replace(/\s+/g, " ").trim();
  const unquoted = /^(["'])(.*)\1$/.exec(plain)?.[2]?.trim() ?? plain;
  const cut = [...unquoted].slice(0, MAX_MERMAID_TITLE).join("").trim();
  return cut === "" ? undefined : cut;
}

/**
 * The title a diagram's source gives itself (#1904): the `title:` of its front matter, else the
 * first `%% title:` line, cleaned for a header. Undefined for a source with none. Only the first
 * 200 lines are looked at, as `mermaidKeyword` reads, so a hostile source costs no more than a
 * short one. The board stores no title of its own for a diagram; the source is the one place.
 */
export function mermaidTitle(source: string): string | undefined {
  const lines = source.split(/\r?\n/, 200);
  let from = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, at) => at > 0 && line.trim() === "---");
    if (end > 0) {
      for (const line of lines.slice(1, end)) {
        const front = /^title[ \t]*:(.*)$/.exec(line);
        const title = front === null ? undefined : cleanedTitle(front[1] ?? "");
        if (title !== undefined) return title;
      }
      from = end + 1;
    }
  }
  for (const line of lines.slice(from)) {
    const comment = /^[ \t]*%%[ \t]*title[ \t]*:(.*)$/i.exec(line);
    const title = comment === null ? undefined : cleanedTitle(comment[1] ?? "");
    if (title !== undefined) return title;
  }
  return undefined;
}

/**
 * The fence a source is written between in Markdown: three backticks, or one more than the longest
 * run of backticks that starts a line of the source, so no line of it can close the fence early.
 */
export function mermaidFence(source: string): string {
  let longest = 0;
  for (const match of source.matchAll(/^[ \t]*(`{3,})/gm)) {
    longest = Math.max(longest, match[1]?.length ?? 0);
  }
  return "`".repeat(Math.max(3, longest + 1));
}

/**
 * A source as a fenced `mermaid` code block, which GitHub, Obsidian and most Markdown tools draw.
 */
export function mermaidMarkdown(source: string): string {
  const fence = mermaidFence(source);
  return `${fence}mermaid\n${source.replace(/\r\n?/g, "\n").replace(/\n+$/, "")}\n${fence}`;
}

/**
 * The source inside `text` when `text` is one fenced `mermaid` code block and nothing else (as a
 * Markdown or JSON Canvas export writes it, or Obsidian keeps one), else undefined. The closing
 * fence must be the opening one's character and at least its length, as CommonMark reads it.
 */
export function fencedMermaid(text: string): string | undefined {
  const match =
    /^[ \t]*(`{3,}|~{3,})[ \t]*mermaid[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*(`{3,}|~{3,})[ \t]*$/
      .exec(text.trim());
  if (match === null) return undefined;
  const [, open = "", body = "", close = ""] = match;
  if (close[0] !== open[0] || close.length < open.length) return undefined;
  // A line inside that would itself close the fence means the text is more than one block.
  const closes = new RegExp(`^[ \\t]*${open[0] === "`" ? "`" : "~"}{${open.length},}[ \\t]*$`, "m");
  return closes.test(body) ? undefined : body;
}

/**
 * The most characters a pasted or dropped source may hold to become a diagram: Mermaid's own limit
 * (`maxTextSize`), the diagram block's own.
 */
export const MAX_MERMAID_PASTE = 50_000;

/**
 * The words that may follow a diagram's keyword on its first line: a direction or a chart's
 * layout. Anything else after the keyword makes the line prose.
 */
const KEYWORD_MODIFIERS: ReadonlySet<string> = new Set([
  "TD",
  "TB",
  "BT",
  "RL",
  "LR",
  "horizontal",
  "vertical",
  "showData",
]);

/**
 * Whether the first meaningful line of `source` opens a Mermaid diagram: a keyword this build
 * knows, alone or followed by one direction or layout word (`flowchart LR`), or, for a pie chart,
 * `title` and the title. A line of prose that happens to start with a keyword ("Timeline for the
 * launch") does not open one.
 */
function opensDiagram(source: string): boolean {
  const keyword = mermaidKeyword(source);
  if (keyword === undefined || !TYPE_IDS.has(keyword)) return false;
  const lines = source.split(/\r?\n/, 200);
  let index = 0;
  if (lines[0]?.trim() === "---") {
    index = lines.findIndex((line, at) => at > 0 && line.trim() === "---") + 1;
  }
  for (; index < lines.length; index++) {
    const line = (lines[index] ?? "").trim();
    if (line === "" || line.startsWith("%%")) continue;
    const words = line.replace(/[;:]$/, "").split(/\s+/);
    if (words.length === 1) return true;
    if (words.length === 2) return KEYWORD_MODIFIERS.has(words[1] ?? "");
    return keyword === "pie" && (words[1] === "title" || words[1] === "showData");
  }
  return false;
}

/**
 * The Mermaid source a paste of `text` stands for (#1905), or undefined for text that is not a
 * diagram: one fenced `mermaid` block and nothing else (its body is the source), or text whose
 * first meaningful line opens a diagram and which holds at least one line more, at most
 * `MAX_MERMAID_PASTE` characters. Prose that starts with a keyword, a bare keyword, an empty
 * fence and text past the limit are no diagram. Only the first 200 lines are looked at to decide.
 */
export function pastedMermaid(text: string): string | undefined {
  const normal = text.replace(/\r\n?/g, "\n").trim();
  if (normal === "" || normal.length > MAX_MERMAID_PASTE + 20) return undefined;
  const fenced = fencedMermaid(normal);
  if (fenced !== undefined) {
    const source = fenced.trim();
    return source === "" || source.length > MAX_MERMAID_PASTE ? undefined : source;
  }
  if (normal.length > MAX_MERMAID_PASTE || !normal.includes("\n") || !opensDiagram(normal)) {
    return undefined;
  }
  return normal;
}

/**
 * What shape of text a source checked for an agent may not hold (#1905, ADR-0466): a script tag, a
 * `javascript:` address or an event attribute such as `onclick=`. Mermaid draws such text as plain
 * text, so none of it runs; it is refused by name in the core so the window is never asked to draw
 * it. Matched after Unicode compatibility folding and with zero-width characters taken out, so a
 * full-width or split spelling is read as what it looks like.
 */
const SCRIPT_SHAPES: readonly { readonly pattern: RegExp; readonly name: string }[] = Object
  .freeze([
    { pattern: /<\s*script/i, name: "a script tag" },
    { pattern: /javascript\s*:/i, name: "a javascript: address" },
    { pattern: /(^|[\s"'`<>/;])on[a-z]{3,24}\s*=/i, name: "an event attribute" },
  ]);

/**
 * The zero-width and invisible characters taken out of a source before it is read for script
 * shapes: the zero-width space, joiners, the word joiner, the soft hyphen and the byte order mark.
 */
const INVISIBLE = /[\u200B-\u200D\u2060\u00AD\uFEFF]/g;

/**
 * Why a source cannot be checked by `board.mermaid.check`, in words an agent reads, or null when
 * it can: it is empty (or only blank), longer than `MAX_MERMAID_PASTE` characters, or holds script
 * shaped text.
 */
export function mermaidSourceProblem(source: string): string | null {
  if (source.trim() === "") return "the source is empty";
  if (source.length > MAX_MERMAID_PASTE) {
    return `the source is longer than ${MAX_MERMAID_PASTE.toLocaleString("en-US")} characters`;
  }
  const folded = source.normalize("NFKC").replace(INVISIBLE, "");
  const found = SCRIPT_SHAPES.find((shape) => shape.pattern.test(folded));
  return found === undefined ? null : `the source holds ${found.name}, which is refused`;
}
