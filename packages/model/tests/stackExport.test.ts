/**
 * @module
 * The stacking order in exports (#187): JSON Canvas lists nodes "in ascending order by z-index",
 * so the export writes frames first, each before the frames inside it, then every other block by
 * its key, and edges by their keys; a JSON Canvas file imported adds its blocks in the file's
 * order, so a board exported and imported again stacks as it did. Markdown carries no stacking:
 * its files go in reading order.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { fieldsOf, list, read, text } from "@notorious/validation";
import {
  type Block,
  Board,
  boardToJsonCanvas,
  type Connector,
  drawOrder,
  type ExportBoard,
} from "../module.ts";
import { importJsonCanvas } from "../src/import.ts";

/**
 * A block of `kind` with key `z`.
 */
function block(id: string, kind: Block["kind"], z: string, parent: string | null = null): Block {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 300,
    h: 200,
    title: id,
    text: "",
    parent,
    collapsed: false,
    style: {},
    z,
    locked: false,
    lockedBy: null,
  };
}

/**
 * The ids of a JSON Canvas file's nodes and edges, in the order the file lists them.
 */
const CANVAS_ORDER = fieldsOf({
  nodes: list(fieldsOf({ id: text({ max: 64 }) }), { max: 100 }),
  edges: list(fieldsOf({ id: text({ max: 64 }) }), { max: 100 }),
});

Deno.test("stack export: JSON Canvas lists nodes and edges in their stacking order", () => {
  // Two connectors whose keys put them in the other order from their ids.
  const connectors: Connector[] = [
    {
      id: "c-high",
      from: "low",
      to: "high",
      label: "",
      z: "z",
      fromAnchor: "auto",
      toAnchor: "auto",
    },
    {
      id: "c-low",
      from: "low",
      to: "high",
      label: "",
      z: "a",
      fromAnchor: "auto",
      toAnchor: "auto",
    },
  ];
  const board: ExportBoard = {
    name: "Stacked",
    blocks: [
      block("high", "sticky", "W"),
      block("inner", "frame", "a", "outer"),
      block("low", "note", "U", "inner"),
      block("outer", "frame", "z"),
      block("beside", "frame", "y"),
    ],
    connectors,
    results: new Map(),
  };
  const file = read(CANVAS_ORDER, JSON.parse(boardToJsonCanvas(board)));
  assertEquals(file.nodes.map((node) => node.id), ["beside", "outer", "inner", "low", "high"]);
  assertEquals(file.edges.map((edge) => edge.id), ["c-low", "c-high"]);
});

Deno.test("stack export: a board exported and imported again stacks as it did", () => {
  // Each block has its own width, which the file keeps, to tell them apart after the import.
  const board = Board.create();
  const widths = new Map([["s1", 300], ["n1", 310], ["s2", 320], ["f1", 900]]);
  for (const [id, kind] of [["s1", "sticky"], ["n1", "note"], ["s2", "sticky"]] as const) {
    board.addBlock({ id, kind, x: 0, y: 0, w: present(widths.get(id)), h: 200 });
  }
  board.addBlock({ id: "f1", kind: "frame", x: -50, y: -50, w: 900, h: 900 });
  board.commit();
  board.setZ("block", "s1", `${present(board.block("s2")).z}V`);
  board.commit();
  const before = drawOrder([...board.blocks().values()]);
  assertEquals(before, ["f1", "n1", "s2", "s1"]);
  const exported = boardToJsonCanvas({
    name: "Trip",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  });
  const imported = importJsonCanvas(exported);
  if (!imported.ok) throw new Error(imported.reason);
  // Adding the blocks in the order the import gives them, each above the last, as the app does.
  const again = Board.create();
  for (const item of imported.blocks) {
    again.addBlock({ id: item.key, kind: item.kind, x: item.x, y: item.y, w: item.w, h: item.h });
  }
  again.commit();
  const widthsAfter = drawOrder([...again.blocks().values()]).map((id) => again.block(id)?.w);
  assertEquals(widthsAfter, before.map((id) => widths.get(id)));
});
