/**
 * @module
 * The relationship index kept through random edits equals one built from the board whole after
 * every step (#1270): blocks added, removed, retitled, moved in and out of frames, frames removed,
 * connectors drawn to blocks and points, reconnected, turned around, dashed and removed, by two
 * writers on two replicas that merge now and then, so a change from the other replica arrives as
 * one batch with edits made at the same time, frames holding each other and lines to blocks that
 * are gone among them. The keeper also loads its own saved file at the end and still matches.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import {
  Board,
  BoardError,
  CrdtDocument,
  RelationshipKeeper,
  seededRandom,
} from "@notorious/model";
import { built, frame, shapeOf, sticky } from "./relationshipKit.ts";

const BOARD = "01JB8Q00000000000000000FWX";

/**
 * One writer's replica.
 */
interface Writer {
  board: Board;
  readonly name: string;
}

/**
 * Picks one of `items` with `random`, or undefined when there are none.
 */
function pick<Item>(items: readonly Item[], random: () => number): Item | undefined {
  return items[Math.floor(random() * items.length)];
}

/**
 * The block ids and frame ids a replica holds now.
 */
function idsOf(board: Board): { readonly blocks: string[]; readonly frames: string[] } {
  const blocks = board.blockIds();
  return { blocks, frames: blocks.filter((id) => board.kindOf(id) === "frame") };
}

/**
 * One random edit by `writer`; a refusal by the board (a frame put inside itself, a block that
 * is gone) is an edit not made.
 */
function edit(writer: Writer, random: () => number, step: number): void {
  const { board } = writer;
  // Everything an edit might name is picked first, so each roll draws the same numbers.
  const { blocks, frames } = idsOf(board);
  const block = pick(blocks, random) ?? "";
  const other = pick(blocks, random) ?? "";
  const holder = pick(frames, random);
  const connector = pick(board.connectorIds(), random) ?? "";
  const id = `${writer.name}${step}`;
  const roll = Math.floor(random() * 11);
  try {
    if (roll === 0) frame(board, id, `Frame ${id}`, random() < 0.5 ? holder : undefined);
    else if (roll === 1) sticky(board, id, `Note ${id}`, step * 10, holder);
    else if (roll === 2) board.removeBlock(block);
    else if (roll === 3) board.setTitle(block, `Title ${step}`);
    else if (roll === 4) board.setParent(block, random() < 0.3 ? null : holder ?? null);
    else if (roll === 5) {
      board.addConnector(id, block, other, random() < 0.3 ? `label ${step}` : "");
    } else if (roll === 6) board.addConnector(id, block, { x: step, y: step });
    else if (roll === 7) board.removeConnector(connector);
    else if (roll === 8) board.reconnect(connector, random() < 0.5 ? "from" : "to", other);
    else if (roll === 9) board.reverseConnector(connector);
    else board.setConnectorStyle(connector, { stroke: random() < 0.5 ? "dashed" : "solid" });
    board.commit(`step ${step}`);
  } catch (error) {
    if (!(error instanceof BoardError)) throw error;
  }
}

/**
 * Brings `from`'s changes into `to`, as a merge from another device does, and opens `to`'s board
 * again over its document.
 */
function merge(from: Writer, to: Writer): void {
  to.board.document.import(from.board.document.exportSince(null));
  to.board = Board.open(to.board.document);
}

/**
 * Runs `steps` random steps from `seed`, checking the keeper of the first writer's board after
 * each one.
 */
function run(seed: number, steps: number): void {
  const random = seededRandom(seed);
  const first: Writer = { board: Board.create(), name: "a" };
  frame(first.board, "f0", "Start");
  sticky(first.board, "s0", "First", 0, "f0");
  first.board.commit("start");
  const document = CrdtDocument.create();
  document.import(first.board.document.exportSince(null));
  const second: Writer = { board: Board.open(document), name: "b" };
  // The keeper reads whatever board the first writer has now.
  const source = {
    get document() {
      return first.board.document;
    },
    block: (id: string) => first.board.block(id),
    connector: (id: string) => first.board.connector(id),
    blocks: () => first.board.blocks(),
    connectors: () => first.board.connectors(),
    connectorEnds: (id: string) => first.board.connectorEnds(id),
    parentOf: (id: string) => first.board.parentOf(id),
    hasBlock: (id: string) => first.board.hasBlock(id),
    blockIds: () => first.board.blockIds(),
    connectorIds: () => first.board.connectorIds(),
  };
  const keeper = new RelationshipKeeper(BOARD, source);
  for (let step = 0; step < steps; step++) {
    edit(random() < 0.5 ? first : second, random, step);
    if (random() < 0.2) merge(second, first);
    if (random() < 0.2) merge(first, second);
    assertEquals(
      shapeOf(keeper.index()),
      shapeOf(built(first.board, BOARD)),
      `seed ${seed}, step ${step}`,
    );
  }
  // What it saved loads back, caught up, as the same index.
  const saved = keeper.takeSave();
  const again = new RelationshipKeeper(BOARD, source, saved);
  assertEquals(shapeOf(again.index()), shapeOf(keeper.index()));
}

Deno.test("relationship property: a kept index equals a built one after every random step", () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) run(seed, 120);
});
