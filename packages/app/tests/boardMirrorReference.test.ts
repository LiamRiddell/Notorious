/**
 * @module
 * The mirror's window and places against a plain reference (#3451): the way `mirrorOf` chose
 * its blocks and numbered them before it found the places of only the blocks it names. Ids are
 * unique on a real board; a repeated id is placed at its last place in the reading order, as the
 * map of the whole scope placed it, and a test holds that choice.
 */
import { assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas";
import { readingOrder } from "@notorious/commands";
import { NO_STYLE } from "@notorious/model/blocks";
import { MIRROR_LIMIT, mirrorOf } from "../src/boardMirror.ts";
import { translate } from "../src/language.ts";

/**
 * A sticky with its defaults.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: fields.id,
    text: "",
    parent: null,
    collapsed: false,
    z: fields.id,
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The blocks of one frame in reading order, the way the mirror always ordered them.
 */
function scopeOrder(blocks: readonly SceneBlock[], parent: string | null): SceneBlock[] {
  const inScope = blocks.filter((each) => each.parent === parent).map((each) => ({
    id: each.id,
    block: each,
    place: { x: each.x, y: each.y, w: each.w, h: each.h, parent, z: each.z },
  }));
  return readingOrder(inScope).map((each) => each.block);
}

/**
 * The reference: the ids of the mirror in order, and the words of each one's place, worked out
 * with a map of every block's place in its scope (the old code).
 */
function reference(
  blocks: readonly SceneBlock[],
  selection: readonly string[],
): { ids: string[]; places: string[]; active: string | null } {
  // A map of every block's place in its scope, built whole: the way the mirror was built before.
  const byId = new Map(blocks.map((each) => [each.id, each]));
  const orders = new Map<string | null, { order: SceneBlock[]; at: Map<string, number> }>();
  const orderOf = (parent: string | null) => {
    let found = orders.get(parent);
    if (found === undefined) {
      const order = scopeOrder(blocks, parent);
      found = { order, at: new Map(order.map((each, index) => [each.id, index])) };
      orders.set(parent, found);
    }
    return found;
  };
  // The window: 25 blocks round the last selected block that is on the board.
  const current = selection.findLast((id) => byId.has(id));
  const scope = orderOf(current === undefined ? null : byId.get(current)?.parent ?? null);
  const span = Math.floor(MIRROR_LIMIT / 2);
  const at = current === undefined ? 0 : scope.at.get(current) ?? 0;
  const start = Math.max(0, Math.min(at - Math.floor(span / 2), scope.order.length - span));
  const chosen = new Set(scope.order.slice(start, start + span).map((each) => each.id));
  for (const id of selection) {
    if (chosen.size >= MIRROR_LIMIT) break;
    if (byId.has(id)) chosen.add(id);
  }
  // Each chosen block's place in its own frame, in words.
  const ids: string[] = [];
  const places: string[] = [];
  for (const id of chosen) {
    const each = byId.get(id);
    if (each === undefined) continue;
    const siblings = orderOf(each.parent);
    const frame = each.parent === null ? undefined : byId.get(each.parent);
    const index = siblings.at.get(id) ?? 0;
    ids.push(id);
    places.push(
      frame === undefined
        ? translate("mir.placeBoard", { at: index + 1, count: siblings.order.length })
        : translate("mir.placeFrame", {
          at: index + 1,
          count: siblings.order.length,
          name: frame.title,
        }),
    );
  }
  return { ids, places, active: current === undefined ? null : `${current}` };
}

/**
 * Asserts the mirror of `blocks` for `selection` holds the reference's blocks, in its order, with
 * its places, and points at the same block.
 */
function assertSame(blocks: readonly SceneBlock[], selection: readonly string[]): void {
  const wanted = reference(blocks, selection);
  const mirror = mirrorOf(blocks, selection);
  assertEquals(mirror.entries.map((entry) => entry.id), wanted.ids);
  assertEquals(mirror.entries.map((entry) => entry.description), wanted.places);
  const active = mirror.entries.find((entry) => entry.domId === mirror.active)?.id ?? null;
  assertEquals(
    active,
    wanted.active !== null && wanted.ids.includes(wanted.active) ? wanted.active : null,
  );
}

/**
 * `count` stickies in rows of ten, in a frame or on the board.
 */
function grid(count: number, parent: string | null = null, prefix = "s"): SceneBlock[] {
  return Array.from({ length: count }, (_value, at) =>
    block({
      id: `${prefix}${at}`,
      parent,
      x: (at % 10) * 150,
      y: Math.floor(at / 10) * 150,
    }));
}

Deno.test("mirror against the reference: an empty board, and a selection of ids not on the board", () => {
  assertSame([], []);
  assertSame([], ["ghost"]);
  assertSame(grid(5), ["ghost", "also-missing"]);
});

Deno.test("mirror against the reference: the window follows the selected block at the ends and the middle", () => {
  const blocks = grid(200);
  for (const id of ["s0", "s3", "s99", "s150", "s199"]) assertSame(blocks, [id]);
  assertSame(blocks, []);
});

Deno.test("mirror against the reference: a selection of more than 50 ids is cut at the limit", () => {
  const blocks = grid(300);
  const everything = blocks.map((each) => each.id);
  assertSame(blocks, everything);
  assertSame(blocks, everything.slice().reverse());
  assertEquals(mirrorOf(blocks, everything).entries.length, MIRROR_LIMIT);
});

Deno.test("mirror against the reference: blocks in a frame are placed among the frame's own, and a selected one in another frame too", () => {
  const blocks = [
    block({ id: "f1", kind: "frame", title: "Planning", w: 2000, h: 900 }),
    block({ id: "f2", kind: "frame", title: "Review", x: 3000, w: 2000, h: 900 }),
    ...grid(30, "f1", "p"),
    ...grid(30, "f2", "r"),
    ...grid(10),
  ];
  assertSame(blocks, ["p12"]);
  assertSame(blocks, ["r4", "p20", "s3", "f2"]);
  assertSame(blocks, ["f1"]);
});

Deno.test("mirror against the reference: a parent that is not on the board is a block with no frame", () => {
  const blocks = [block({ id: "a", parent: "gone" }), block({ id: "b", x: 200 })];
  const mirror = mirrorOf(blocks, ["a"]);
  assertEquals(mirror.entries.map((entry) => entry.id).includes("a"), true);
});

Deno.test("mirror against the reference: the id __proto__ and ids named like inherited properties", () => {
  const names = ["__proto__", "constructor", "toString", "hasOwnProperty"];
  const blocks = names.map((id, at) => block({ id, x: at * 150 }));
  assertSame(blocks, ["__proto__"]);
  assertSame(blocks, names);
  const framed = [
    block({ id: "__proto__", kind: "frame", w: 1000, h: 400 }),
    block({ id: "constructor", parent: "__proto__", x: 10, y: 10 }),
  ];
  assertSame(framed, ["constructor"]);
});

Deno.test("mirror against the reference: the current block is the last selected one that is on the board", () => {
  const blocks = grid(80);
  // The last id is not on the board: the one before it is current, as before.
  assertSame(blocks, ["s70", "ghost"]);
  assertSame(blocks, ["ghost"]);
});

Deno.test("mirror: a repeated id is placed at its last place in the reading order, on purpose", () => {
  // Ids are unique on a real board; hostile data may repeat one. The map of the whole scope kept the
  // last place and so does the one pass, so the number never differs between the two builds.
  const blocks = [
    block({ id: "dup", x: 0 }),
    block({ id: "b", x: 200 }),
    block({ id: "dup", x: 400 }),
  ];
  assertSame(blocks, ["dup"]);
  const mirror = mirrorOf(blocks, ["dup"]);
  const place = mirror.entries.find((entry) => entry.id === "dup")?.description;
  assertEquals(place, translate("mir.placeBoard", { at: 3, count: 3 }));
});
