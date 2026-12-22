/**
 * @module
 * Tags on a board (#231, ADR-0123): the board's list in name order, a sticky carrying tags by id,
 * renames and recolors, and the refusals (a name another tag reads as in any case or look-alike, a
 * color off the palette, a ninth tag, a kind that takes none). A tag removed reads as gone from
 * every sticky and comes back on all of them with it. Two replicas, one removing a tag while the
 * other applies it, read the same board; `__proto__` is an ordinary name and id; a board never
 * given a tag keeps the bytes it had; 1,000 tags read quickly.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  CrdtDocument,
  fragmentOf,
  plainFragmentSource,
  tagLine,
  tagsOf,
} from "../module.ts";
import { MAX_BLOCK_TAGS } from "@notorious/protocol";

/**
 * A board with stickies s1 and s2, a note n and the tags Risk (red) and Idea (green).
 */
function tagged(): Board {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "s2", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "n", kind: "note", x: 0, y: 400, w: 320, h: 180 });
  board.setTag({ id: "t1", name: "Risk", color: "red" });
  board.setTag({ id: "t2", name: "Idea", color: "green" });
  board.commit();
  return board;
}

/**
 * The problem a board edit is refused with.
 */
function refusal(run: () => void): string {
  return assertThrows(run, BoardError).problem;
}

Deno.test("tags: the board's list in name order, and a sticky carrying tags by id", () => {
  const board = tagged();
  assertEquals(board.tags().map((tag) => tag.name), ["Idea", "Risk"]);
  board.setBlockTag("s1", "t1", true);
  board.setBlockTag("s1", "t2", true);
  board.setBlockTag("s1", "t2", true);
  assertEquals(board.block("s1")?.tags, ["t2", "t1"], "in the board's order, once");
  assertEquals(board.block("s2")?.tags, undefined, "none carried, none read");
  assertEquals(board.blocks().get("s1")?.tags, ["t2", "t1"]);
  board.setBlockTag("s1", "t2", false);
  board.setBlockTag("s1", "t2", false);
  assertEquals(board.block("s1")?.tags, ["t1"]);
  // Renamed and recolored, under the same id.
  board.setTag({ id: "t1", name: "Risks", color: "orange" });
  assertEquals(board.tag("t1"), { id: "t1", name: "Risks", color: "orange" });
  assertEquals(board.block("s1")?.tags, ["t1"]);
});

Deno.test("tags: a name another tag reads as, an off-palette color and bad names are refused", () => {
  const board = tagged();
  for (const name of ["risk", "RISK", "Rіsk", "Ｒｉｓｋ"]) {
    assertEquals(refusal(() => board.setTag({ id: "t9", name, color: "red" })), "exists", name);
  }
  // A tag may be renamed in its own case.
  board.setTag({ id: "t1", name: "RISK", color: "red" });
  for (const color of ["#ff0000", "crimson", "Red"]) {
    assertEquals(refusal(() => board.setTag({ id: "t9", name: "New", color })), "bad_style");
  }
  for (const name of ["", " New", "x".repeat(61), "Ne‮w"]) {
    assertEquals(refusal(() => board.setTag({ id: "t9", name, color: "red" })), "bad_text");
  }
  assertEquals(board.tags().length, 2, "nothing added");
});

Deno.test("tags: a ninth tag, a kind that takes none and a missing tag are refused", () => {
  const board = tagged();
  for (let index = 0; index < MAX_BLOCK_TAGS; index++) {
    board.setTag({ id: `k${index}`, name: `Tag ${index}`, color: "blue" });
    board.setBlockTag("s1", `k${index}`, true);
  }
  assertEquals(refusal(() => board.setBlockTag("s1", "t1", true)), "bad_block");
  assertEquals(board.block("s1")?.tags?.length, MAX_BLOCK_TAGS);
  assertEquals(refusal(() => board.setBlockTag("n", "t1", true)), "bad_block", "a note");
  assertEquals(refusal(() => board.setBlockTag("s2", "gone", true)), "missing");
  assertEquals(refusal(() => board.setBlockTag("gone", "t1", true)), "missing");
  assertEquals(refusal(() => board.removeTag("gone")), "missing");
  assertEquals(
    refusal(() => board.addBlock({ id: "n2", kind: "note", x: 0, y: 0, w: 9, h: 9, tags: ["t1"] })),
    "bad_block",
  );
});

