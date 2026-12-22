/**
 * @module
 * The largest boards of one kind each (#1819): every kind makes the blocks it names and no others,
 * a count it is given is kept within the limit, and the boards that join blocks (groups, mind maps,
 * comment pins) point only at blocks that are on the board.
 */
import { assert, assertEquals } from "@std/assert";
import { LARGE_KINDS, largeKindBoard, largeKindComments } from "../harness/largeKindFixtures.ts";
import { MAX_GENERATED_BLOCKS } from "../harness/fixtures/baseBoards.ts";
import { ALPHA_KIND_COUNT } from "../harness/alphaBoardFixtures.ts";

/**
 * The ids of a board's blocks.
 */
function idsOf(board: ReturnType<typeof largeKindBoard>): ReadonlySet<string> {
  return new Set(board.blocks.map((block) => block.id));
}

Deno.test("large kinds: the names are the ten kinds the probe lists, less those with a card", () => {
  assertEquals(
    [...LARGE_KINDS].sort(),
    ["alpha", "comment", "diagram", "frame", "group", "image", "mindMap", "note", "shape", "text"],
  );
});

Deno.test("large kinds: every board is 10,000 blocks with unique ids", () => {
  for (const kind of LARGE_KINDS) {
    const board = largeKindBoard(kind, MAX_GENERATED_BLOCKS);
    assertEquals(board.blocks.length, MAX_GENERATED_BLOCKS, kind);
    assertEquals(idsOf(board).size, MAX_GENERATED_BLOCKS, `${kind} ids`);
  }
});

Deno.test("large kinds: a count past the limit, below zero or not a number is kept in range", () => {
  for (const kind of LARGE_KINDS) {
    assertEquals(largeKindBoard(kind, 1e9).blocks.length, MAX_GENERATED_BLOCKS);
    assertEquals(largeKindBoard(kind, -5).blocks.length, 0);
    assertEquals(largeKindBoard(kind, Number.NaN).blocks.length, 0);
    assertEquals(largeKindBoard(kind, "100").blocks.length, 0);
  }
});

Deno.test("large kinds: the images draw from twenty-four pictures, each a name no story holds back", () => {
  const board = largeKindBoard("image", MAX_GENERATED_BLOCKS);
  const assets = new Set(board.blocks.map((block) => block.image?.asset));
  assertEquals(assets.size, 24);
  for (const asset of assets) {
    assert(asset !== undefined && /^[0-9a-f]{64}\.png$/.test(asset), `a blob name: ${asset}`);
    // `d4` and `e5` are the stories' missing and broken pictures; none of the board's is either.
    assert(!asset.startsWith("d4") && !asset.startsWith("e5"), `not a held back picture: ${asset}`);
  }
});

Deno.test("large kinds: the diagrams hold twelve sources, each one Mermaid reads", () => {
  const board = largeKindBoard("diagram", MAX_GENERATED_BLOCKS);
  const sources = new Set(board.blocks.map((block) => block.text));
  assertEquals(sources.size, 12);
  for (const source of sources) assert(source.startsWith("flowchart LR\n"), source);
});

Deno.test("large kinds: groups stand one to five, each box the box round its members", () => {
  const board = largeKindBoard("group", MAX_GENERATED_BLOCKS);
  const groups = board.blocks.filter((block) => block.kind === "group");
  assertEquals(groups.length, Math.ceil(MAX_GENERATED_BLOCKS / 6));
  const byId = new Map(board.blocks.map((block) => [block.id, block]));
  for (const group of groups) {
    const members = board.blocks.filter((block) => block.parent === group.id);
    assert(members.length >= 1 && members.length <= 5, `${group.id} holds ${members.length}`);
    assertEquals(group.x, Math.min(...members.map((member) => member.x)));
    assertEquals(group.y, Math.min(...members.map((member) => member.y)));
    assertEquals(group.x + group.w, Math.max(...members.map((member) => member.x + member.w)));
    assertEquals(group.y + group.h, Math.max(...members.map((member) => member.y + member.h)));
  }
  for (const block of board.blocks) {
    if (block.parent !== null) assertEquals(byId.get(block.parent)?.kind, "group");
  }
});

Deno.test("large kinds: a short group board keeps a last group of fewer blocks whole", () => {
  const board = largeKindBoard("group", 8);
  assertEquals(board.blocks.length, 8);
  assertEquals(board.blocks.filter((block) => block.kind === "group").length, 2);
});

