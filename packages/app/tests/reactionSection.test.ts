/**
 * @module
 * The toolbar's reaction button (#232, ADR-0184): the picker's catalog holds only emoji the
 * command accepts, each once, and searches by name as text; the button offers a row per emoji,
 * checked when the viewer's reaction is on every selected block, and one press adds to the blocks
 * that lack it or takes back from all when every block has it; a viewer who is nobody reacts to
 * nothing as checked; no selection offers no button. Hostile: a query shaped like a pattern or
 * markup, blocks named like inherited properties, and 10,000 selected blocks.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { isReactionEmoji, type Reactor } from "@notorious/protocol";
import { PICKABLE_EMOJI, QUICK_EMOJI, searchEmoji } from "../src/blocks/reactionEmoji.ts";
import {
  MAX_REACTED_BLOCKS,
  reactedOnAll,
  reactionInputs,
  reactionMenuRow,
  reactionRows,
  reactionSection,
} from "../src/blocks/reactionSection.ts";
import { rowEntries } from "../src/menuEntries.ts";

const ANA: Reactor = { kind: "person", name: "Ana" };
const BO: Reactor = { kind: "person", name: "Bo" };
const THUMBS_UP = "\u{1F44D}";

/**
 * A sticky `id` with its defaults filled in, reacted to by `by` with a thumbs up when given.
 */
function sticky(id: string, by: readonly Reactor[] = []): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(by.length === 0 ? {} : { reactions: [{ emoji: THUMBS_UP, by }] }),
  };
}

Deno.test("reaction catalog: every emoji is one the command accepts, named, and listed once", () => {
  assert(PICKABLE_EMOJI.length > QUICK_EMOJI);
  for (const entry of PICKABLE_EMOJI) {
    assert(isReactionEmoji(entry.emoji), `${entry.name} ${JSON.stringify(entry.emoji)}`);
    assert(entry.name.trim() !== "", "named");
  }
  assertEquals(new Set(PICKABLE_EMOJI.map((entry) => entry.emoji)).size, PICKABLE_EMOJI.length);
  assertEquals(new Set(PICKABLE_EMOJI.map((entry) => entry.name)).size, PICKABLE_EMOJI.length);
  assertEquals(PICKABLE_EMOJI[0]?.emoji, THUMBS_UP, "a thumbs up leads the short row");
});

Deno.test("reaction search: an empty query is the short row, a word matches names", () => {
  assertEquals(searchEmoji("").length, QUICK_EMOJI);
  assertEquals(searchEmoji("   ").length, QUICK_EMOJI);
  assertEquals(searchEmoji("THUMBS").map((entry) => entry.name).includes("Thumbs up"), true);
  assertEquals(searchEmoji("  thumbs up ")[0]?.emoji, THUMBS_UP);
  assertEquals(searchEmoji("no emoji is called this"), []);
});

Deno.test("reaction search: hostile: a query is text, never a pattern or markup", () => {
  for (
    const query of [
      ".*",
      "(",
      "[",
      "\\",
      "<img src=x onerror=alert(1)>",
      "\u0000",
      "a".repeat(100_000),
    ]
  ) {
    assertEquals(searchEmoji(query), [], JSON.stringify(query.slice(0, 20)));
  }
  for (const word of PROTOTYPE_WORDS) searchEmoji(word);
});

Deno.test("reactions on a selection: checked when the viewer's is on every block", () => {
  const blocks = [sticky("a", [ANA]), sticky("b", [ANA, BO])];
  assertEquals(reactedOnAll(blocks, THUMBS_UP, ANA), true);
  assertEquals(reactedOnAll(blocks, THUMBS_UP, BO), false);
  assertEquals(reactedOnAll(blocks, THUMBS_UP, null), false);
  assertEquals(reactedOnAll([], THUMBS_UP, ANA), false);
});

