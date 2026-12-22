/**
 * @module
 * Making a whole mind map from an outline (#1833, mind-map.md sections 13 and 14):
 * `board.mindmap.add` takes a nested list, Markdown's own (a dash or a star or a number and a
 * space before each item, each level indented under the one above), and makes the root with every
 * node below it, the lines between them and every place, as one change an agent makes in one call.
 * The outline is read by indentation alone, never run: a line's words are plain text however they
 * look, a second root, an empty outline or
 * more than `MAX_OUTLINE_NODES` items or `MAX_OUTLINE_DEPTH` levels is refused by name, and nothing
 * is added. The places come from the map's own layout engine over the nodes and lines being made,
 * so a map made in one call is laid out as `board.mindmap.layout` would lay it out.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["Outline text"] --> PARSE["parseOutline: items, levels, refused by name"]
 *   PARSE --> TREE["nodes and lines, fresh ids"]
 *   TREE --> LAYOUT["the layout's engine places every node"]
 *   LAYOUT --> EDITS["one add per node, one connect per line"]
 * ```
 */
import {
  CommandError,
  FIELDS,
  MAX_OUTLINE_DEPTH,
  MAX_OUTLINE_NODES,
  MAX_OUTLINE_TEXT,
  MAX_OUTLINE_WORDS,
  object,
  type OutlineItem,
  parseOutline,
  type PlanBoard as Board,
  type RequestAnswer,
} from "@notorious/commands";
import { layOutBy, type LayoutNode } from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import {
  type BoardOperation,
  type ConnectorSide,
  type ConnectorStyle,
  MAX_COORDINATE,
} from "@notorious/protocol";
import { BRANCH_WIDTH, MAP_BRANCH_COLORS, type MapLayout } from "./mindMapBranches.ts";
import { branchShape } from "./mindMapBranches.ts";

export { MAX_OUTLINE_DEPTH, MAX_OUTLINE_NODES, MAX_OUTLINE_TEXT, MAX_OUTLINE_WORDS, parseOutline };
export type { OutlineItem };

/**
 * How each layout's engine runs, as `board.mindmap.layout` runs it.
 */
const RUNS: Readonly<
  Record<MapLayout, { readonly engine: "tree" | "mindMap"; readonly direction?: "right" | "down" }>
> = Object.freeze({
  right_tree: { engine: "tree", direction: "right" },
  right_elbows: { engine: "tree", direction: "right" },
  down_tree: { engine: "tree", direction: "down" },
  down_elbows: { engine: "tree", direction: "down" },
  two_sided: { engine: "mindMap" },
  two_sided_colorful: { engine: "mindMap" },
});

/**
 * The size of a node: a root's pill, and the same for every node below it.
 */
const NODE_SIZE = Object.freeze({ w: 160, h: 56 });

/**
 * The side facing `side`: a child on a node's right joins at its own left.
 */
const FACING: Readonly<Record<ConnectorSide, ConnectorSide>> = Object.freeze({
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right",
});

/**
 * The side `child` lies on as seen from `parent`: up or down when further off that way than across.
 */
function sideOf(
  parent: { readonly x: number; readonly y: number },
  child: { readonly x: number; readonly y: number },
): ConnectorSide {
  const across = child.x - parent.x;
  const down = child.y - parent.y;
  if (Math.abs(down) > Math.abs(across)) return down > 0 ? "bottom" : "top";
  return across < 0 ? "left" : "right";
}

/**
 * The edits that add a map made from `input.outline` at `input.x`, `input.y` (the root's top left
 * corner; 0, 0 when left out) in `input.layout` (right_tree when left out): the root, marked as the
 * map's root with its layout, then every node as plain text and the branch line joining it to its
 * parent, curved or elbowed as the layout says, in the root's color or, for two_sided_colorful, in
 * the next palette color for each first level branch and its branch's color below. Nothing is added
 * when the outline is refused (see `parseOutline`) or a node would land past the board's edge.
 */
