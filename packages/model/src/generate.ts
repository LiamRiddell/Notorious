/**
 * @module
 * Generates realistic boards for benchmarks and tests (build prompt 02): Solve notes of a few
 * to a dozen lines, stickies, frames that contain blocks, and connectors between blocks. The
 * same seed always gives the same board content.
 */
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";
import { type BlockKind, type BlockStyle, SHAPE_TYPES } from "@notorious/protocol";

import { Board } from "./board.ts";
import { blockDefinition } from "./blocks/registry.ts";

/**
 * A small, fast, seeded random number generator (mulberry32).
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const LINES = [
  "Flights: 2 x £640",
  "Hotel: 9 nights x £118",
  "Rail pass: £310",
  "Food: 14 days x £45",
  "Total in yen: prev in JPY",
  "Budget left: £5,000 - sum",
  "Rent: £1,450 / 3",
  "Salary: £52,000 / 12",
  "Savings rate: 18%",
  "Distance: 42 km in miles",
  "Ramen for six: 6 x ¥1,200",
  "Deadline: today + 3 weeks",
  "Coffee: 3 x £3.40 x 5 days",
  "Paint: 34 m² / 12 m² per liter",
  "## Notes",
  "Remember to book the Ghibli museum early.",
];

/**
 * How a generated block of one kind looks: how many lines it holds, its size for that many
 * lines, its title and how often it is folded.
 */
interface GeneratedKind {
  readonly lines: (random: () => number) => number;
  readonly size: (lines: number) => { readonly w: number; readonly h: number };
  readonly title: (index: number) => string;
  readonly collapsedShare: number;
  /**
   * The style the block at `index` starts with, or nothing for none.
   */
  readonly style?: (index: number) => BlockStyle;
}

/**
 * Each kind as the generator makes it: notes of three to twelve lines, stickies and shapes of
 * one, each shape in the next of the 124 outlines, and empty frames.
 */
const GENERATED = Object.freeze({
  note: {
    lines: (random) => 3 + Math.floor(random() * 10),
    size: (lines) => ({ w: 320, h: 56 + lines * 24 + 40 }),
    title: (index) => `Note ${index}`,
    collapsedShare: 0.1,
  },
  sticky: { lines: () => 1, size: () => ({ w: 220, h: 180 }), title: () => "", collapsedShare: 0 },
  frame: {
    lines: () => 0,
    size: () => ({ w: 640, h: 400 }),
    title: (index) => `Frame ${index}`,
    collapsedShare: 0,
  },
  // A board link needs another board to point at, so the generator never makes one.
  boardLink: {
    lines: () => 0,
    size: () => ({ w: 320, h: 220 }),
    title: () => "",
    collapsedShare: 0,
  },
  shape: {
    lines: () => 1,
    size: () => ({ w: 200, h: 200 }),
    title: () => "",
    collapsedShare: 0,
    style: (index) => ({ shape: itemAt(SHAPE_TYPES, index % SHAPE_TYPES.length) }),
  },
  // The generator makes no text blocks yet, so the benchmark boards stay as they were measured.
  textBlock: {
    lines: () => 1,
    size: () => ({ w: 180, h: 42 }),
    title: () => "",
    collapsedShare: 0,
  },
  // A drawing needs its points, so the generator makes none and the benchmark boards stay as
  // they were measured.
  stroke: { lines: () => 0, size: () => ({ w: 40, h: 40 }), title: () => "", collapsedShare: 0 },
  // An image needs its picture in the vault, so the generator makes none and the benchmark boards
  // stay as they were measured.
  image: { lines: () => 0, size: () => ({ w: 320, h: 240 }), title: () => "", collapsedShare: 0 },
  // A group needs members, so the generator makes none and the benchmark boards stay as they were
  // measured.
  group: { lines: () => 0, size: () => ({ w: 1, h: 1 }), title: () => "", collapsedShare: 0 },
  // A link card needs its address, so the generator makes none and the benchmark boards stay as
  // they were measured.
  linkCard: {
    lines: () => 0,
    size: () => ({ w: 320, h: 80 }),
    title: () => "",
    collapsedShare: 0,
  },
  // Stamps (#1310) are measured on a board of their own (the stamp budget test), so the generator
  // makes none and the benchmark boards stay as they were measured.
  stamp: { lines: () => 0, size: () => ({ w: 48, h: 48 }), title: () => "", collapsedShare: 0 },
  // A table needs its columns and rows (#1250), so the generator makes none and the benchmark
  // boards stay as they were measured; a table draws at most MAX_DRAWN_ROWS row lines (canvas).
  table: { lines: () => 0, size: () => ({ w: 480, h: 220 }), title: () => "", collapsedShare: 0 },
  // Mermaid diagrams (#1263) are drawn by the page on first need, not by the canvas, so the
  // generator makes none and the benchmark boards stay as they were measured.
  mermaid: { lines: () => 0, size: () => ({ w: 480, h: 320 }), title: () => "", collapsedShare: 0 },
}) satisfies { readonly [K in BlockKind]: GeneratedKind };

