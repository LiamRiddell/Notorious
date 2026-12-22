/**
 * @module
 *
 * The pieces of Mermaid flowchart text a board's relationships are written in (ADR-0320): the
 * short aliases blocks and connectors are named by, labels made safe to sit inside a quoted
 * Mermaid string whatever they hold, and the one line each block and each connector is written
 * as. Mermaid is a read format only: nothing here, or anywhere, makes a board from it.
 *
 * A block's line is its alias, then its label in the marks of its kind (`a["Plan"]` for a sticky,
 * `a[["Plan"]]` for a note, `a(["Plan"])` for a shape, `a["image: Plan"]` for any other kind); a
 * frame or group is a `subgraph` instead. A connector's line names it too, with Mermaid's edge id
 * (`a k@--> b`), so an answer's map of ids covers connectors as well as blocks.
 *
 * ```mermaid
 * flowchart LR
 *   LABEL["title or text"] --> FLAT["oneLine: one line, at most 120 characters"]
 *   FLAT --> SAFE["mermaidText: quotes, pipes and entities as codes"]
 *   SAFE --> NODE["nodeLine"]
 *   LOOK["direction and stroke"] --> EDGE["edgeLine"]
 * ```
 */
import type { BlockKind, RelationshipQuery } from "@notorious/protocol";
import { blockDefinition, holdsBlocks } from "../blocks/registry.ts";

/**
 * The longest label the relationship text carries, in characters; a longer one is cut and ends in
 * an ellipsis. The whole text stays one `board.block.read` away.
 */
export const MAX_LABEL_CHARACTERS = 120;

/**
 * How much the text says of each block: `topology` its alias, kind and connectors; `labels` (the
 * default) its title too and each connector's label; `geometry` also a `%%` line with its place
 * and size.
 */
export type RelationshipDetail = RelationshipQuery["detail"];

/**
 * Which way a connector points: `forward` from its `from` block to its `to` block, `backward` the
 * other way, `both` with an arrow at each end and `none` for a plain line.
 */
export type LinkDirection = "forward" | "backward" | "both" | "none";

/**
 * The letters an alias may start with: never `o` or `x`, which after a link would read as a
 * circle or cross end (`a --o b`).
 */
const FIRST_LETTERS = "abcdefghijklmnpqrstuvwyz";

/**
 * The characters an alias continues with.
 */
const LATER_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Words Mermaid reads as keywords in a flowchart, compared in lower case, which no alias may be.
 */
const RESERVED = new Set([
  "end",
  "graph",
  "flowchart",
  "subgraph",
  "style",
  "class",
  "classdef",
  "click",
  "linkstyle",
  "call",
  "href",
  "direction",
  "default",
  "interpolate",
  "tb",
  "td",
  "bt",
  "rl",
  "lr",
]);

/**
 * The alias at place `index` of the endless list a, b, ... z, ab, ...: one letter for the first
 * 24, then a letter and as many later characters as it takes. Reserved words are not skipped
 * here; `nextAlias` skips them.
 */
function aliasAt(index: number): string {
  let rest = index;
  let alias = FIRST_LETTERS.charAt(rest % FIRST_LETTERS.length);
  rest = Math.floor(rest / FIRST_LETTERS.length);
  while (rest > 0) {
    rest -= 1;
    alias += LATER_LETTERS.charAt(rest % LATER_LETTERS.length);
    rest = Math.floor(rest / LATER_LETTERS.length);
  }
  return alias;
}

/**
 * The alias at place `next` of the list, or the first one after it that is no reserved word, with
 * the place after it: an index hands these out one at a time and never twice.
 */
export function nextAlias(next: number): { readonly alias: string; readonly next: number } {
  let place = next;
  let alias = aliasAt(place++);
  while (RESERVED.has(alias)) alias = aliasAt(place++);
  return { alias, next: place };
}

/**
 * An alias as the index writes them, and as a saved index must hold them: a letter other than `o`
 * or `x`, then letters and digits, and no reserved word.
 */
export function isAlias(value: string): boolean {
  return /^[a-np-wyz][a-z0-9]{0,11}$/u.test(value) && !RESERVED.has(value);
}

/**
 * `text` on one line: every run of white space and control characters, line breaks included,
 * becomes one space, the marks that turn text right to left are dropped so a label reads in the
 * order it is written, and a text longer than MAX_LABEL_CHARACTERS is cut at a character boundary
 * and ends in an ellipsis.
 */
