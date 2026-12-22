/**
 * @module
 * Relationship reads (#1274, ADR-0320): Mermaid text of the whole board or of focus blocks and
 * what lies `depth` connectors from them `direction`, at each `detail`, with the ids map beside
 * the text; frames folded and blocks left out to keep within `budget`; and `since` answering only
 * what changed, or the whole answer when the index cannot tell. Hostile input: focus ids the board
 * does not hold, named like inherited properties, labels shaped like Mermaid or script.
 */
import "#sticky-kind";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  Board,
  boardChangesSince,
  boardVersion,
  CHARACTERS_PER_TOKEN,
  readRelationships,
  type RelationshipIndex,
  RelationshipKeeper,
  versionNumber,
} from "@notorious/model";
import type { RelationshipQuery } from "@notorious/protocol";
import { built, frame, sticky } from "./relationshipKit.ts";

const BOARD = "01JB8Q00000000000000000FWX";

/**
 * A query with the defaults `board.graph.read` fills in, and `fields` over them.
 */
function query(fields: Partial<RelationshipQuery> = {}): RelationshipQuery {
  return {
    focus: null,
    depth: 2,
    direction: "both",
    detail: "labels",
    ids: "all",
    budget: 8_000,
    ...fields,
  };
}

/**
 * A chain a to b to c to d, d dashed to e, with a and b in frame `f` and a note `n` alone.
 */
function chain(): Board {
  const board = Board.create();
  frame(board, "f", "Partners");
  sticky(board, "a", "Ask", 0, "f");
  sticky(board, "b", "Build", 100, "f");
  sticky(board, "c", "Check", 200);
  sticky(board, "d", "Deliver", 300);
  sticky(board, "e", "End", 400);
  board.addBlock({ id: "n", kind: "note", x: 0, y: 900, w: 100, h: 100, title: "Alone" });
  board.addConnector("ab", "a", "b");
  board.addConnector("bc", "b", "c", "then");
  board.addConnector("cd", "c", "d");
  board.addConnector("de", "d", "e", "", undefined, { style: { stroke: "dashed" } });
  board.commit("chain");
  return board;
}

/**
 * The alias `index` gave block or connector `id`.
 */
function alias(index: RelationshipIndex, id: string): string {
  return index.block(id)?.alias ?? index.connector(id)?.alias ?? "";
}

Deno.test("relationship read: the whole board, frames as subgraphs, ids beside the text", () => {
  const index = built(chain(), BOARD);
  const answer = readRelationships(index, query());
  const lines = answer.text.split("\n");
  assertEquals(lines[0], "flowchart LR");
  assertEquals(lines[1], `%% board ${BOARD} version ${index.version} detail labels`);
  assertEquals(answer.version, index.version);
  const [ask, build, check, partners, alone, then] = ["a", "b", "c", "f", "n", "bc"]
    .map((id) => alias(index, id));
  assertStringIncludes(
    answer.text,
    `subgraph ${partners}["Partners"]\n${ask}["Ask"]\n${build}["Build"]\nend`,
  );
  assertStringIncludes(answer.text, `${alone}[["Alone"]]`);
  assertStringIncludes(answer.text, `${build} ${then}@-->|"then"| ${check}`);
  assertStringIncludes(answer.text, `-.->`);
  // Every alias in the text is in the map.
  assertEquals(Object.keys(answer.ids).length, 7 + 4);
  assertEquals(answer.ids[ask ?? ""], "a");
  assertEquals(answer.ids[then ?? ""], "bc");
  assertEquals(answer.folded, []);
  assertEquals(answer.omitted, 0);
});

Deno.test("relationship read: a focus reaches depth connectors in its direction", () => {
  const index = built(chain(), BOARD);
  const out = readRelationships(index, query({ focus: ["b"], depth: 1, direction: "out" }));
  const named = new Set(Object.values(out.ids));
  assertEquals([...named].filter((id) => !["f", "bc"].includes(id)).sort(), ["b", "c"]);
  const back = readRelationships(index, query({ focus: ["c"], depth: 2, direction: "in" }));
  assertEquals(
    Object.values(back.ids).filter((id) => index.block(id) !== undefined).sort(),
    ["a", "b", "c", "f"],
  );
  // Depth 0 is the focus alone; a frame in the focus brings what it holds.
  const alone = readRelationships(index, query({ focus: ["f"], depth: 0 }));
  assertEquals(Object.values(alone.ids).sort(), ["a", "ab", "b", "f"]);
});

Deno.test("relationship read: ids are the focus's by default, all, or none", () => {
  const index = built(chain(), BOARD);
  const focus = readRelationships(index, query({ focus: ["a", "b"], ids: "focus" }));
  assertEquals(Object.values(focus.ids).sort(), ["a", "ab", "b"]);
  const none = readRelationships(index, query({ focus: ["a", "b"], ids: "none" }));
  assertEquals(none.ids, {});
  assertEquals(focus.text.split("\n").length, none.text.split("\n").length);
});