export function planMapAdd(
  input: {
    readonly outline: string;
    readonly layout?: MapLayout;
    readonly x?: number;
    readonly y?: number;
  },
  board: Board,
): BoardOperation[] {
  const items = parseOutline(input.outline);
  const layout: MapLayout = input.layout ?? "right_tree";
  // Fresh ids, none the board or this plan already uses, then the layout engine over the tree.
  const made = new Set<string>();
  const newId = (prefix: "b" | "c") => {
    const id = newCopyId(
      prefix,
      (one) => made.has(one) || board.hasBlock(one) || board.hasConnector(one),
    );
    made.add(id);
    return id;
  };
  const ids = items.map(() => newId("b"));
  const edges = items.flatMap((item, at) =>
    item.parent === -1 ? [] : [{ from: ids[item.parent] ?? "", to: ids[at] ?? "" }]
  );
  const nodes: LayoutNode[] = ids.map((id) => ({ id, x: 0, y: 0, ...NODE_SIZE }));
  const run = RUNS[layout];
  const laid = new Map(
    layOutBy(run.engine, nodes, edges, run.direction).map((each) => [each.id, each]),
  );
  const home = laid.get(ids[0] ?? "");
  const left = input.x ?? 0;
  const top = input.y ?? 0;
  const at = (index: number) => {
    const place = laid.get(ids[index] ?? "");
    const x = Math.round((place?.x ?? 0) - (home?.x ?? 0) + left);
    const y = Math.round((place?.y ?? 0) - (home?.y ?? 0) + top);
    if (![x, y].every((value) => Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE)) {
      throw new CommandError("invalid", "the map would land past the edge of the board");
    }
    return { x, y };
  };
  return buildEdits(items, ids, at, layout, newId);
}

/**
 * The adds and connects for `items` at the places `at` gives, root first.
 */
function buildEdits(
  items: readonly OutlineItem[],
  ids: readonly string[],
  at: (index: number) => { readonly x: number; readonly y: number },
  layout: MapLayout,
  newId: (prefix: "c") => string,
): BoardOperation[] {
  const colorful = layout === "two_sided_colorful";
  const edits: BoardOperation[] = [];
  const colors: string[] = [];
  let branches = 0;
  for (const [index, item] of items.entries()) {
    const place = at(index);
    const root = item.parent === -1;
    edits.push({
      action: "add",
      block: {
        id: ids[index] ?? "",
        kind: "shape",
        ...place,
        ...NODE_SIZE,
        text: item.text,
        style: root
          ? {
            fill: "none",
            shape: "round_rectangle",
            cornerRadius: NODE_SIZE.h / 2,
            border: "violet",
            borderWidth: 2,
            mapRoot: true,
            mapLayout: layout,
          }
          : { fill: "none", border: "none", shape: "round_rectangle" },
      },
    });
    if (root) {
      colors.push("violet");
      continue;
    }
    // A first level branch starts the next palette color in a colorful map; every other line
    // takes its branch's color, or the root's.
    const color = colorful && item.parent === 0
      ? MAP_BRANCH_COLORS[branches++ % MAP_BRANCH_COLORS.length] ?? "violet"
      : colorful
      ? colors[item.parent] ?? "violet"
      : "violet";
    colors.push(color);
    const side = sideOf(at(item.parent), place);
    const style: ConnectorStyle = {
      shape: branchShape(layout),
      color,
      width: BRANCH_WIDTH,
      endCap: "none",
    };
    edits.push({
      action: "connect",
      id: newId("c"),
      from: ids[item.parent] ?? "",
      to: ids[index] ?? "",
      fromAnchor: side,
      toAnchor: FACING[side],
      style,
    });
  }
  return edits;
}

/**
 * The input of `board.mindmap.read`: any node of the map, which is read from its root.
 */
export const MAP_READ_INPUT = object({
  id: FIELDS.block,
});

