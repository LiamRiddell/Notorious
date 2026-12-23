/**
 * Where a card made with no press point lands (#3979, `clearOfCards` in edits.ts): the middle of
 * the view when no card is there, else the nearest spot that meets no card. Three stickies added
 * one after the other from the keyboard have three places and none covers another; frames,
 * lines and other kinds keep the middle; hostile numbers and blocks that are no size are passed
 * over.
 */
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { ownField } from "@notorious/validation";
import { addBlock, clearOfCards } from "../src/edits.ts";
import { FREE_GAP } from "../src/freeSpot.ts";

const MIDDLE = { x: 400, y: 300 };

const block = (id: string, extra: Partial<SceneBlock> = {}): SceneBlock => ({
  id,
  kind: "note",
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
  ...extra,
});

/**
 * Adds a note (a card like a sticky, whose kind lives in a plugin the page composes) the way the keyboard does (no press point) to `blocks` and answers the board
 * with it, so the next add sees it.
 */
function addCard(blocks: SceneBlock[], id: string): SceneBlock {
  const place = clearOfCards("note", MIDDLE, blocks);
  const { calls } = addBlock("note", place, blocks, id);
  const made = ownField(calls[0]?.input, "block");
  const [x, y, w, h] = ["x", "y", "w", "h"].map((name) => ownField(made, name));
  assert(typeof x === "number" && typeof y === "number" && typeof w === "number");
  assert(typeof h === "number");
  const added = block(id, { x, y, w, h });
  blocks.push(added);
  return added;
}

/**
 * Whether two blocks cover any of the same board.
 */
function overlap(one: SceneBlock, other: SceneBlock): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h &&
    other.y < one.y + one.h;
}

Deno.test("clear of cards: an empty middle is where the block goes", () => {
  assertEquals(clearOfCards("note", MIDDLE, []), MIDDLE);
  assertEquals(clearOfCards("note", MIDDLE, [block("far", { x: 9_000, y: 9_000 })]), MIDDLE);
});

Deno.test("clear of cards: three cards added from the keyboard have three places and none covers another (#3979)", () => {
  // The first lands over the card that is in the middle, as in the report.
  const blocks: SceneBlock[] = [block("first", { x: 256, y: 216, w: 280, h: 140 })];
  const stickies = ["one", "two", "three"].map((id) => addCard(blocks, id));
  const places = new Set(stickies.map((sticky) => `${sticky.x},${sticky.y}`));
  assertEquals(places.size, 3);
  for (const [index, sticky] of stickies.entries()) {
    assertEquals([sticky.w, sticky.h], [320, 180]);
    for (const other of blocks.filter((candidate) => candidate.id !== sticky.id)) {
      assert(!overlap(sticky, other), `sticky ${index} covers ${other.id}`);
    }
  }
  // The gap `freeSpot` keeps is kept from the note too.
  const note = blocks[0];
  assert(note !== undefined);
  assert(stickies.every((sticky) =>
    !(
      sticky.x < note.x + note.w + FREE_GAP && note.x < sticky.x + sticky.w + FREE_GAP &&
      sticky.y < note.y + note.h + FREE_GAP && note.y < sticky.y + sticky.h + FREE_GAP
    )
  ));
});

Deno.test("clear of cards: the first card on an empty board stays centered on the middle", () => {
  const blocks: SceneBlock[] = [];
  const sticky = addCard(blocks, "one");
  assertEquals([sticky.x + sticky.w / 2, sticky.y + sticky.h / 2], [MIDDLE.x, MIDDLE.y]);
});

Deno.test("clear of cards: a frame, a line or a drawing under the middle is no reason to move", () => {
  const frame = block("frame", { kind: "frame", x: 0, y: 0, w: 2_000, h: 2_000 });
  assertEquals(clearOfCards("note", MIDDLE, [frame]), MIDDLE);
  const line = block("line", { kind: "line", x: 300, y: 200, w: 300, h: 200 });
  assertEquals(clearOfCards("note", MIDDLE, [line]), MIDDLE);
});

Deno.test("clear of cards: a kind that is not a card keeps the middle", () => {
  const cover = block("cover", { x: 300, y: 200, w: 300, h: 200 });
  assertEquals(clearOfCards("frame", MIDDLE, [cover]), MIDDLE);
});

Deno.test("clear of cards: hostile points and blocks never throw and never lose the block", () => {
  const cover = block("cover", { x: 300, y: 200, w: 300, h: 200 });
  const broken = [
    block("nan", { x: Number.NaN }),
    block("flat", { w: 0 }),
    block("big", { x: -1e308, w: 1e308 }),
  ];
  assertEquals(clearOfCards("note", { x: Number.NaN, y: 0 }, [cover]).x, Number.NaN);
  const spot = clearOfCards("note", MIDDLE, [...broken, cover]);
  assert(Number.isFinite(spot.x) && Number.isFinite(spot.y));
  assert(!overlap(block("new", { x: spot.x - 160, y: spot.y - 90, w: 320, h: 180 }), cover));
});

Deno.test("clear of cards: a crowded board still answers at once, within the rings searched", () => {
  const blocks: SceneBlock[] = [];
  for (let column = 0; column < 100; column++) {
    for (let row = 0; row < 100; row++) {
      blocks.push(block(`b${column}-${row}`, { x: column * 220, y: row * 220, w: 200, h: 200 }));
    }
  }
  const started = performance.now();
  const spot = clearOfCards("note", { x: 11_000, y: 11_000 }, blocks);
  assert(performance.now() - started < 30, "slower than 30 ms at 10,000 cards");
  assert(Number.isFinite(spot.x));
});
