/**
 * @module
 * The flat tiles standing in for blocks still waiting to load (#160, ADR-0265): `tileRuns` giving
 * each drawable block a rectangle in its kind's minimap color, grouped so a chunk is a few fills,
 * frames apart from cards, and leaving out what cannot be drawn; and `WaitingTiles` keeping the
 * waiting blocks in chunks, drawing at most `CHUNKS_PER_FRAME` a frame, letting a chunk go when
 * its last block lands, and holding nothing after `clear`. Hostile: blocks at NaN, infinite and
 * enormous places, ids named like inherited properties, a patch about a block that does not wait,
 * 100,000 blocks, and a theme change mid-load.
 */
import "./frameStandInJoined.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { CHUNK, CHUNKS_PER_FRAME, tileRuns, WaitingTiles } from "../src/waitingTiles.ts";

/**
 * A block of a kind at a place.
 */
function block(id: string, kind: string, x = 0, y = 0, w = 100, h = 80): SceneBlock {
  return {
    id,
    kind,
    x,
    y,
    w,
    h,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * Sticky notes numbered from `from`, one every 120 units.
 */
function stickies(count: number, from = 0): SceneBlock[] {
  return Array.from(
    { length: count },
    (_, at) => block(`s${from + at}`, "sticky", (from + at) * 120),
  );
}

Deno.test("waiting tiles: each drawable block is a rectangle in its kind's color", () => {
  const runs = tileRuns([block("a", "sticky", 10, 20, 200, 100)], FALLBACK_THEME);
  const tiles = [...runs.values()].flat();
  assertEquals(tiles.length, 1);
  assertEquals(
    { x: tiles[0]?.x, y: tiles[0]?.y, w: tiles[0]?.w, h: tiles[0]?.h },
    { x: 10, y: 20, w: 200, h: 100 },
  );
});

Deno.test("waiting tiles: frames are kept apart from cards and equal colors share a run", () => {
  const runs = tileRuns(
    [block("f", "frame"), block("a", "sticky", 0), block("b", "sticky", 200)],
    FALLBACK_THEME,
  );
  const keys = [...runs.keys()];
  assert(keys.some((key) => key.startsWith("frame:")), "a frame run");
  const cards = [...runs.entries()].filter(([key]) => key.startsWith("card:"));
  assertEquals(cards.length, 1, "the two stickies share a color");
  assertEquals(cards[0]?.[1].length, 2);
});

Deno.test("waiting tiles: a text block is a plain pale tile, not a wash and not a dark bar (#4115)", () => {
  const runs = tileRuns([block("t", "textBlock", 0, 0, 200, 40)], FALLBACK_THEME);
  const [key] = [...runs.keys()];
  assertEquals(key, `card:${FALLBACK_THEME.border}`);
  assertEquals([...runs.values()].flat()[0]?.frame, false);
});

Deno.test("waiting tiles: a block that cannot be drawn has no tile", () => {
  const broken = [
    block("nan", "sticky", Number.NaN),
    block("inf", "sticky", 0, Number.POSITIVE_INFINITY),
    block("flat", "sticky", 0, 0, 0, 80),
    block("negative", "sticky", 0, 0, -5, 80),
    block("far", "sticky", 1e12),
    block("huge", "sticky", 0, 0, Number.MAX_VALUE, 80),
  ];
  assertEquals(tileRuns(broken, FALLBACK_THEME).size, 0);
  // A kind this build does not know is a tile in the border gray, not a crash.
  assertEquals(
    [...tileRuns([block("odd", "from-the-future")], FALLBACK_THEME).values()].flat().length,
    1,
  );
  for (const edge of NUMERIC_EDGES) {
    for (
      const tile of [
        ...tileRuns([block("e", "sticky", edge, edge, edge, edge)], FALLBACK_THEME).values(),
      ].flat()
    ) {
      assert(Number.isFinite(tile.x + tile.y + tile.w + tile.h), String(edge));
    }
  }
});

Deno.test("waiting tiles: chunks of CHUNK blocks, drawn CHUNKS_PER_FRAME a frame", () => {
  const tiles = new WaitingTiles(FALLBACK_THEME);
  tiles.start(stickies(CHUNK * 3 + 1));
  assertEquals(tiles.size, CHUNK * 3 + 1);
  assertEquals([tiles.owed, tiles.drawn], [4, 0]);
  assertEquals(tiles.step(), true, "more are owed after the first frame");
  assertEquals([tiles.owed, tiles.drawn], [4 - CHUNKS_PER_FRAME, CHUNKS_PER_FRAME]);
  assertEquals(tiles.step(), false, "the rest are drawn");
  assertEquals([tiles.owed, tiles.drawn], [0, 4]);
  assertEquals(tiles.step(), false, "nothing more is owed");
  tiles.clear();
});

Deno.test("waiting tiles: a chunk goes once its last block lands", () => {
  const tiles = new WaitingTiles(FALLBACK_THEME);
  const waiting = stickies(CHUNK + 5);
  tiles.start(waiting);
  tiles.step();
  assertEquals(tiles.drawn, 2);
  for (const each of waiting.slice(0, CHUNK)) tiles.settle(each.id);
  assertEquals(tiles.drawn, 1, "the first chunk is let go");
  assertEquals(tiles.size, 5);
  for (const each of waiting.slice(CHUNK)) tiles.settle(each.id);
  assertEquals([tiles.drawn, tiles.size, tiles.owed], [0, 0, 0]);
});

Deno.test("waiting tiles: a chunk whose blocks all landed before it was drawn is never drawn", () => {
  const tiles = new WaitingTiles(FALLBACK_THEME);
  const waiting = stickies(CHUNK * 2);
  tiles.start(waiting);
  for (const each of waiting.slice(0, CHUNK)) tiles.settle(each.id);
  assertEquals(tiles.owed, 1);
  tiles.step();
  assertEquals(tiles.drawn, 1);
});

Deno.test("waiting tiles: a patch about a block that does not wait changes nothing", () => {
  const tiles = new WaitingTiles(FALLBACK_THEME);
  tiles.start(stickies(3));
  tiles.settle("elsewhere");
  tiles.settle("s0");
  tiles.settle("s0");
  assertEquals(tiles.size, 2);
});

Deno.test("waiting tiles: a new board's tiles replace the old and clear leaves none", () => {
  const tiles = new WaitingTiles(FALLBACK_THEME);
  tiles.start(stickies(CHUNK + 1));
  tiles.step();
  tiles.start(stickies(2, 50_000));
  assertEquals([tiles.size, tiles.drawn, tiles.owed], [2, 0, 1]);
  tiles.settle("s0");
  assertEquals(tiles.size, 2, "a block of the old board is not on the new one's queue");
  tiles.clear();
  assertEquals([tiles.size, tiles.drawn, tiles.owed], [0, 0, 0]);
});

Deno.test("waiting tiles: a theme change draws the tiles again, not twice", () => {
  const tiles = new WaitingTiles(FALLBACK_THEME);
  tiles.start(stickies(10));
  tiles.step();
  assertEquals(tiles.drawn, 1);
  tiles.setTheme({ ...FALLBACK_THEME, card: 0x111111 });
  assertEquals([tiles.drawn, tiles.owed], [0, 1]);
  tiles.step();
  assertEquals([tiles.drawn, tiles.owed], [1, 0]);
});

Deno.test("waiting tiles: hostile: ids named like inherited properties are ordinary ids", async () => {
  const tiles = new WaitingTiles(FALLBACK_THEME);
  await expectPrototypeUntouched(() => {
    tiles.start(PROTOTYPE_WORDS.map((word, at) => block(word, "sticky", at * 120)));
    tiles.step();
    for (const word of PROTOTYPE_WORDS) tiles.settle(word);
  });
  assertEquals([tiles.size, tiles.drawn], [0, 0]);
});

Deno.test("waiting tiles: hostile: 100,000 waiting blocks cost a handful of draws a frame", () => {
  const tiles = new WaitingTiles(FALLBACK_THEME);
  tiles.start(stickies(100_000));
  assertEquals(tiles.owed, 100);
  let frames = 0;
  while (tiles.step()) frames++;
  assertEquals(frames, 100 / CHUNKS_PER_FRAME - 1);
  assertEquals(tiles.drawn, 100);
  tiles.clear();
});