Deno.test("large kinds: the mind maps join each node but the roots to a parent on the board", () => {
  const board = largeKindBoard("mindMap", MAX_GENERATED_BLOCKS);
  assertEquals(board.connectors.length, MAX_GENERATED_BLOCKS - 100);
  const ids = idsOf(board);
  const roots = board.blocks.filter((block) => block.style["mapRoot"] === true);
  assertEquals(roots.length, 100);
  const linked = new Set<string>();
  for (const line of board.connectors) {
    assert(typeof line.from === "string" && ids.has(line.from), `a line from ${line.id}`);
    assert(typeof line.to === "string" && ids.has(line.to), `a line to ${line.id}`);
    assert(!linked.has(String(line.to)), `one line into ${line.to}`);
    linked.add(String(line.to));
  }
});

Deno.test("large kinds: a mind map board that does not fill its last map still joins every node", () => {
  const board = largeKindBoard("mindMap", 150);
  assertEquals(board.blocks.length, 150);
  assertEquals(board.connectors.length, 148);
});

Deno.test("large kinds: a pin for every block, each naming a block that is on the board", () => {
  const board = largeKindBoard("comment", MAX_GENERATED_BLOCKS);
  const threads = largeKindComments("comment", board) ?? [];
  assertEquals(threads.length, MAX_GENERATED_BLOCKS);
  const ids = idsOf(board);
  assertEquals(new Set(threads.map((thread) => thread.id)).size, MAX_GENERATED_BLOCKS);
  for (const thread of threads) {
    assert(thread.anchor.type === "block" && ids.has(thread.anchor.block), thread.id);
    assertEquals(thread.messages.length, 1);
  }
});

Deno.test("large kinds: only the board of comments carries threads, only notes carry results", () => {
  for (const kind of LARGE_KINDS) {
    const board = largeKindBoard(kind, 100);
    assertEquals(
      largeKindComments(kind, board) !== undefined,
      kind === "comment" || kind === "alpha",
      kind,
    );
    if (kind !== "note" && kind !== "comment") assertEquals(board.results.length, 0, kind);
  }
});

Deno.test("large kinds: the shapes board turns the 21 basic outlines in turn, each named by its label", () => {
  const board = largeKindBoard("shape", MAX_GENERATED_BLOCKS);
  assert(board.blocks.every((block) => block.kind === "shape"));
  const outlines = new Set(board.blocks.map((block) => block.style["shape"]));
  assertEquals(outlines.size, 21);
  for (const block of board.blocks) assert(block.text.length > 0, block.id);
});

Deno.test("large kinds: the alpha board holds every kind of the alpha, its groups whole, a pin on each note only", () => {
  const board = largeKindBoard("alpha", MAX_GENERATED_BLOCKS);
  const kinds = new Set(board.blocks.map((block) => block.kind));
  const named = [
    "group",
    "textBlock",
    "note",
    "sticky",
    "shape",
    "frame",
    "image",
    "stroke",
    "linkCard",
    "boardLink",
  ];
  for (const kind of named) assert(kinds.has(kind), `a ${kind}`);
  assertEquals(kinds.size, ALPHA_KIND_COUNT);
  // The kinds held back for the alpha are not on it.
  for (const held of ["mermaid", "table", "mindMap"]) assert(!kinds.has(held), `no ${held}`);
  const byId = new Map(board.blocks.map((block) => [block.id, block]));
  for (const block of board.blocks) {
    if (block.parent !== null) assertEquals(byId.get(block.parent)?.kind, "group", block.id);
  }
  const notes = board.blocks.filter((block) => block.kind === "note");
  const threads = largeKindComments("alpha", board) ?? [];
  assertEquals(threads.length, notes.length);
  const onNotes = new Set(notes.map((note) => note.id));
  for (const thread of threads) {
    assert(thread.anchor.type === "block" && onNotes.has(thread.anchor.block), thread.id);
  }
  // The board links point into the vault the board carries.
  assert(board.blocks.some((block) => block.kind === "boardLink"));
  assert(board.links !== undefined, "a vault for the board links");
  // Every block stands in the cell the generated board gave it, so none overlap another.
  const cells = new Set(
    board.blocks.filter((block) => block.parent === null).map((block) => `${block.x},${block.y}`),
  );
  assertEquals(cells.size, board.blocks.filter((block) => block.parent === null).length);
});

Deno.test("large kinds: a short alpha board still holds whole groups and no more blocks than asked", () => {
  assertEquals(largeKindBoard("alpha", 30).blocks.length, 30);
  assertEquals(largeKindBoard("alpha", 3).blocks.length, 3);
  assertEquals(largeKindBoard("alpha", 0).blocks.length, 0);
});
