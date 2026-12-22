import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, boardChangesSince, boardVersion, CrdtDocument } from "@notorious/model";
import { loroOf, versionVectorOf } from "../src/crdt.ts";

/**
 * A board of one sticky per text, `s0` upwards, and a connector from the first to the second.
 */
function sampleBoard(texts: readonly string[] = ["alpha", "beta", "gamma"]): Board {
  const board = Board.create();
  texts.forEach((text, index) => {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 300, y: 0, w: 200, h: 200, text });
  });
  board.addConnector("c1", "s0", "s1", "leads to");
  board.commit("sample");
  return board;
}

/**
 * The board `board` holds, read into a document of its own from its bytes, as a reader gets it.
 */
function copyOf(board: Board): CrdtDocument {
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  return document;
}

/**
 * The changes as sorted lists, for comparing.
 */
function sorted(document: CrdtDocument, since: Record<string, number>) {
  const changes = boardChangesSince(document, since);
  if (changes === null) return null;
  return {
    blocks: [...changes.blocks].sort(),
    connectors: [...changes.connectors].sort(),
    roots: [...changes.roots].sort(),
  };
}

Deno.test("board changes: nothing since the version a board is at", () => {
  const board = sampleBoard();
  const version = boardVersion(board.document);
  assertEquals(sorted(copyOf(board), version), { blocks: [], connectors: [], roots: [] });
});

Deno.test("board changes: a text edited, a block moved, added and removed, by id", () => {
  const board = sampleBoard();
  const version = boardVersion(board.document);
  board.insertText("s0", 0, "orchard ");
  board.moveBlock("s1", 40, 40);
  board.addBlock({ id: "s9", kind: "note", x: 0, y: 900, w: 200, h: 100, text: "new" });
  board.removeBlock("s2");
  board.commit("edits");
  assertEquals(sorted(copyOf(board), version), {
    blocks: ["s0", "s1", "s2", "s9"],
    connectors: [],
    roots: [],
  });
});

Deno.test("board changes: a connector changed, a tag defined and a block tagged", () => {
  const board = sampleBoard();
  const version = boardVersion(board.document);
  board.removeConnector("c1");
  board.addConnector("c2", "s1", "s2", "then");
  board.setTag({ id: "t1", name: "Risk", color: "red" });
  board.setBlockTag("s2", "t1", true);
  board.commit("links and tags");
  assertEquals(sorted(copyOf(board), version), {
    blocks: ["s2"],
    connectors: ["c1", "c2"],
    roots: ["tags"],
  });
});

Deno.test("board changes: since no version at all, every item and root", () => {
  assertEquals(boardVersion(CrdtDocument.create()), {});
  const board = sampleBoard();
  assertEquals(sorted(copyOf(board), {}), {
    blocks: ["s0", "s1", "s2"],
    connectors: ["c1"],
    roots: ["meta"],
  });
});

Deno.test("board changes: a version the copy does not hold is no diff", () => {
  const board = sampleBoard();
  const copy = copyOf(board);
  // Edits the copy has never seen: their version is ahead of it.
  board.insertText("s0", 0, "later ");
  board.commit("later");
  assertEquals(boardChangesSince(copy, boardVersion(board.document)), null);
  // Another board's version names writers this one never had.
  assertEquals(boardChangesSince(copy, boardVersion(sampleBoard().document)), null);
  // A version that is no version at all.
  assertEquals(boardChangesSince(copy, { "not a peer": 1 }), null);
  assertEquals(boardChangesSince(copy, { "12": -1 }), null);
  assertEquals(boardChangesSince(copy, { "12": 1.5 }), null);
});

Deno.test("board changes: a parallel edit is no diff either", () => {
  const board = sampleBoard();
  const other = Board.open(copyOf(board));
  board.insertText("s0", 0, "here ");
  board.commit("here");
  other.insertText("s1", 0, "there ");
  other.commit("there");
  assertEquals(boardChangesSince(copyOf(board), boardVersion(other.document)), null);
});

Deno.test("board changes: past the limit, or below a thinned board's cut, read whole", () => {
  const board = sampleBoard();
  const version = boardVersion(board.document);
  for (let index = 0; index < 5; index++) board.insertText(`s${index % 3}`, 0, `${index} `);
  board.commit("many");
  assertEquals(boardChangesSince(copyOf(board), version, 2), null);
  assert(boardChangesSince(copyOf(board), version, 100) !== null);
  // Thinned to keep history only after the edits: the saved version is below the cut.
  const thinned = CrdtDocument.create();
  thinned.import(board.document.exportThinnedSnapshot(boardVersion(board.document)));
  assertEquals(boardChangesSince(thinned, version), null);
  assertEquals(sorted(thinned, boardVersion(board.document)), {
    blocks: [],
    connectors: [],
    roots: [],
  });
});

Deno.test("board changes: items named after inherited properties are only ids", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    const version = boardVersion(board.document);
    const ids = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    ids.forEach((id, index) => {
      board.addBlock({ id, kind: "note", x: index * 300, y: 0, w: 200, h: 100, text: id });
    });
    board.commit("hostile");
    assertEquals(sorted(copyOf(board), version)?.blocks, [...ids].sort());
    // A version keyed by an inherited property is no version.
    assertEquals(boardChangesSince(copyOf(board), JSON.parse('{"__proto__": 1}')), null);
    return Promise.resolve();
  });
});