Deno.test("tags: a tag removed is gone from every sticky and back on all with it", () => {
  const board = tagged();
  board.setBlockTag("s1", "t1", true);
  board.setBlockTag("s2", "t1", true);
  const risk = board.tag("t1");
  assert(risk !== undefined);
  board.removeTag("t1");
  assertEquals([board.block("s1")?.tags, board.block("s2")?.tags], [undefined, undefined]);
  assertEquals(board.carriesTag("s1", "t1"), true, "the sticky still stores it");
  assertEquals(board.blocksCarrying(new Set(["t1"])).toSorted(), ["s1", "s2"]);
  board.setTag(risk);
  assertEquals([board.block("s1")?.tags, board.block("s2")?.tags], [["t1"], ["t1"]]);
  // A sticky added with tags carries them; one removed since reads as none until it is back.
  board.addBlock({ id: "s3", kind: "sticky", x: 0, y: 0, w: 9, h: 9, tags: ["t1", "old"] });
  assertEquals(board.block("s3")?.tags, ["t1"]);
});

Deno.test("tags: a tag removed while another replica applies it reads the same on both", () => {
  const first = tagged();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.removeTag("t1");
  first.commit();
  second.setBlockTag("s1", "t1", true);
  second.setTag({ id: "t3", name: "Later", color: "blue" });
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.block("s1")?.tags, undefined);
  assertEquals(second.block("s1")?.tags, undefined);
  assertEquals(first.tags(), second.tags());
  assertEquals(first.tags().map((tag) => tag.name), ["Idea", "Later"]);
});

Deno.test("tags: two replicas naming two tags alike both keep theirs, in one order", () => {
  const first = tagged();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.setTag({ id: "a1", name: "Blocker", color: "red" });
  first.commit();
  second.setTag({ id: "a2", name: "blocker", color: "blue" });
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.tags(), second.tags());
  assertEquals(first.tags().filter((tag) => tag.name.toLowerCase() === "blocker").length, 2);
});

Deno.test("hostile: prototype words as names and ids are ordinary tags", () => {
  const board = tagged();
  for (const [index, word] of PROTOTYPE_WORDS.entries()) {
    board.setTag({ id: word, name: `${word} ${index}`, color: "yellow" });
    if (index < MAX_BLOCK_TAGS) board.setBlockTag("s2", word, true);
  }
  assertEquals(board.tag("__proto__")?.color, "yellow");
  assertEquals(board.block("s2")?.tags?.length, Math.min(PROTOTYPE_WORDS.length, MAX_BLOCK_TAGS));
  assertEquals(Object.hasOwn(Object.prototype, "color"), false);
  board.setTag({ id: "p", name: "__proto__", color: "red" });
  assertEquals(board.tag("p")?.name, "__proto__");
});

Deno.test("tags: a board never given one keeps its bytes; 1,000 tags read quickly", () => {
  const board = tagged();
  const plain = Board.create();
  const before = plain.document.exportSnapshot().length;
  assertEquals([plain.tags(), plain.tag("t1")], [[], undefined]);
  assertEquals(plain.document.exportSnapshot().length, before, "reading made no root");
  for (let index = 0; index < 1_000; index++) {
    board.setTag({ id: `m${index}`, name: `Theme ${index}`, color: "violet" });
  }
  board.commit();
  const started = performance.now();
  assertEquals(board.tags().length, 1_002);
  assertFasterThan(performance.now() - started, 200, "a thousand tags read in under 200 ms");
});

Deno.test("tags: a copy on the same board carries them; a note's copy carries none", () => {
  const board = tagged();
  board.setBlockTag("s1", "t1", true);
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s1", "n"], null);
  assert(made.ok);
  assertEquals(made.fragment.blocks.find((block) => block.id === "s1")?.tags, ["t1"]);
  assertEquals(made.fragment.blocks.find((block) => block.id === "n")?.tags, undefined);
});

Deno.test("tags: Markdown hashtags keep each name readable and never break a line", () => {
  const tag = (id: string, name: string) => ({ id, name, color: "gray" });
  assertEquals(
    tagLine([tag("a", "Big idea"), tag("b", "#hash"), tag("c", "a(b)"), tag("d", "!!!")]),
    "#Big-idea #hash #ab",
  );
  assertEquals(tagLine([]), "");
  assertEquals(tagLine([tag("e", "<script>")]), "#<script>", "plain text in a text file");
  // Only the tags the board names are written, in its order.
  const board = tagged();
  board.setBlockTag("s1", "t1", true);
  board.setBlockTag("s1", "t2", true);
  const block = board.block("s1");
  assert(block !== undefined);
  assertEquals(tagsOf(block, [tag("t1", "Risk")]), [tag("t1", "Risk")]);
  assertEquals(tagsOf(block, undefined), []);
});