Deno.test("relationship read: topology says kinds, geometry adds each block's place", () => {
  const index = built(chain(), BOARD);
  const topology = readRelationships(index, query({ detail: "topology" }));
  assert(!topology.text.includes("Ask"));
  assert(!topology.text.includes("then"));
  assertStringIncludes(topology.text, `${alias(index, "a")}["sticky"]`);
  const geometry = readRelationships(index, query({ detail: "geometry" }));
  assertStringIncludes(geometry.text, `%% ${alias(index, "c")} at 200 0 size 100 100`);
});

Deno.test("relationship read: over the budget, the farthest frames fold with counted edges", () => {
  const board = Board.create();
  sticky(board, "hub", "Hub");
  for (let group = 0; group < 6; group++) {
    frame(board, `f${group}`, `Group ${group}`);
    for (let i = 0; i < 40; i++) {
      sticky(board, `g${group}x${i}`, `A block of group ${group} number ${i}`, i * 10, `f${group}`);
      if (i > 0) board.addConnector(`g${group}l${i}`, `g${group}x${i - 1}`, `g${group}x${i}`);
    }
    board.addConnector(`hub${group}`, "hub", `g${group}x0`);
    board.addConnector(`back${group}`, `g${group}x1`, "hub");
  }
  board.commit("groups");
  const index = built(board, BOARD);
  const answer = readRelationships(index, query({ focus: ["hub"], depth: 100, budget: 1_000 }));
  assert(answer.text.length <= 1_000 * CHARACTERS_PER_TOKEN, `${answer.text.length}`);
  assert(answer.folded.length > 0);
  const [first] = answer.folded;
  assertEquals(first?.blocks, 40);
  assertStringIncludes(answer.text, `${first?.alias}{{"${first?.title} (folded, 40 blocks)"}}`);
  // The edges into and out of a folded frame merge, counted, and the hub stays.
  assertStringIncludes(answer.text, `${alias(index, "hub")} -->|"1 connector"| ${first?.alias}`);
  assertStringIncludes(answer.text, `${first?.alias} -->|"1 connector"| ${alias(index, "hub")}`);
  assertStringIncludes(answer.text, "%% folded");
  assertEquals(answer.ids[alias(index, "hub")], "hub");
});

Deno.test("relationship read: past every fold, the farthest blocks are left out and counted", () => {
  const board = Board.create();
  for (let i = 0; i < 2_000; i++) {
    sticky(board, `s${i}`, `A loose block with a fairly long title, number ${i}`, i);
    if (i > 0) board.addConnector(`l${i}`, `s${i - 1}`, `s${i}`);
  }
  board.commit("loose");
  const index = built(board, BOARD);
  const answer = readRelationships(index, query({ focus: ["s0"], depth: 5_000, budget: 500 }));
  assert(answer.text.length <= 500 * CHARACTERS_PER_TOKEN, `${answer.text.length}`);
  assert(answer.omitted > 0 && answer.omitted < 2_000);
  // The focus is kept and the nearest blocks with it.
  assertEquals(answer.ids[alias(index, "s0")], "s0");
  assertEquals(answer.ids[alias(index, "s1")], "s1");
  assertEquals(answer.ids[alias(index, "s1999")], undefined);
});

Deno.test("relationship read: since a version, only what was added, changed or removed", () => {
  const board = chain();
  const keeper = new RelationshipKeeper(BOARD, board);
  const first = keeper.read(query());
  board.setTitle("n", "Not alone");
  sticky(board, "x", "Extra", 900, "f");
  board.addConnector("nx", "n", "x");
  // A connector between two blocks that did not change is written with their aliases too.
  board.addConnector("ac", "a", "c");
  board.removeBlock("e");
  board.commit("edits");
  const index = keeper.index();
  const delta = keeper.read(query({ since: first.version }));
  const lines = delta.text.split("\n");
  assertEquals(
    lines[1],
    `%% board ${BOARD} version ${index.version} detail labels since ${first.version}`,
  );
  assertStringIncludes(delta.text, `${alias(index, "n")}[["Not alone"]]`);
  // The new block is written inside its frame's subgraph, and the frame is not changed.
  assertStringIncludes(
    delta.text,
    `subgraph ${alias(index, "f")}["Partners"]\n${alias(index, "x")}["Extra"]\nend`,
  );
  assertStringIncludes(
    delta.text,
    `${alias(index, "n")} ${alias(index, "nx")}@--> ${alias(index, "x")}`,
  );
  assertStringIncludes(
    delta.text,
    `${alias(index, "a")} ${alias(index, "ac")}@--> ${alias(index, "c")}`,
  );
  assert(!delta.text.includes('"Ask"'));
  const removed = lines.find((line) => line.startsWith("%% removed")) ?? "";
  const gone = removed.split(" ").slice(2);
  assertEquals(gone.sort(), removedAliases(first.ids, ["e", "de"]));
  assertEquals(delta.whole, undefined);
  // Nothing since the latest version is a header alone.
  const nothing = keeper.read(query({ since: delta.version }));
  assertEquals(nothing.text.split("\n").filter((line) => line !== "").length, 2);
});