/**
 * How big a generated board is.
 */
export interface GenerateOptions {
  readonly blocks: number;
  readonly seed?: number;
}

/**
 * The item at `index` of a list the caller knows is long enough; throws when it is not.
 */
function itemAt<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) {
    throw new ArgumentOutOfRangeError({
      message: `no item ${index} in a list of ${list.length}`,
      context: { argument: "index", limit: list.length },
    });
  }
  return item;
}

/**
 * The most blocks a generated board holds.
 */
const MAX_GENERATED_BLOCKS = 200_000;

/**
 * `count`, refused unless it is a whole number of blocks from 0 to MAX_GENERATED_BLOCKS.
 */
function blockCount(count: number): number {
  if (!Number.isInteger(count) || count < 0 || count > MAX_GENERATED_BLOCKS) {
    throw new ArgumentOutOfRangeError({
      message: "a generated board has 0 to 200,000 blocks",
      context: { argument: "blocks", limit: MAX_GENERATED_BLOCKS },
    });
  }
  return count;
}

/**
 * The kind a generated block of `kind` is in this process: itself, or a note for a kind this
 * process has no definition of (a shape where the shapes plugin's model part is not joined, as in
 * a core package's own tests), so the board is still made and a seed keeps its layout.
 */
function knownKind(kind: BlockKind): BlockKind {
  return blockDefinition(kind) === undefined ? "note" : kind;
}

/**
 * Builds a board of `blocks` blocks: about 68% notes, 12% stickies, 10% shapes and 10% frames, so
 * the benchmarks draw every kind a board usually holds. A process that has not joined the shapes
 * plugin's model makes its shapes notes (`knownKind`); the app's processes and the benchmarks join
 * it first.
 */
export function generateBoard(options: GenerateOptions): Board {
  const count = blockCount(options.blocks);
  const random = seededRandom(options.seed ?? 1);
  const board = Board.create();
  const pick = <T>(list: readonly T[]): T => itemAt(list, Math.floor(random() * list.length));
  const frames: string[] = [];
  const ids: string[] = [];
  // Lay the blocks out on a square grid, so the board's extent grows with its size.
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
  for (let i = 0; i < count; i++) {
    const id = `b${i.toString(36).padStart(5, "0")}`;
    const roll = random();
    const kind: BlockKind = knownKind(
      roll < 0.1 ? "frame" : roll < 0.22 ? "sticky" : roll < 0.32 ? "shape" : "note",
    );
    const shape: GeneratedKind = GENERATED[kind];
    const container = blockDefinition(kind)?.canContain === true;
    // The random numbers are drawn in the same order for every kind, so a seed keeps its board.
    const lines = shape.lines(random);
    const text = Array.from({ length: lines }, () => pick(LINES)).join("\n");
    const parent = !container && frames.length > 0 && random() < 0.3 ? pick(frames) : undefined;
    board.addBlock({
      id,
      kind,
      x: (i % columns) * 360,
      y: Math.floor(i / columns) * 300,
      ...shape.size(lines),
      title: shape.title(i),
      text,
      ...(parent === undefined ? {} : { parent }),
      collapsed: shape.collapsedShare > 0 && random() < shape.collapsedShare,
      ...(shape.style === undefined ? {} : { style: shape.style(i) }),
    });

    if (container) frames.push(id);
    ids.push(id);
  }
  // About one connector per five blocks; a connector never joins a block to itself.
  const connectors = Math.floor(count / 5);
  for (let i = 0; i < connectors && ids.length > 1; i++) {
    const from = pick(ids);
    let to = pick(ids);
    if (to === from) to = itemAt(ids, (ids.indexOf(from) + 1) % ids.length);
    board.addConnector(
      `c${i.toString(36).padStart(5, "0")}`,
      from,
      to,
      random() < 0.2 ? "then" : "",
    );
  }
  board.commit("board.generated");
  return board;
}
