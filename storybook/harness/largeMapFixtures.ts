/**
 * @module
 * The largest board of mind maps (#1819): 10,000 nodes in maps of 100 each, a root with a tree of
 * pills below it, every branch a curved line from its parent, which the performance probe pans and
 * zooms against `canvas.pan-zoom.mind-map.fps`. Each map has the shape of one a person grows by
 * typing: a root marked as the map's root, three branches a node, the lines drawn under the nodes.
 */
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { generatedCount, type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * How many nodes one map holds, its root included.
 */
const MAP_NODES = 100;

/**
 * How many branches each node has.
 */
const BRANCHES = 3;

/**
 * How many maps stand in a row on the board.
 */
const MAPS_PER_ROW = 10;

/**
 * The room one map takes, in board units: across the depth of its tree and down its widest level.
 */
const MAP_ROOM = Object.freeze({ w: 1_400, h: 4_800 });

/**
 * A node's size and the room between levels and between nodes of a level.
 */
const NODE = Object.freeze({ w: 160, h: 48, across: 240, down: 72 });

/**
 * The level of a node, its place in that level, given its place in its map, the root being 0.
 */
function levelOf(local: number): { readonly level: number; readonly at: number } {
  let level = 0;
  let first = 0;
  let width = 1;
  while (local >= first + width) {
    first += width;
    width *= BRANCHES;
    level += 1;
  }
  return { level, at: local - first };
}

/**
 * The node `local` of map `map`: the root a pill marked as the map's root, the others plain pills.
 */
function nodeOf(map: number, local: number): SceneBlock {
  const { level, at } = levelOf(local);
  // The map's place in its row and column of maps, then the node's level across and its place down.
  const x = (map % MAPS_PER_ROW) * MAP_ROOM.w + level * NODE.across;
  const y = Math.floor(map / MAPS_PER_ROW) * MAP_ROOM.h + at * NODE.down;
  const root = local === 0;
  return note({
    id: `map-${map}-node-${local}`,
    kind: "shape",
    x,
    y,
    w: NODE.w,
    h: NODE.h,
    text: root ? `Topic ${map + 1}` : `Idea ${local}`,
    // The root is marked and heavier, as the rail's Mind map tile places it; the rest are plain pills.
    style: root
      ? {
        fill: "none",
        shape: "round_rectangle",
        cornerRadius: 24,
        border: "violet",
        borderWidth: 2,
        mapRoot: true,
        mapLayout: "right_tree",
      }
      : {
        fill: "none",
        shape: "round_rectangle",
        cornerRadius: 24,
        border: "violet",
        borderWidth: 1,
      },
  });
}

/**
 * The curved line from a node's parent to it.
 */
function branchTo(map: number, local: number): SceneConnector {
  const parent = Math.floor((local - 1) / BRANCHES);
  return {
    id: `map-${map}-line-${local}`,
    from: `map-${map}-node-${parent}`,
    to: `map-${map}-node-${local}`,
    label: "",
    fromAnchor: "right",
    toAnchor: "left",
    style: { shape: "curved" },
  };
}

/**
 * The board of `count` mind map nodes (10,000 at most), in maps of 100 in rows of ten, each node
 * after its map's root joined to its parent by a curved line.
 */
export function mindMapsBoard(count: unknown): HarnessBoard {
  const total = generatedCount(count);
  const blocks: SceneBlock[] = [];
  const connectors: SceneConnector[] = [];
  for (let index = 0; index < total; index++) {
    const map = Math.floor(index / MAP_NODES);
    const local = index % MAP_NODES;
    blocks.push(nodeOf(map, local));
    if (local > 0) connectors.push(branchTo(map, local));
  }
  return { blocks, connectors, results: [] };
}
