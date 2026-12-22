/**
 * @module
 * The blocks that carry a mark on the overlay (#1314): `BlockMarks` keeps the locked, linked and
 * reacted blocks as blocks arrive and change, so the link badges of a board where no block links
 * anywhere read no block, a board whose links are all off screen reads only those links, and a
 * link taken off by a patch takes its badge away. The sets are walked against the blocks on
 * screen with `takeOnScreen`, as the scene does each overlay frame and each press.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { BlockMarks, linksInside, type MarkedBlock, showReactionPills } from "../src/blockMarks.ts";
import { takeOnScreen } from "../src/onScreenMarks.ts";

/**
 * A set that records every id it is asked whether it holds.
 */
class WatchedSet extends Set<string> {
  readonly asked: string[] = [];

  /**
   * Whether the set holds `id`, recorded.
   */
  override has(id: string): boolean {
    this.asked.push(id);
    return super.has(id);
  }
}

const BOARD_SIZE = 10_000;
const CAP = 1_000;

/**
 * A plain block with no mark, `fields` set over it.
 */
function plain(id: string, fields: Partial<MarkedBlock> = {}): MarkedBlock {
  return { id, locked: false, ...fields };
}

/**
 * The ids `block-0` to `block-<count - 1>`, watched, as the blocks on screen.
 */
function onScreen(count: number): WatchedSet {
  const ids = new WatchedSet();
  for (let at = 0; at < count; at++) ids.add(`block-${at}`);
  return ids;
}

/**
 * The link badges a frame draws, as the scene finds them: none at once when nothing links, else
 * the fewer of the linked blocks and those on screen walked.
 */
function linkBadges(marks: BlockMarks, visible: ReadonlySet<string>): string[] {
  if (marks.linked.size === 0) return [];
  return takeOnScreen(marks.linked, visible, CAP, (id) => id);
}

Deno.test("block marks: a board with no links reads no block for its link badges", () => {
  const marks = new BlockMarks();
  for (let at = 0; at < BOARD_SIZE; at++) {
    marks.note(plain(`block-${at}`, { locked: at % 2 === 0 }));
  }
  const visible = onScreen(BOARD_SIZE);
  let taken = 0;
  assertEquals(marks.linked.size, 0);
  assertEquals(linkBadges(marks, visible), []);
  // takeOnScreen alone gives the same answer without asking either set.
  assertEquals(takeOnScreen(marks.linked, visible, CAP, () => taken++), []);
  assertEquals([visible.asked.length, taken], [0, 0]);
  // The locked blocks are still kept.
  assertEquals(marks.locked.size, BOARD_SIZE / 2);
});

Deno.test("block marks: links all off screen ask the blocks on screen about each link only", () => {
  const marks = new BlockMarks();
  for (let at = 0; at < BOARD_SIZE; at++) marks.note(plain(`block-${at}`));
  for (const id of ["far-1", "far-2", "far-3"]) marks.note(plain(id, { href: "https://a.test" }));
  const visible = onScreen(BOARD_SIZE);
  assertEquals(linkBadges(marks, visible), []);
  assertEquals(visible.asked, ["far-1", "far-2", "far-3"]);
  // Zoomed in on one of the linked blocks, only that one is drawn.
  const zoomed = new WatchedSet(["far-2"]);
  assertEquals(linkBadges(marks, zoomed), ["far-2"]);
  assertEquals(zoomed.asked, []);
});

Deno.test("block marks: a link taken off by a patch takes its badge away", () => {
  const marks = new BlockMarks();
  marks.note(plain("card", { href: "notorious://block/other" }));
  const visible = new Set(["card"]);
  assertEquals(linkBadges(marks, visible), ["card"]);
  // The patch sends the block again without its link.
  marks.note(plain("card"));
  assertEquals(marks.linked.has("card"), false);
  assertEquals(linkBadges(marks, visible), []);
  // A link put back, then the block removed, then the board loaded whole.
  marks.note(plain("card", { href: "mailto:someone@example.com" }));
  assertEquals(linkBadges(marks, visible), ["card"]);
  marks.drop("card");
  assertEquals(linkBadges(marks, visible), []);
  marks.note(plain("card", { href: "https://a.test", locked: true, reactions: [] }));
  marks.clear();
  assertEquals([marks.locked.size, marks.linked.size, marks.reacted.size], [0, 0, 0]);
});

