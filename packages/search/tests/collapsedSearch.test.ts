/**
 * @module
 * Search reads a collapsed card exactly as it reads an open one (docs/features/collapsible-cards.md,
 * #1509): collapsing hides a card's body from the canvas, never its words from the index, so the
 * text of a folded note, its title and its tag names are found, ranked and counted the same, and
 * a search made while a card is folded finds the same block with the same snippet words as one made
 * after it opens. Hostile: a card named like an inherited property and a board of 10,000 folded cards.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { SearchIndex } from "../module.ts";
import { searchBlocksOf } from "../src/boardText.ts";

const BOARD = "b1";

/**
 * A board of two notes holding the same words, one of them collapsed.
 */
function board(): Board {
  // Two notes with the same title and text; only the second is collapsed afterwards.
  const made = Board.create();
  made.addBlock({
    id: "open",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    title: "Trip budget",
    text: "Flights cost 640 pounds\nHotel near the harbor",
  });
  made.addBlock({
    id: "folded",
    kind: "note",
    x: 400,
    y: 0,
    w: 320,
    h: 240,
    title: "Trip budget",
    text: "Flights cost 640 pounds\nHotel near the harbor",
  });
  made.setCollapsed("folded", true);
  made.commit();
  return made;
}

/**
 * An index holding every block of `source`, on board `b1`.
 */
function indexOf(source: Board): SearchIndex {
  const index = new SearchIndex();
  for (const block of searchBlocksOf(source)) index.set({ ...block, board: BOARD });
  return index;
}

Deno.test("collapsed search: the text of a folded card is found as in an open one", () => {
  const made = board();
  assertEquals(made.block("folded")?.collapsed, true);
  const index = indexOf(made);
  for (const query of ["harbor ", "flights ", "640 ", "pounds ", "trip budget ", "harb"]) {
    const ids = index.search(query).hits.map((hit) => hit.id).sort();
    assertEquals(ids, ["folded", "open"], query);
  }
  // Both are scored alike: a folded card is neither lifted nor sunk by being folded.
  const scores = index.search("harbor ").hits.map((hit) => hit.score);
  assertEquals(new Set(scores).size, 1);
});

Deno.test("collapsed search: folding and unfolding a card changes nothing the index holds", () => {
  const made = board();
  const before = searchBlocksOf(made);
  made.setCollapsed("open", true);
  made.setCollapsed("folded", false);
  made.commit();
  const after = searchBlocksOf(made);
  assertEquals(after, before, "the words a block gives the index do not depend on its fold");
  made.setCollapsed("folded", true);
  made.setCollapsed("open", false);
  made.commit();
  assertEquals(searchBlocksOf(made), before);
});

Deno.test("collapsed search: text typed into a folded card is found at once", () => {
  const made = board();
  made.insertText("folded", 0, "Passport renewal\n");
  made.commit();
  const index = indexOf(made);
  assertEquals(index.search("passport ").hits.map((hit) => hit.id), ["folded"]);
  assertEquals(made.block("folded")?.collapsed, true);
});

Deno.test("collapsed search: hostile: a folded card named like an inherited property is found as text", async () => {
  await expectPrototypeUntouched(() => {
    const made = Board.create();
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const word of words) {
      made.addBlock({ id: word, kind: "note", x: 0, y: 0, w: 320, h: 240, text: "needle" });
      made.setCollapsed(word, true);
    }
    made.commit();
    const index = indexOf(made);
    assertEquals(index.search("needle ").hits.map((hit) => hit.id).sort(), [...words].sort());
  });
});

Deno.test("collapsed search: hostile: 10,000 folded cards are all found by their words", () => {
  const made = Board.create();
  for (let each = 0; each < 10_000; each++) {
    made.addBlock({
      id: `c${each}`,
      kind: "note",
      x: each,
      y: 0,
      w: 320,
      h: 240,
      text: `unique${each} shared`,
    });
    made.setCollapsed(`c${each}`, true);
  }
  made.commit();
  const index = indexOf(made);
  // A typo is forgiven by word length, so near words may follow; the exact word ranks first.
  assertEquals(index.search("unique7777 ").hits[0]?.id, "c7777");
  assertEquals(index.search("shared ").total, 10_000);
});