Deno.test("board changes: a bulk paste of 1,000 blocks names each block and is read from its operations quickly", () => {
  const board = sampleBoard();
  const version = boardVersion(board.document);
  for (let index = 0; index < 1_000; index++) {
    board.addBlock({
      id: `p${index}`,
      kind: "note",
      x: index,
      y: 600,
      w: 200,
      h: 100,
      text: `pasted ${index}`,
    });
  }
  board.commit("paste");
  const copy = copyOf(board);
  const started = performance.now();
  const changes = boardChangesSince(copy, version);
  const took = performance.now() - started;
  assertEquals(changes?.blocks.size, 1_000);
  assertEquals(changes?.connectors.size, 0);
  // The CRDT's diff of the same change took 200 ms on the core's thread; its operations are read
  // in a few. The bound is wide so a busy machine passes, and tight enough to fail a diff.
  assertFasterThan(took, 150, `${took} ms`);
});

Deno.test("board changes: a block added and removed since the version is named, and a text edited inside a block removed after is not lost", () => {
  const board = sampleBoard();
  const version = boardVersion(board.document);
  board.addBlock({ id: "gone", kind: "note", x: 0, y: 900, w: 200, h: 100, text: "short lived" });
  board.insertText("gone", 0, "typed ");
  board.insertText("s1", 0, "kept ");
  board.removeBlock("gone");
  board.removeBlock("s2");
  board.commit("churn");
  const changes = sorted(copyOf(board), version);
  // A place a later operation put back may be named; none that changed may be missed.
  assert(changes !== null);
  for (const id of ["s1", "s2"]) assert(changes.blocks.includes(id), id);
  assertEquals(changes.connectors, []);
});

Deno.test("board changes: a board setting names its root and no block", () => {
  const board = sampleBoard();
  const version = boardVersion(board.document);
  board.setBackground("light_blue");
  board.commit("background");
  const changes = sorted(copyOf(board), version);
  assert(changes !== null);
  assertEquals(changes.blocks, []);
  assert(changes.roots.length > 0, "the board's settings are a root");
});

/**
 * The blocks, connectors and roots the CRDT's own diff from `since` names, to compare with.
 */
function diffed(document: CrdtDocument, since: Record<string, number>) {
  const loro = loroOf(document);
  loro.commit();
  const vector = versionVectorOf(since);
  const blocks = new Set<string>();
  const connectors = new Set<string>();
  const roots = new Set<string>();
  if (vector === null) return { blocks, connectors, roots };
  const diff = loro.diff(loro.vvToFrontiers(vector), loro.oplogFrontiers(), false);
  for (const [container, change] of diff) {
    const path = loro.getPathToContainer(container);
    const root = path?.[0];
    if (path === undefined || typeof root !== "string") continue;
    // A box's key names its block, its size key with `.s` after the id (ADR-0414 section 1).
    if (root === "boxes" && change.type === "map") {
      for (const key of Object.keys(change.updated)) blocks.add(key.replace(/\.s$/, ""));
      continue;
    }
    const into = root === "blocks" ? blocks : root === "connectors" ? connectors : null;
    if (into === null) roots.add(root);
    else if (path.length === 1 && change.type === "map") {
      for (const id of Object.keys(change.updated)) into.add(id);
    } else if (typeof path[1] === "string") into.add(path[1]);
  }
  return { blocks, connectors, roots };
}

/**
 * One random edit of the sample board: a move, a text, a removal, an addition, a background or a
 * title; `next` draws from a seeded generator and `added` numbers the blocks added.
 */
function randomEdit(board: Board, next: (bound: number) => number, added: { count: number }): void {
  const id = `s${next(6)}`;
  const choice = next(6);
  if (!board.hasBlock(id)) board.addBlock({ id, kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  else if (choice === 0) board.moveBlock(id, next(900), next(900));
  else if (choice === 1) board.insertText(id, 0, `t${next(99)} `);
  else if (choice === 2) board.removeBlock(id);
  else if (choice === 3) {
    const fresh = { id: `n${added.count++}`, x: 5, y: 5, w: 200, h: 100, text: "new" };
    board.addBlock({ ...fresh, kind: "note" });
  } else if (choice === 4) board.setBackground(next(2) === 0 ? "light_blue" : null);
  else board.setTitle(id, `title ${next(99)}`);
}

Deno.test("board changes: random edits are all named by the operations, as the CRDT's diff names them", () => {
  const board = sampleBoard(["a", "b", "c", "d", "e", "f"]);
  // A seeded generator, so a failure is the same on every run.
  let seed = 7_351;
  const next = (bound: number): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return seed % bound;
  };
  const added = { count: 0 };
  for (let round = 0; round < 60; round++) {
    const version = boardVersion(board.document);
    for (let edit = 0; edit < 1 + next(5); edit++) randomEdit(board, next, added);
    board.commit(`round ${round}`);
    const copy = copyOf(board);
    const read = boardChangesSince(copy, version);
    assert(read !== null);
    const expected = diffed(copy, version);
    for (const id of expected.blocks) assert(read.blocks.has(id), `round ${round}: ${id}`);
    for (const id of expected.connectors) assert(read.connectors.has(id), `round ${round}: ${id}`);
    for (const root of expected.roots) assert(read.roots.has(root), `round ${round}: ${root}`);
  }
});

Deno.test("board changes: a title shaped as the CRDT writes a created container is refused, and the edits around it are named", () => {
  const board = sampleBoard();
  const version = boardVersion(board.document);
  // The CRDT refuses such a value, so no update can carry one to be taken for a created container.
  assertThrows(() => board.setTitle("s0", "\u{1F99C}:cid:1@1:Text"));
  board.insertText("s2", 0, "real edit ");
  board.commit("after");
  const changes = sorted(copyOf(board), version);
  assert(changes !== null);
  assertEquals(changes.blocks, ["s2"]);
});