Deno.test("block marks: each mark follows its own field", () => {
  const marks = new BlockMarks();
  marks.note(plain("locked", { locked: true }));
  marks.note(plain("linked", { href: "" }));
  marks.note(plain("reacted", { reactions: [] }));
  // An empty link is still a link the block carries, as the badge has always read it.
  assertEquals([...marks.locked], ["locked"]);
  assertEquals([...marks.linked], ["linked"]);
  assertEquals([...marks.reacted], ["reacted"]);
  // Unlocking and taking reactions off leaves the other marks where they were.
  marks.note(plain("locked"));
  marks.note(plain("reacted"));
  assertEquals([marks.locked.size, marks.linked.size, marks.reacted.size], [0, 1, 0]);
  // Dropping a block that was never noted, twice, changes nothing.
  marks.drop("never");
  marks.drop("never");
  assertEquals(marks.linked.size, 1);
});

Deno.test("block marks: hostile ids are only ids", async () => {
  const hostile = [...PROTOTYPE_WORDS, ...TEXT_EDGES, "blockа", "<script>alert(1)</script>"];
  await expectPrototypeUntouched(() => {
    const marks = new BlockMarks();
    for (const id of hostile) marks.note(plain(id, { href: id, locked: true, reactions: [] }));
    const distinct = new Set(hostile).size;
    assertEquals([marks.locked.size, marks.linked.size, marks.reacted.size], [
      distinct,
      distinct,
      distinct,
    ]);
    // The look-alike's plain twin is no link.
    assertEquals(marks.linked.has("blocka"), false);
    assertEquals(linkBadges(marks, new Set(["blocka", ...PROTOTYPE_WORDS])), [
      ...new Set(PROTOTYPE_WORDS),
    ]);
    for (const id of hostile) marks.drop(id);
    assertEquals([marks.locked.size, marks.linked.size, marks.reacted.size], [0, 0, 0]);
  });
});

Deno.test("block marks: a link card and a board link carry no link badge, their open control is inside", () => {
  const marks = new BlockMarks();
  marks.note(plain("card", { kind: "linkCard", href: "https://example.com" }));
  marks.note(plain("board", { kind: "boardLink", href: "https://example.com" }));
  marks.note(plain("shape", { kind: "shape", href: "https://example.com" }));
  marks.note(plain("sticky", { kind: "sticky", href: "mailto:a@example.com" }));
  assertEquals([...marks.linked].sort(), ["shape", "sticky"]);
  assertEquals(linksInside("linkCard"), true);
  assertEquals(linksInside("boardLink"), true);
  assertEquals(linksInside("shape"), false);
  // A kind this build does not know, a prototype word or none is read as a plain block: its link
  // keeps its badge, so a link is never hidden.
  for (const kind of [undefined, "future_kind", ...PROTOTYPE_WORDS, "lіnkCard", "LinkCard"]) {
    assertEquals(linksInside(kind), false, String(kind));
  }
  // A link card noted again, its href kept, still carries none; locked, it keeps its padlock.
  marks.note(plain("card", { kind: "linkCard", href: "https://example.com", locked: true }));
  assertEquals(marks.linked.has("card"), false);
  assertEquals(marks.locked.has("card"), true);
});

Deno.test("reaction pills held back (ADR-0421): no block is reacted while hidden, and each keeps its own", () => {
  const marks = new BlockMarks();
  const reacted: MarkedBlock = {
    id: "r1",
    locked: false,
    reactions: [{ emoji: "heart", by: [{ kind: "person", name: "Ana" }] }],
  };
  marks.note(reacted);
  assertEquals([...marks.reacted], ["r1"]);
  try {
    showReactionPills(false);
    assertEquals(marks.reacted.size, 0, "no pill is drawn or pressed");
    marks.note({ ...reacted, id: "r2" });
    assertEquals(marks.reacted.size, 0);
  } finally {
    showReactionPills(true);
  }
  assertEquals([...marks.reacted], ["r1", "r2"], "both kept, shown again");
});