export function oneLine(text: string): string {
  // A broken half of a character becomes U+FFFD, so the text is always well formed.
  const flat = text.toWellFormed().replace(/[‪-‮⁦-⁩]/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (flat.length <= MAX_LABEL_CHARACTERS) return flat;
  const characters = [...flat];
  if (characters.length <= MAX_LABEL_CHARACTERS) return flat;
  return `${characters.slice(0, MAX_LABEL_CHARACTERS - 1).join("").trimEnd()}…`;
}

/**
 * `text` as the inside of a quoted Mermaid string: the characters that would end it or start an
 * entity or a Markdown string are written as entity codes, and an empty text as one space.
 */
export function mermaidText(text: string): string {
  if (text === "") return " ";
  return text.replace(/[#"|`\\<>]/gu, (character) => `#${character.codePointAt(0) ?? 0};`);
}

/**
 * Whether blocks of `kind` hold others (a frame or a group), and so are written as a subgraph.
 */
export function holdsOthers(kind: BlockKind): boolean {
  return holdsBlocks(kind);
}

/**
 * The opening and closing marks of a block of each kind, as its module gives them, so the kind
 * reads from its shape; `[` `]` for a kind whose module gives none.
 */
function nodeMarks(kind: BlockKind): readonly [string, string] {
  return blockDefinition(kind)?.relationshipMarks ?? ["[", "]"];
}

/**
 * The words a block is shown with at `detail`: its kind alone at `topology`; else its label, with
 * the kind in front for a kind its shape does not tell (`image: Plan`), or the kind alone when it
 * has no label.
 */
function nodeWords(kind: BlockKind, label: string, detail: RelationshipDetail): string {
  if (detail === "topology") return kind;
  const shown = blockDefinition(kind)?.relationshipMarks !== undefined || holdsOthers(kind);
  if (label === "") return kind;
  return shown ? label : `${kind}: ${label}`;
}

/**
 * The line a block that holds no others is written as: `a["Plan"]`.
 */
export function nodeLine(
  alias: string,
  kind: BlockKind,
  label: string,
  detail: RelationshipDetail,
): string {
  const [open, close] = nodeMarks(kind);
  return `${alias}${open}"${mermaidText(nodeWords(kind, label, detail))}"${close}`;
}

/**
 * The line that opens the subgraph of a frame or group: `subgraph f["Partners"]`.
 */
export function subgraphLine(
  alias: string,
  kind: BlockKind,
  label: string,
  detail: RelationshipDetail,
): string {
  return `subgraph ${alias}["${mermaidText(nodeWords(kind, label, detail))}"]`;
}

/**
 * The `%%` line with a block's place and size, as the `geometry` detail writes it.
 */
export function geometryLine(
  alias: string,
  place: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): string {
  const round = (value: number): number => Math.round(value * 100) / 100;
  return `%% ${alias} at ${round(place.x)} ${round(place.y)} size ${round(place.w)} ${
    round(place.h)
  }`;
}

/**
 * The link Mermaid draws a connector with: `-->`, `-.->`, `<-->`, `<-.->`, `---` or `-.-`.
 * A backward connector is written turned around, so it uses the forward link.
 */
function linkOf(direction: LinkDirection, dashed: boolean): string {
  const line = dashed ? "-.-" : "--";
  if (direction === "both") return `<${line}>`;
  if (direction === "none") return dashed ? "-.-" : "---";
  return `${line}>`;
}

/**
 * A connector as `edgeLine` writes it.
 */
export interface EdgeLook {
  readonly alias: string;
  readonly fromAlias: string;
  readonly toAlias: string;
  readonly direction: LinkDirection;
  readonly dashed: boolean;
  readonly label: string;
}

/**
 * The line a connector is written as, named by its alias: `a k@--> b`, `a k@-.->|"if no"| b`.
 * A backward connector is written from its `to` end, so every line reads the way its arrow
 * points. Labels are left out at `topology`.
 */
export function edgeLine(edge: EdgeLook, detail: RelationshipDetail): string {
  const backward = edge.direction === "backward";
  const from = backward ? edge.toAlias : edge.fromAlias;
  const to = backward ? edge.fromAlias : edge.toAlias;
  const link = linkOf(edge.direction, edge.dashed);
  if (detail === "topology" || edge.label === "") return `${from} ${edge.alias}@${link} ${to}`;
  return `${from} ${edge.alias}@${link}|"${mermaidText(edge.label)}"| ${to}`;
}
