import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, TEXT_EDGES } from "#test-kit";
import {
  Board,
  BOARD_SCHEMA,
  boardVersion,
  type CrdtDocument,
  CrdtError,
  migrateBoard,
  SchemaError,
} from "@notorious/model";
import { MAX_SEARCH_TEXT, MAX_SEARCH_TITLE, parseSearchRequest } from "@notorious/protocol";
import {
  boardOfState,
  CONNECTOR_KIND,
  LINKED_BOARD_WORD,
  linkedBoardQuery,
  readBoardState,
  searchBlockOf,
  searchBlocksOf,
  searchBlocksOfState,
  searchConnectorsOf,
  tagNamesOf,
  wellFormed,
} from "../src/boardText.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * A board with a sticky, a frame, a note with a link and a connector, one tag on the sticky.
 */
function sampleBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Budget review" });
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 500, h: 500, title: "Quarter plan" });
  board.addBlock({ id: "n2", kind: "note", x: 200, y: 0, w: 100, h: 100, text: "Hiring" });
  board.setHref("n2", "https://example.com/careers");
  board.setTag({ id: "t1", name: "Risk", color: "red" });
  board.setBlockTag("n1", "t1", true);
  board.addConnector("c1", "n1", "n2", "blocks hiring");
  board.commit("sample");
  return board;
}

Deno.test("board text: a block's title, text, link and tag names", () => {
  const block = searchBlockOf(
    { id: "n1", kind: "note", title: "Title", text: "Body", href: "https://a.test", tags: ["t1"] },
    new Map([["t1", "Risk"]]),
  );
  assertEquals(block, {
    id: "n1",
    kind: "note",
    title: "Title",
    text: "Body\nhttps://a.test\nRisk",
  });
});

Deno.test("board text: a tag the board no longer has adds nothing", () => {
  const block = searchBlockOf(
    { id: "n1", kind: "note", title: "", text: "Body", tags: ["gone", "constructor"] },
    new Map(),
  );
  assertEquals(block.text, "Body");
});

Deno.test("board text: every block and connector of a board, connectors by their label", () => {
  const blocks = searchBlocksOf(sampleBoard());
  const byId = new Map(blocks.map((block) => [block.id, block]));
  assertEquals(byId.get("n1"), {
    id: "n1",
    kind: "sticky",
    title: "",
    text: "Budget review\nRisk",
  });
  assertEquals(byId.get("f1")?.title, "Quarter plan");
  assertEquals(byId.get("n2")?.text, "Hiring\nhttps://example.com/careers");
  assertEquals(byId.get("c1"), {
    id: "c1",
    kind: CONNECTOR_KIND,
    title: "blocks hiring",
    text: "",
  });
  assertEquals(blocks.length, 4);
});

Deno.test("board text: an empty board has nothing to index", () => {
  assertEquals(searchBlocksOf(Board.create()), []);
});

Deno.test("board text: a board's history as bytes reads as the board itself", () => {
  const board = sampleBoard();
  assertEquals(searchBlocksOfState(board.document.exportSnapshot()), searchBlocksOf(board));
});

Deno.test("board text: bytes that are no board are refused by name", () => {
  assertThrows(() => searchBlocksOfState(new Uint8Array([1, 2, 3])), CrdtError);
  // A build one schema ahead writes its number with a migration this build does not have.
  const newer = sampleBoard();
  const ahead = { from: BOARD_SCHEMA, describe: "ahead", apply: () => {} };
  migrateBoard(newer.document, [ahead], BOARD_SCHEMA + 1);
  const error = assertThrows(
    () => searchBlocksOfState(newer.document.exportSnapshot()),
    SchemaError,
  );
  assertEquals(error.problem, "newer_schema");
});

Deno.test("board text: a cut text keeps no half of a pair and the worker reads it", () => {
  // The cut falls between the two halves of an emoji, and a lone half was in the text already.
  const text = `${"x".repeat(MAX_SEARCH_TEXT - 1)}\u{1F600}`;
  const block = searchBlockOf({ id: "n1", kind: "note", title: "a\uD800b", text }, new Map());
  assertEquals(block.text.length, MAX_SEARCH_TEXT);
  assert(block.text.isWellFormed() && block.title.isWellFormed());
  assertEquals(block.title, "a�b");
  const request = { type: "search.blocks", id: 1, board: BOARD, set: [block], removed: [] };
  assert(parseSearchRequest(request).ok);
});

Deno.test("board text: well formed text is cut to its limit and nothing else changes", () => {
  assertEquals(wellFormed("", 10), "");
  assertEquals(wellFormed("abc", 0), "");
  assertEquals(wellFormed("abc", 2), "ab");
  assertEquals(wellFormed("\u{1F600}", 1), "�");
  assertEquals(wellFormed("t".repeat(MAX_SEARCH_TITLE + 5), MAX_SEARCH_TITLE).length, 500);
  for (const edge of TEXT_EDGES) {
    const cut = wellFormed(edge, 100);
    assert(cut.isWellFormed());
    if (edge.isWellFormed() && edge.length <= 100) assertEquals(cut, edge);
  }
});

