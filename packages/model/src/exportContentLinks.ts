/**
 * @module
 * How a vault export links each pointing block to its written content (#1676, #2140): a `[Data](…)`
 * line in Markdown, named from the board's folder; a `file` node below the block in JSON Canvas,
 * joined by an edge labeled Data and named from the export's folder, both marked
 * `notoriousContent` so an import passes them over. Once content is written, its names are kept at
 * the export's top, so a project of the same name is numbered beside them.
 *
 * ```mermaid
 * flowchart LR
 *   RUN["exportContent: board/block to content/Budget.md"] --> OF["contentLinksOf: per board, per format"]
 *   OF --> MD["Markdown: [Data](../content/Budget.md)"]
 *   OF --> CANVAS["JSON Canvas: file node, Data edge"]
 * ```
 */
import type { ExportBoard } from "./exportFiles.ts";
import type { ExportFormat } from "@notorious/protocol";

/**
 * The separator between the folders of a file's place in an export.
 */
const SEPARATOR = "/";

/**
 * The gap between a block and the file node of its content below it, in board units.
 */
const CONTENT_NODE_GAP = 24;

/**
 * The height of a content file node.
 */
const CONTENT_NODE_HEIGHT = 80;

/**
 * The file nodes of the content the board's pointing blocks were written as, each below its block
 * and joined to it by an edge labeled Data, both marked `notoriousContent` so an import passes them
 * over. Their ids join the block's id and `:content`, which no block id holds (ITEM_ID_PATTERN).
 */
function contentNodes(
  board: ExportBoard,
  written: ReadonlySet<string>,
): { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] } {
  const nodes: Record<string, unknown>[] = [];
  const edges: Record<string, unknown>[] = [];
  for (const block of board.blocks) {
    // Only a block the canvas holds, whose content was written, gets a node.
    const file = written.has(block.id) ? board.content?.(block.id) ?? null : null;
    if (file === null) continue;
    const id = `${block.id}:content`;
    // Below the block and as wide as it, so it reads as the block's own.
    const y = Math.round(block.y + block.h + CONTENT_NODE_GAP);
    const place = { x: Math.round(block.x), y, width: Math.round(block.w) };
    nodes.push({
      id,
      type: "file",
      file,
      ...place,
      height: CONTENT_NODE_HEIGHT,
      notoriousContent: true,
    });
    edges.push({
      id: `${id}:edge`,
      fromNode: block.id,
      toNode: id,
      label: "Data",
      notoriousContent: true,
    });
  }
  return { nodes, edges };
}

/**
 * The Markdown line that links a block to its written content, or empty when it has none: each
 * part of the path encoded, so a name with spaces or brackets still links.
 */
export function contentLinkLine(path: string | null): string {
  if (path === null || path === "") return "";
  const encoded = path.split(SEPARATOR).map(encodeURIComponent).join("/");
  return `[Data](${encoded})`;
}

/**
 * `nodes` and `edges` of a board's JSON Canvas with the file node and edge of each pointing block
 * whose content was written, among the blocks `written`.
 */
export function withContentNodes(
  board: ExportBoard,
  written: ReadonlySet<string>,
  nodes: readonly unknown[],
  edges: readonly unknown[],
): { nodes: unknown[]; edges: unknown[] } {
  const data = contentNodes(board, written);
  return { nodes: [...nodes, ...data.nodes], edges: [...edges, ...data.edges] };
}

/**
 * The names the content a vault's boards point at takes at the export's top (#1676): its folders
 * and its asset list.
 */
export const CONTENT_TOP_NAMES: readonly string[] = ["content", "files", "assets.json"];

/**
 * How each board names its blocks' written content (`content`, by `board/block` from the export's
 * own folder): a JSON Canvas file names it so, and Markdown from the board's own folder at `path`,
 * one `..` for each folder between it and the top. With content written, its names are kept in the
 * top folder's `taken`, so a project of the same name is numbered beside them.
 */
export function contentLinksOf(
  root: string,
  format: ExportFormat,
  content: ReadonlyMap<string, string>,
  taken: Set<string>,
): (board: string | undefined, path: string) => (block: string) => string | null {
  if (content.size > 0) { for (const name of CONTENT_TOP_NAMES) taken.add(name); }
  return (board, path) => {
    if (board === undefined || content.size === 0) return () => null;
    const depth = path.slice(root.length + 1).split(SEPARATOR).length;
    const up = format === "canvas" ? "" : "../".repeat(depth);
    return (block) => {
      const written = content.get(`${board}/${block}`);
      return written === undefined ? null : `${up}${written}`;
    };
  };
}
