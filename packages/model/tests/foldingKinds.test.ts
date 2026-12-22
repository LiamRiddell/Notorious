/**
 * @module
 * Which kinds fold (#1506, ADR-0189): only a note, a sticky note and a frame, the kinds whose
 * definition says `collapsible`. The board refuses folding any other kind with `bad_block` naming
 * it, whatever the caller; unfolding is allowed for every kind; a block an older board or agent
 * stored folded on a kind that does not fold reads open and expands when asked; and the stored
 * value is kept as it was until then. Hostile: ids named like inherited properties, a block of a
 * kind this build does not know, and a board of 10,000 stored folds.
 */
import { KNOWN_KINDS } from "./knownKinds.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { blockDefinition, type BlockKind } from "../blocks.ts";
import { Board, BoardError } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * Writes a block of `kind` called `id` straight into the document, as an older board or agent left
 * it: open unless `collapsed` says otherwise, with no more than the fields a fold reads.
 */
function add(board: Board, id: string, kind: BlockKind, collapsed = false): void {
  const block = loroOf(board.document).getMap("blocks").setContainer(id, new LoroMap());
  block.set("kind", kind);
  for (const [field, value] of [["x", 0], ["y", 0], ["w", 200], ["h", 120]] as const) {
    block.set(field, value);
  }
  if (collapsed) block.set("collapsed", true);
  board.commit();
}

Deno.test("folding kinds: every kind that does not fold is refused by name, every one that does folds", () => {
  for (const kind of KNOWN_KINDS) {
    const board = Board.create();
    add(board, "b1", kind);
    const folds = blockDefinition(kind)?.fields.collapsible === true;
    if (folds) {
      board.setCollapsed("b1", true);
      assertEquals(board.block("b1")?.collapsed, true, kind);
      continue;
    }
    const refusal = assertThrows(() => board.setCollapsed("b1", true), BoardError);
    assertEquals(refusal.problem, "bad_block", kind);
    assert(refusal.message.includes("does not fold"), refusal.message);
    assertEquals(board.block("b1")?.collapsed, false, `${kind} stays open`);
  }
  // The kinds the issue names are among those refused.
  // The image, the drawing, the shape and the Mermaid diagram are among them too, as their
  // plugins' definitions say (ADR-0385, ADR-0388, ADR-0390, ADR-0391).
  for (const kind of ["textBlock", "linkCard", "boardLink"]) {
    assertEquals(blockDefinition(kind)?.fields.collapsible, false, kind);
  }
});

Deno.test("folding kinds: unfolding is allowed for every kind, and a missing block is missing", () => {
  const board = Board.create();
  add(board, "i1", "linkCard", true);
  board.setCollapsed("i1", false);
  board.commit();
  assertEquals(board.fieldOf("i1", "collapsed"), false);
  const missing = assertThrows(() => board.setCollapsed("gone", true), BoardError);
  assertEquals(missing.problem, "missing");
  assertThrows(() => Reflect.apply(board.setCollapsed, board, ["i1", "yes"]), BoardError);
});

Deno.test("folding kinds: a block stored folded on a kind that does not fold reads open and expands when asked", () => {
  const board = Board.create();
  add(board, "i1", "linkCard", true);
  add(board, "n1", "note", true);
  board.commit();
  // The document holds the old value, the read says open for the kinds that do not fold.
  assertEquals(board.fieldOf("i1", "collapsed"), true);
  assertEquals(board.block("i1")?.collapsed, false);
  assertEquals(board.block("n1")?.collapsed, true, "a note stays folded");
  assertEquals(board.blocks().get("i1")?.collapsed, false);
  // Expanding writes the stored value open, and folding it again is refused.
  board.setCollapsed("i1", false);
  assertEquals(board.fieldOf("i1", "collapsed"), false);
  assertThrows(() => board.setCollapsed("i1", true), BoardError);
});

Deno.test("folding kinds: hostile: ids named like inherited properties and a kind this build does not know", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    for (const word of PROTOTYPE_WORDS) add(board, word, "linkCard");
    for (const word of PROTOTYPE_WORDS) {
      const refusal = assertThrows(() => board.setCollapsed(word, true), BoardError);
      assertEquals(refusal.problem, "bad_block", word);
    }
    // A block of a kind a newer build wrote is never rewritten: it is missing here.
    const stranger = loroOf(board.document).getMap("blocks").setContainer("x1", new LoroMap());
    stranger.set("kind", "hologram");
    stranger.set("collapsed", true);
    board.commit();
    const refusal = assertThrows(() => board.setCollapsed("x1", true), BoardError);
    assertEquals(refusal.problem, "missing");
    assertEquals(board.block("x1"), undefined);
    return Promise.resolve();
  });
});

Deno.test("folding kinds: a board of 10,000 stored folds reads in one pass, the kinds that do not fold open", () => {
  const board = Board.create();
  for (let index = 0; index < 10_000; index++) {
    add(board, `b${index}`, index % 2 === 0 ? "linkCard" : "note", true);
  }
  board.commit();
  const started = performance.now();
  const blocks = board.blocks();
  const took = performance.now() - started;
  let folded = 0;
  for (const block of blocks.values()) if (block.collapsed) folded++;
  assertEquals(folded, 5_000);
  assertFasterThan(took, 2_000, `took ${took} ms`);
});
