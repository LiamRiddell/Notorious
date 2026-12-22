/**
 * @module
 *
 * The relationships of one board read, as the format writers and the question solver of the
 * relationship format measurement (#1262) take them: each block with its kind, its label and the
 * frame holding it, and each connector between two blocks with its direction, whether it is
 * dashed and its label. Everything here is read from a real `blocks` reply, the message the
 * collaboration server answers a whole board read with, so every format describes exactly what
 * `board.block.read` tells an agent today.
 *
 * ```mermaid
 * flowchart LR
 *   REPLY["blocks reply"] --> GRAPH["readGraph"]
 *   GRAPH --> WRITERS["json, mermaid and compact writers"]
 *   GRAPH --> SOLVER["question solver"]
 * ```
 */
import type { BlocksMessage, BlockView, ConnectorView } from "@notorious/protocol";

/**
 * Which way a connector points: `forward` from its `from` block to its `to` block, `backward`
 * the other way, `both` with an arrow at each end and `none` for a plain line.
 */
export type LinkDirection = "forward" | "backward" | "both" | "none";

/**
 * One block as the formats name it.
 */
export interface GraphBlock {
  readonly id: string;
  readonly kind: BlockView["kind"];
  /**
   * The words a person reads the block by: its title, or its text when it has no title, on one
   * line.
   */
  readonly label: string;
  /**
   * The frame or group holding it, or null at the top of the board.
   */
  readonly parent: string | null;
}

/**
 * One connector between two blocks.
 */
export interface GraphLink {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly direction: LinkDirection;
  /**
   * Whether its line is drawn dashed or dotted rather than solid.
   */
  readonly dashed: boolean;
  /**
   * The text of its first label, on one line, or empty with none.
   */
  readonly label: string;
}

/**
 * A board's relationships.
 */
export interface RelationshipGraph {
  readonly board: string;
  /**
   * The board's version: the last change the read includes.
   */
  readonly seq: number;
  readonly blocks: readonly GraphBlock[];
  readonly links: readonly GraphLink[];
  /**
   * How many connectors have an end on a point rather than a block, which no relationship
   * format draws.
   */
  readonly freeEnds: number;
}

/**
 * The longest label the relationship formats carry, in characters; a longer one is cut and ends
 * in an ellipsis. The whole text stays one `board.block.read` away.
 */
export const MAX_LABEL_CHARACTERS = 120;

/**
 * `text` on one line: every run of white space and control characters, line breaks included,
 * becomes one space, the marks that turn text right to left are dropped so a label reads in the
 * order it is written, and a text longer than MAX_LABEL_CHARACTERS is cut at a character
 * boundary and ends in an ellipsis.
 */
export function oneLine(text: string): string {
  // A broken half of a character becomes U+FFFD, so every format holds well-formed text.
  const flat = text.toWellFormed().replace(/[‪-‮⁦-⁩]/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ").trim();
  const characters = [...flat];
  if (characters.length <= MAX_LABEL_CHARACTERS) return flat;
  return `${characters.slice(0, MAX_LABEL_CHARACTERS - 1).join("").trimEnd()}…`;
}

/**
 * The label of one block: its title, or its text when it has no title.
 */
function labelOf(block: BlockView): string {
  return oneLine(block.title.trim() === "" ? block.text : block.title);
}

/**
 * Which way a connector points, from the caps at its ends: an end with no cap carries no arrow.
 * A connector that sets no cap ends in an arrow at its `to` end, as the board draws it.
 */
export function directionOf(connector: ConnectorView): LinkDirection {
  const start = (connector.style?.startCap ?? "none") !== "none";
  const end = (connector.style?.endCap ?? "stealth") !== "none";
  if (start && end) return "both";
  if (end) return "forward";
  return start ? "backward" : "none";
}

/**
 * How a board's blocks nest: the blocks at the top, the blocks each container holds directly,
 * and which blocks are containers (a frame or a group, or any block the read says holds one).
 */
export interface BlockNesting {
  readonly roots: readonly GraphBlock[];
  readonly children: ReadonlyMap<string, readonly GraphBlock[]>;
  readonly containers: ReadonlySet<string>;
}

/**
 * How the blocks of `graph` nest, each list in the read's order. A block whose parent the read
 * does not carry, or whose parents lead round in a loop, sits at the top.
 */
export function nestingOf(graph: RelationshipGraph): BlockNesting {
  const byId = new Map(graph.blocks.map((block) => [block.id, block]));
  const children = new Map<string, GraphBlock[]>();
  const roots: GraphBlock[] = [];
  for (const block of graph.blocks) {
    const parent = block.parent;
    if (parent === null || !byId.has(parent) || leadsToItself(block, byId)) {
      roots.push(block);
      continue;
    }
    const list = children.get(parent) ?? [];
    list.push(block);
    children.set(parent, list);
  }
  const containers = new Set(children.keys());
  for (const block of graph.blocks) {
    if (block.kind === "frame" || block.kind === "group") containers.add(block.id);
  }
  return { roots, children, containers };
}

/**
 * Whether following parents up from `block` comes back to it, which no real board holds but a
 * hostile read could.
 */
function leadsToItself(block: GraphBlock, byId: ReadonlyMap<string, GraphBlock>): boolean {
  const seen = new Set<string>([block.id]);
  let parent = block.parent;
  while (parent !== null) {
    // A loop above the block that does not pass through it leaves the block nested.
    if (seen.has(parent)) return parent === block.id;
    seen.add(parent);
    parent = byId.get(parent)?.parent ?? null;
  }
  return false;
}

/**
 * Reads the relationships out of a whole board read.
 */
export function readGraph(reply: BlocksMessage): RelationshipGraph {
  const blocks = reply.blocks.map((block): GraphBlock => ({
    id: block.id,
    kind: block.kind,
    label: labelOf(block),
    parent: block.parent,
  }));
  const known = new Set(blocks.map((block) => block.id));
  const links: GraphLink[] = [];
  let freeEnds = 0;
  for (const connector of reply.connectors) {
    const { from, to } = connector;
    // A free end is a point, and a block id the read does not carry is drawn by no format.
    if (typeof from !== "string" || typeof to !== "string" || !known.has(from) || !known.has(to)) {
      freeEnds++;
      continue;
    }
    const stroke = connector.style?.stroke ?? "solid";
    links.push({
      id: connector.id,
      from,
      to,
      direction: directionOf(connector),
      dashed: stroke !== "solid",
      label: oneLine(connector.label),
    });
  }
  return { board: reply.board, seq: reply.seq, blocks, links, freeEnds };
}
