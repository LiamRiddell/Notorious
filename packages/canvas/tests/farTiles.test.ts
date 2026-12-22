/**
 * @module
 * Tests for the board drawn far out (../src/farTiles.ts, #159): which squares a view covers,
 * which square owns a block, and that a square draws again only when a block it holds or takes
 * changed, a few a frame, with moving blocks on top.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import type { Rect } from "../src/camera.ts";
import {
  FAR_TILE,
  type FarBlock,
  type FarSource,
  FarTiles,
  ownedBy,
  sameFarBlocks,
  tileKey,
  tilesCovering,
} from "../src/farTiles.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A sticky at a place.
 */
function sticky(id: string, x: number, y: number): SceneBlock {
  return {
    id,
    kind: "sticky",
    x,
    y,
    w: 200,
    h: 200,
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
 * A board the tiles read: its blocks by id, the ones moving, and how many blocks were read.
 */
class FakeSource implements FarSource {
  readonly blocks = new Map<string, SceneBlock>();
  moved: string[] = [];
  edited: string | null = null;
  reads = 0;

  put(block: SceneBlock): void {
    this.blocks.set(block.id, block);
  }

  blocksIn(area: Rect): Iterable<string> {
    return [...this.blocks.values()].filter((block) =>
      block.x <= area.x + area.w && area.x <= block.x + block.w && block.y <= area.y + area.h &&
      area.y <= block.y + block.h
    ).map((block) => block.id);
  }

  farBlock(id: string): FarBlock | null {
    this.reads++;
    if (this.moved.includes(id) || id === this.edited) return null;
    return this.#far(id);
  }

  moving(): readonly FarBlock[] {
    return this.moved.flatMap((id) => this.#far(id) ?? []);
  }

  #far(id: string): FarBlock | null {
    const block = this.blocks.get(id);
    if (block === undefined) return null;
    const rect = { x: block.x, y: block.y, w: block.w, h: block.h };
    return { block, rect, drawing: drawingOf(block.kind), layer: 1, stack: 0 };
  }
}

/**
 * A clock that never moves, so every square in view is drawn in one call.
 */
const STILL = () => 0;

Deno.test("far tiles: a view covers the squares it meets, and nothing for nonsense", () => {
  assertEquals(tilesCovering({ x: 0, y: 0, w: 10, h: 10 }), [{ column: 0, row: 0 }]);
  assertEquals(tilesCovering({ x: -1, y: 0, w: FAR_TILE, h: 1 }).length, 2);
  assertEquals(tilesCovering({ x: 0, y: 0, w: FAR_TILE * 2, h: FAR_TILE }).length, 6);
  for (const value of NUMERIC_EDGES) {
    const covered = tilesCovering({ x: value, y: value, w: value, h: value });
    assert(covered.length <= 65_536, `${value}: ${covered.length}`);
  }
  assertEquals(tilesCovering({ x: 0, y: 0, w: -5, h: 10 }), []);
  assertEquals(tilesCovering({ x: Number.NaN, y: 0, w: 5, h: 5 }), []);
  // A view wider than any board is refused rather than walked.
  assertEquals(tilesCovering({ x: 0, y: 0, w: FAR_TILE * 1_000, h: FAR_TILE * 1_000 }), []);
});

Deno.test("far tiles: each block belongs to the square its top left corner is in", () => {
  const rect = { x: FAR_TILE - 1, y: FAR_TILE * 2, w: 500, h: 500 };
  assert(ownedBy(rect, 0, 2));
  assert(!ownedBy(rect, 1, 2));
  assertEquals(tileKey(rect), "0,2");
  assertEquals(tileKey({ x: -1, y: -1, w: 1, h: 1 }), "-1,-1");
  assertEquals(tileKey({ x: Number.NaN, y: Number.POSITIVE_INFINITY, w: 1, h: 1 }), "0,0");
});

Deno.test("far tiles: lists of far blocks compare by block and rectangle", () => {
  const source = new FakeSource();
  source.put(sticky("a", 0, 0));
  const one = source.farBlock("a");
  if (one === null) throw new Error("no block");
  assert(sameFarBlocks([one], [{ ...one }]));
  assert(!sameFarBlocks([one], [{ ...one, rect: { ...one.rect, x: 1 } }]));
  assert(!sameFarBlocks([one], [{ ...one, block: { ...one.block } }]));
  assert(!sameFarBlocks([one], []));
});

Deno.test("far tiles: a changed block draws again only its own square", () => {
  const source = new FakeSource();
  for (let column = 0; column < 4; column++) {
    for (let index = 0; index < 5; index++) {
      source.put(sticky(`b${column}-${index}`, column * FAR_TILE + index * 300, 100));
    }
  }
  const tiles = new FarTiles();
  const view = { x: 0, y: 0, w: FAR_TILE * 4 - 1, h: FAR_TILE - 1 };
  assertEquals(tiles.show(view, source, FALLBACK_THEME, [], STILL), false);
  assertEquals(tiles.drawnTiles, 4);
  // Nothing changed: nothing is read or drawn.
  source.reads = 0;
  tiles.show(view, source, FALLBACK_THEME, [], STILL);
  assertEquals(tiles.drawnTiles, 4);
  assertEquals(source.reads, 0);
  // Someone else moves one block within its square.
  source.put({ ...sticky("b2-0", 2 * FAR_TILE + 50, 400) });
  tiles.show(view, source, FALLBACK_THEME, ["b2-0"], STILL);
  assertEquals(tiles.drawnTiles, 5);
  // A block moving across squares draws both again.
  source.put({ ...sticky("b2-0", 3 * FAR_TILE + 50, 400) });
  tiles.show(view, source, FALLBACK_THEME, ["b2-0"], STILL);
  assertEquals(tiles.drawnTiles, 7);
  // A new theme draws every square in view again.
  tiles.show(view, source, { ...FALLBACK_THEME }, [], STILL);
  assertEquals(tiles.drawnTiles, 11);
  tiles.clear();
  assertEquals(tiles.tiles, 0);
});

Deno.test("far tiles: the first look at a whole board draws a few squares a frame", () => {
  const source = new FakeSource();
  for (let column = 0; column < 6; column++) source.put(sticky(`b${column}`, column * FAR_TILE, 0));
  const tiles = new FarTiles();
  const view = { x: 0, y: 0, w: FAR_TILE * 6 - 1, h: FAR_TILE - 1 };
  // A clock past its deadline after every read: one square a frame.
  let now = 0;
  const clock = () => (now += 1_000);
  let frames = 0;
  while (tiles.show(view, source, FALLBACK_THEME, [], clock)) frames++;
  assertEquals(tiles.drawnTiles, 6);
  assert(frames >= 4, `drawn over ${frames + 1} frames`);
});

Deno.test("far tiles: a moving or edited block leaves its square for the top or for its editor", () => {
  const source = new FakeSource();
  source.put(sticky("a", 100, 100));
  source.put(sticky("b", 400, 100));
  const tiles = new FarTiles();
  const view = { x: 0, y: 0, w: 1_000, h: 1_000 };
  tiles.show(view, source, FALLBACK_THEME, [], STILL);
  // A drag starts: the square is drawn again without the block, which moves on top.
  source.moved = ["a"];
  tiles.show(view, source, FALLBACK_THEME, [], STILL);
  assertEquals(tiles.drawnTiles, 2);
  // It goes on moving: the square is left alone.
  source.put(sticky("a", 150, 100));
  tiles.show(view, source, FALLBACK_THEME, [], STILL);
  assertEquals(tiles.drawnTiles, 2);
  // It is dropped: back in its square.
  source.moved = [];
  tiles.show(view, source, FALLBACK_THEME, ["a"], STILL);
  assertEquals(tiles.drawnTiles, 3);
  source.edited = "b";
  tiles.show(view, source, FALLBACK_THEME, ["b"], STILL);
  assertEquals(tiles.drawnTiles, 4);
});

Deno.test("far tiles: blocks named like prototype fields, removed or never there change nothing else", () => {
  const source = new FakeSource();
  for (const [index, word] of PROTOTYPE_WORDS.entries()) source.put(sticky(word, index * 250, 0));
  const tiles = new FarTiles();
  const view = { x: 0, y: 0, w: FAR_TILE, h: FAR_TILE };
  tiles.show(view, source, FALLBACK_THEME, [], STILL);
  const drawn = tiles.drawnTiles;
  // The first word's block is removed: its square alone draws again.
  source.blocks.delete(PROTOTYPE_WORDS[0] ?? "");
  tiles.show(view, source, FALLBACK_THEME, [PROTOTYPE_WORDS[0] ?? "", "never-there"], STILL);
  assertEquals(tiles.drawnTiles, drawn + 1);
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "0,0"), false);
});