Deno.test("reactions on a selection: a press adds to those lacking it, or takes back from all", () => {
  const mixed = [sticky("a", [ANA]), sticky("b")];
  assertEquals(reactionInputs(mixed, THUMBS_UP, ANA), [{ id: "b", emoji: THUMBS_UP, on: true }]);
  const all = [sticky("a", [ANA]), sticky("b", [ANA])];
  assertEquals(reactionInputs(all, THUMBS_UP, ANA), [
    { id: "a", emoji: THUMBS_UP, on: false },
    { id: "b", emoji: THUMBS_UP, on: false },
  ]);
  assertEquals(reactionInputs(mixed, THUMBS_UP, null).map((one) => one.on), [true, true]);
});

Deno.test("reaction rows: one per emoji, each running the command once per block", () => {
  const rows = reactionRows([sticky("a", [ANA]), sticky("b", [ANA])], ANA);
  assertEquals(rows.length, PICKABLE_EMOJI.length);
  const thumbs = rows[0];
  assert(thumbs !== undefined);
  assertEquals(thumbs.emoji, THUMBS_UP);
  assertEquals(thumbs.checked, true);
  assert(thumbs.does !== undefined && "command" in thumbs.does);
  assertEquals(thumbs.does.command, "board.block.react");
  assertEquals(rows[1]?.checked, undefined);
  assertEquals(new Set(rows.map((row) => row.id)).size, rows.length);
});

Deno.test("reaction section: none for no selection, one control beside Lock otherwise", () => {
  assertEquals(reactionSection([], ANA), null);
  const section = reactionSection([sticky("a")], ANA);
  assert(section !== null);
  assertEquals(section.controls.length, 1);
  assertEquals(section.controls[0]?.control.id, "react");
  assertEquals(section.controls[0]?.enabled, true);
});

Deno.test("reactions on a selection: hostile: inherited names and a huge selection", async () => {
  await expectPrototypeUntouched(() => {
    const named = PROTOTYPE_WORDS.map((word) => sticky(word));
    assertEquals(reactionInputs(named, THUMBS_UP, ANA).length, named.length);
    const many = Array.from({ length: MAX_REACTED_BLOCKS + 5 }, (_, at) => sticky(`b${at}`));
    assertEquals(reactionInputs(many, THUMBS_UP, ANA).length, MAX_REACTED_BLOCKS);
  });
});

Deno.test("reaction menu row: React opens the quick emoji, each one command per block (#894)", () => {
  const row = reactionMenuRow([sticky("a", [ANA]), sticky("b")], ANA);
  assertEquals(row.label, "React");
  assert("items" in row.does);
  assertEquals(row.does.items.length, QUICK_EMOJI);
  assertEquals(row.does.items[0]?.emoji, THUMBS_UP);
  const first = row.does.items[0]?.does;
  assert(first !== undefined && "each" in first);
  // One block lacks the thumbs up, so the press adds it there and only there.
  assertEquals(first.each, [{ id: "b", emoji: THUMBS_UP, on: true }]);
});

Deno.test("reaction menu row: a viewer who is nobody sees no row checked", () => {
  const row = reactionMenuRow([sticky("a", [ANA])], null);
  assert("items" in row.does);
  assert(row.does.items.every((item) => item.checked !== true));
});

Deno.test("reaction menu row: the menu draws the emoji ahead of its name", () => {
  const row = reactionMenuRow([sticky("a")], ANA);
  const entries = rowEntries([[row]], () => {});
  const labels = (entries[0]?.items ?? []).map((entry) => entry.label);
  assertEquals(labels[0], `${THUMBS_UP}  Thumbs up`);
  assertEquals(labels.length, QUICK_EMOJI);
});

Deno.test("reaction menu row: hostile: inherited ids and 10,000 blocks stay cheap", async () => {
  await expectPrototypeUntouched(() => {
    const named = PROTOTYPE_WORDS.map((word) => sticky(word));
    assert("items" in reactionMenuRow(named, ANA).does);
    const many = Array.from({ length: MAX_REACTED_BLOCKS }, (_, at) => sticky(`b${at}`, [BO]));
    const started = performance.now();
    const row = reactionMenuRow(many, ANA);
    assert("items" in row.does);
    assertFasterThan(
      performance.now() - started,
      200,
      "the row is built without walking every input",
    );
  });
});