Deno.test("board text: a board read from its bytes, its tags by id and its connectors", () => {
  const board = boardOfState(sampleBoard().document.exportSnapshot());
  assertEquals(board.block("n2")?.text, "Hiring");
  assertEquals([...tagNamesOf(board)], [["t1", "Risk"]]);
  assertEquals(tagNamesOf(Board.create()).size, 0);
  assertEquals(searchConnectorsOf(board), [
    { id: "c1", kind: CONNECTOR_KIND, title: "blocks hiring", text: "" },
  ]);
  assertEquals(searchConnectorsOf(Board.create()), []);
  assertThrows(() => boardOfState(new Uint8Array([0])), CrdtError);
});

Deno.test("board text: a board read with its version and what changed since one before", () => {
  const board = sampleBoard();
  const before = boardVersion(board.document);
  const whole = readBoardState(board.document.exportSnapshot(), null);
  assertEquals(whole.version, before);
  assertEquals(whole.changes, null);
  board.insertText("n2", 0, "Senior ");
  board.commit("edit");
  const read = readBoardState(board.document.exportSnapshot(), before);
  assertEquals(read.version, boardVersion(board.document));
  assertEquals([...read.changes?.blocks ?? []], ["n2"]);
  assertEquals(read.board.block("n2")?.text, "Senior Hiring");
  // A version from another board's history is no diff.
  const foreign = readBoardState(
    board.document.exportSnapshot(),
    boardVersion(Board.create().document),
  );
  assertEquals(foreign.changes, null);
});

Deno.test("board text: a board migrated as it is read knows no changes", () => {
  const board = sampleBoard();
  const before = boardVersion(board.document);
  board.insertText("n2", 0, "Senior ");
  board.commit("edit");
  // A migration writes into the copy read; the diff does not cover what it changed.
  const migrate = (document: CrdtDocument) => {
    const copy = Board.open(document);
    copy.moveBlock("n1", 40, 40);
    copy.commit("board.migrated");
  };
  const migrated = readBoardState(board.document.exportSnapshot(), before, migrate);
  assertEquals(migrated.changes, null);
  // The version is the vault's own, from before the copy was migrated.
  assertEquals(migrated.version, boardVersion(board.document));
});

Deno.test("board text: a connector's first label is its title and the rest its text (ADR-0176)", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100 });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100 });
  board.addConnector("c1", "a", "b", "", undefined, {
    labels: [
      { id: "l2", text: "maybe", position: 0.9 },
      { id: "l1", text: "yes", position: 0.1 },
      { id: "l3", text: "no", position: 0.5 },
    ],
  });
  assertEquals(searchConnectorsOf(board), [
    { id: "c1", kind: CONNECTOR_KIND, title: "yes", text: "no\nmaybe" },
  ]);
});

Deno.test("board text: a bulk paste of 1,000 blocks is read as 1,000 changed blocks in one short step", () => {
  const board = sampleBoard();
  const before = boardVersion(board.document);
  for (let index = 0; index < 1_000; index++) {
    board.addBlock({
      id: `paste${index}`,
      kind: "note",
      x: index,
      y: 700,
      w: 200,
      h: 100,
      text: `pasted note number ${index} with a few more words in it`,
    });
  }
  board.commit("paste");
  const state = board.document.exportSnapshot();
  const started = performance.now();
  const read = readBoardState(state, before);
  const took = performance.now() - started;
  assertEquals(read.changes?.blocks.size, 1_000);
  assertEquals(read.board.block("paste999")?.text.startsWith("pasted note number 999"), true);
  // Importing the history and diffing it took about 380 ms for a board of 2,000 blocks; reading
  // the operations since the saved version takes about 40. The bound is wide for a busy machine.
  assertFasterThan(took, 250, `${took} ms`);
});

Deno.test("board text: a board link's target is indexed behind the reserved word, for it alone", () => {
  const target = "01JB8Q00000000000000000PAN";
  const link = searchBlockOf(
    { id: "l1", kind: "boardLink", title: "", text: "", target },
    new Map(),
  );
  assertEquals(
    link.text,
    `
${LINKED_BOARD_WORD}${target}`,
  );
  assertEquals(linkedBoardQuery(target), `${LINKED_BOARD_WORD}${target} `);
  // Another kind never reads a `target`, so a sticky cannot be found as a board's link.
  const sticky = searchBlockOf(
    { id: "s1", kind: "sticky", title: "", text: "a", target },
    new Map(),
  );
  assertEquals(sticky.text, "a");
  const bare = searchBlockOf({ id: "l2", kind: "boardLink", title: "", text: "" }, new Map());
  assertEquals(bare.text, "");
});