Deno.test("relationship read: a connector dragged off a block and back is not called removed", () => {
  const board = chain();
  const keeper = new RelationshipKeeper(BOARD, board);
  const first = keeper.read(query());
  // An end dragged onto empty canvas, then back onto the block, in two batches.
  board.reconnect("cd", "to", { x: 5, y: 5 });
  board.commit("off");
  keeper.changed();
  const off = keeper.read(query({ since: first.version }));
  const index = keeper.index();
  const gone = Object.entries(first.ids).find(([, id]) => id === "cd")?.[0] ?? "";
  assertStringIncludes(off.text, `%% removed ${gone}`);
  // Saved while the connector is off, the file still loads rather than being built again.
  const loaded = new RelationshipKeeper(BOARD, board, keeper.takeSave());
  loaded.index();
  assertEquals(loaded.origin, "loaded");
  board.reconnect("cd", "to", "d");
  board.commit("back");
  keeper.changed();
  const back = keeper.read(query({ since: first.version }));
  assertStringIncludes(
    back.text,
    `${alias(index, "c")} ${alias(index, "cd")}@--> ${alias(index, "d")}`,
  );
  assert(!back.text.includes("%% removed"), back.text);
  // A reader that saw it go reads it come back, with the alias it had.
  const again = keeper.read(query({ since: off.version }));
  assertStringIncludes(again.text, `${alias(index, "cd")}@-->`);
  assert(!again.text.includes("%% removed"), again.text);
});

/**
 * The aliases of `ids` in an earlier answer's map, sorted.
 */
function removedAliases(map: Readonly<Record<string, string>>, ids: readonly string[]): string[] {
  return Object.entries(map).filter(([, id]) => ids.includes(id)).map(([name]) => name).sort();
}

Deno.test("relationship read: a since the index cannot answer is answered whole and says so", () => {
  const board = chain();
  const keeper = new RelationshipKeeper(BOARD, board);
  const version = keeper.index().version;
  // Before the build, and after the latest version, nothing can be told.
  for (const since of [0, version - 1, version + 1, Number.MAX_SAFE_INTEGER]) {
    const answer = keeper.read(query({ since }));
    assertEquals(answer.whole, true, `${since}`);
    assertStringIncludes(answer.text, "%% [ ] sticky");
  }
});

Deno.test("hostile: focus ids the board lacks are listed, prototype names are ids", async () => {
  await expectPrototypeUntouched(() => {
    const board = chain();
    for (const word of PROTOTYPE_WORDS) sticky(board, word, word);
    board.commit("words");
    const index = built(board, BOARD);
    const answer = readRelationships(
      index,
      query({ focus: [...PROTOTYPE_WORDS, "nothing", "x".repeat(64)] }),
    );
    assertEquals(answer.missing, ["nothing", "x".repeat(64)]);
    for (const word of PROTOTYPE_WORDS) assert(Object.values(answer.ids).includes(word), word);
    const empty = readRelationships(index, query({ focus: ["nothing"] }));
    assertEquals(empty.ids, {});
    assertEquals(empty.missing, ["nothing"]);
  });
});

Deno.test("hostile: labels shaped like Mermaid, markup or script stay inside their quotes", () => {
  const board = Board.create();
  for (const [i, text] of [...TEXT_EDGES, 'end"]) --> x["', "a|b", "#9829;"].entries()) {
    // The board itself refuses a broken half of a character, so it is mended first.
    const written = text.toWellFormed();
    sticky(board, `t${i}`, written, i * 10);
    if (i > 0) board.addConnector(`l${i}`, `t${i - 1}`, `t${i}`, written.slice(0, 500));
  }
  board.commit("hostile");
  const answer = readRelationships(built(board, BOARD), query({ budget: 100_000 }));
  for (const line of answer.text.split("\n").slice(3)) {
    if (line === "" || line.startsWith("%%")) continue;
    // Each node line holds one quoted label and each edge line at most one, so no label leaked.
    const quotes = (line.match(/"/g) ?? []).length;
    assert(quotes === 0 || quotes === 2, line.slice(0, 120));
    assert(!/<|>(?!\s)/.test(line.replace(/-->|<-->|-\.->|<-\.->/g, "")), line.slice(0, 120));
  }
});

Deno.test("relationship read: a kept index answers as one built after the same edits", () => {
  const board = chain();
  const keeper = new RelationshipKeeper(BOARD, board);
  keeper.index();
  board.setParent("c", "f");
  board.reverseConnector("cd");
  board.commit("edits");
  const kept = keeper.read(query({ ids: "none" }));
  const crdt = boardVersion(board.document);
  const index = built(board, BOARD);
  // A fresh build gives aliases in its own order, so the lines match once aliases are mapped.
  const fresh = readRelationships(index, query({ ids: "none" }));
  assertEquals(kept.text.split("\n").length, fresh.text.split("\n").length);
  assertEquals(versionNumber(crdt), kept.version);
  assertEquals(boardChangesSince(board.document, keeper.index().crdt)?.blocks.size, 0);
});
