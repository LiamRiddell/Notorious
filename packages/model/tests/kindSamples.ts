/**
 * @module
 * One block of every kind, for the export tests: a sample each kind holds beyond its defaults,
 * keyed by kind so a new kind fails to compile until it has one.
 */
import { BLOCK_KINDS, type BlockKind } from "../blocks.ts";
import type { Block, ExportBoard } from "../module.ts";

/**
 * A block with its defaults filled in.
 */
export function block(fields: Partial<Block> & Pick<Block, "id" | "kind">): Block {
  return {
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    ...fields,
  };
}

/**
 * What one block of each kind holds beyond its defaults, keyed by kind, so a new kind fails to
 * compile here until it has a sample to export.
 */
export const SAMPLES: { readonly [K in BlockKind]: Partial<Block> } = {
  note: { title: "Trip budget", text: "flights = 2 * 640" },
  sticky: { title: "Pack", text: "Adapter" },
  frame: { title: "Week one", w: 2000, h: 2000 },
  boardLink: { title: "Budget", target: "01JB8Q00000000000000000BGT" },
  shape: { text: "Decide", style: { shape: "rhombus" } },
  textBlock: { text: "A heading" },
  stroke: { points: [0, 10, 0.5, 20, 0, 0.8, 40, 10, 0.5], w: 44, h: 14 },
  image: {
    title: "Coast",
    text: "A cliff",
    image: { asset: `${"ab".repeat(32)}.png`, width: 40, height: 30 },
  },
  // A group has nothing of its own; its box is all it writes (ADR-0126).
  group: { w: 400, h: 200 },
  linkCard: { title: "Ferry times", href: "https://example.com/ferry" },
  stamp: {
    w: 48,
    h: 48,
    style: { stamp: "heart" },
    created: { kind: "person", name: "Ana", at: 1_760_000_000_000 },
  },
  table: {
    title: "Packing",
    table: {
      columns: [
        { id: "item", name: "Item", type: "text", order: "V1" },
        { id: "kg", name: "Weight", type: "number", order: "V2" },
      ],
      rows: [{ id: "r1", order: "V1", cells: { item: "Tent", kg: "2.4" } }],
    },
  },
  mermaid: { w: 480, h: 320, text: "flowchart LR\n  pack[Pack] --> go[Go]" },
};

/**
 * One block of every kind, each on a row of its own.
 */
export function everyKind(): Block[] {
  return BLOCK_KINDS.map((kind, index) =>
    block({ id: `${kind}-1`, kind, x: 10, y: 300 * index, ...SAMPLES[kind] })
  );
}

/**
 * A board holding `blocks`, with no connectors or results.
 */
export function boardOf(blocks: readonly Block[], name = "Every kind"): ExportBoard {
  return { name, blocks, connectors: [], results: new Map() };
}