/**
 * The most nodes a read walks: a map holds no more than an outline may.
 */
const MAX_READ_NODES = 2_000;

/**
 * What a map read needs of the board's reply: each block's id, place, words and style, and each
 * line's two ends. A `BlocksMessage` is one.
 */
export interface MapReadReply {
  readonly blocks: readonly {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly text: string;
    readonly title: string;
    readonly style: {
      readonly mapRoot?: boolean | undefined;
      readonly mapLayout?: string | undefined;
    };
  }[];
  readonly connectors: readonly { readonly from: unknown; readonly to: unknown }[];
}

/**
 * What `board.mindmap.read` answers (#1833): the map holding node `input.id` as an outline, the way
 * `board.mindmap.add` takes one. `root` is the root's id, `layout` its layout, `outline` the nested
 * list (each item's words on one line, two spaces a level) and `nodes` each node in outline order
 * with its id, its level (the root is 1), its parent's id (null for the root) and its words exactly
 * as stored. A node's children come in the order they stand across the flow. A block that is not
 * there is refused as missing, one in no map as invalid; a loop of lines is walked once.
 */
export function mapReadAnswer(input: { readonly id: string }, reply: MapReadReply): RequestAnswer {
  const blocks = new Map(reply.blocks.map((block) => [block.id, block]));
  if (!blocks.has(input.id)) return { ok: false, code: "missing", message: `no block ${input.id}` };
  const into = new Map<string, string>();
  const out = new Map<string, string[]>();
  for (const line of reply.connectors) {
    if (typeof line.from !== "string" || typeof line.to !== "string" || line.from === line.to) {
      continue;
    }
    if (!into.has(line.to)) into.set(line.to, line.from);
    out.set(line.from, [...out.get(line.from) ?? [], line.to]);
  }
  // Up the lines in to the root, a loop stopping the climb.
  const seen = new Set<string>();
  let at: string | undefined = input.id;
  while (at !== undefined && !seen.has(at) && blocks.get(at)?.style.mapRoot !== true) {
    seen.add(at);
    at = into.get(at);
  }
  const root = at === undefined ? undefined : blocks.get(at);
  if (root === undefined || root.style.mapRoot !== true) {
    return { ok: false, code: "invalid", message: `${input.id} is in no mind map` };
  }
  const down = root.style.mapLayout === "down_tree" || root.style.mapLayout === "down_elbows";
  const twoSided = root.style.mapLayout === "two_sided" ||
    root.style.mapLayout === "two_sided_colorful";
  const nodes: { id: string; level: number; parent: string | null; text: string }[] = [];
  const visited = new Set<string>();
  const walk = (id: string, level: number, parent: string | null) => {
    const block = blocks.get(id);
    if (block === undefined || visited.has(id) || nodes.length >= MAX_READ_NODES) return;
    visited.add(id);
    nodes.push({ id, level, parent, text: block.text !== "" ? block.text : block.title });
    const children = (out.get(id) ?? []).flatMap((child) => blocks.get(child) ?? []);
    // The two sided layouts put the root's children on both sides: the right side first, then the
    // left, each top to bottom. Every other level, and every other layout, goes across the flow.
    const sided = id === root.id && twoSided;
    const side = (block: { readonly x: number }) => block.x > root.x ? 0 : 1;
    children.sort((one, other) =>
      (sided ? side(one) - side(other) : 0) ||
      (down ? one.x - other.x || one.y - other.y : one.y - other.y || one.x - other.x)
    );
    for (const child of children) walk(child.id, level + 1, id);
  };
  walk(root.id, 1, null);
  const outline = nodes.map((node) =>
    `${"  ".repeat(node.level - 1)}- ${node.text.replace(/\s+/g, " ").trim()}`
  ).join("\n");
  return {
    ok: true,
    value: { root: root.id, layout: root.style.mapLayout ?? "right_tree", outline, nodes },
  };
}
