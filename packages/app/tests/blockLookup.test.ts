/**
 * @module
 * What a drop asks of the board's blocks (#1109): the same calls from a lookup that reads only the
 * frames and the blocks near a drop as from the whole list, for nested frames, groups, locked and
 * held blocks, a parent loop and positions that are no number; a lookup over a list; and a
 * lookup over a scene that never copies the board; and the smallest block under a point, which a
 * board part's scene reads (`smallestBlockAt`).
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { Rect, SceneBlock } from "@notorious/canvas";
import {
  type BlockLookup,
  boxMeets,
  holdsBlocks,
  lookupFrom,
  lookupOf,
  type LookupScene,
  sceneLookup,
} from "../src/blockLookup.ts";
import { type CommandCall, frameAt, frameAtIn, framedMove, framedReshape } from "../src/edits.ts";
import { smallestBlockAt } from "../src/plugins/boardPartScene.ts";

/**
 * A block with the fields a drop reads.
 */
function block(
  id: string,
  kind: string,
  box: readonly [number, number, number, number],
  parent: string | null = null,
  more: Partial<SceneBlock> = {},
): SceneBlock {
  const [x, y, w, h] = box;
  return {
    id,
    kind,
    x,
    y,
    w,
    h,
    title: "",
    text: "",
    parent,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    ...more,
  };
}

/**
 * A repeatable run of numbers in [0, 1).
 */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/**
 * What a lookup was asked, and how many blocks it handed out.
 */
interface Asked {
  frames: number;
  blocks: number;
  held: number;
  handed: number;
}

/**
 * A lookup that answers as a scene does, from a map of blocks, a map of what each frame holds and
 * a grid of cells, and counts what it hands out. It lists nothing in the board's order.
 */
function indexed(blocks: readonly SceneBlock[]): { lookup: BlockLookup; asked: Asked } {
  const asked: Asked = { frames: 0, blocks: 0, held: 0, handed: 0 };
  const byId = new Map(blocks.map((one) => [one.id, one]));
  const frames = blocks.filter(holdsBlocks);
  const children = new Map<string, Set<string>>();
  for (const one of blocks) {
    if (one.parent === null) continue;
    const held = children.get(one.parent);
    if (held === undefined) children.set(one.parent, new Set([one.id]));
    else held.add(one.id);
  }
  const cells = new Map<string, SceneBlock[]>();
  // The cells a box covers, or none when it covers too many or has an edge that is no number.
  const cellsOf = (area: Rect): string[] => {
    const left = Math.floor(Math.min(area.x, area.x + area.w) / 512);
    const right = Math.floor(Math.max(area.x, area.x + area.w) / 512);
    const top = Math.floor(Math.min(area.y, area.y + area.h) / 512);
    const bottom = Math.floor(Math.max(area.y, area.y + area.h) / 512);
    const count = (right - left + 1) * (bottom - top + 1);
    const steppable = [left, top, right, bottom].every((edge) => Math.abs(edge) < 2 ** 50);
    if (!steppable || !(count >= 1) || count > 64) return [];
    const found: string[] = [];
    for (let column = left; column <= right; column++) {
      for (let row = top; row <= bottom; row++) found.push(`${column},${row}`);
    }
    return found;
  };
  const far: SceneBlock[] = [];
  for (const one of blocks) {
    const reach = cellsOf(one);
    if (reach.length === 0) {
      far.push(one);
      continue;
    }
    for (const cell of reach) cells.set(cell, [...cells.get(cell) ?? [], one]);
  }
  const lookup: BlockLookup = {
    block: (id) => {
      asked.blocks++;
      return byId.get(id);
    },
    frames: () => {
      asked.frames++;
      return frames;
    },
    held: (id) => {
      asked.held++;
      const found = new Set<string>();
      const queue = [...children.get(id) ?? []];
      for (let at = 0; at < queue.length; at++) {
        const child = queue[at] ?? "";
        if (found.has(child) || child === id) continue;
        found.add(child);
        queue.push(...children.get(child) ?? []);
      }
      return found;
    },
    meeting: (area) => {
      const seen = new Set<SceneBlock>();
      // An area too large for the cells is checked against every block, as the scene's index does.
      const reach = cellsOf(area);
      if (reach.length === 0) { for (const one of blocks) seen.add(one); }
      for (const cell of reach) for (const one of cells.get(cell) ?? []) seen.add(one);
      for (const one of far) seen.add(one);
      const meeting = [...seen].filter((one) => boxMeets(one, area));
      asked.handed += meeting.length;
      return meeting;
    },
  };
  return { lookup, asked };
}

/**
 * Calls in a fixed order, since a lookup that cannot say the board's order may make them in
 * another.
 */
function sorted(calls: readonly CommandCall[]): string[] {
  return calls.map((call) => JSON.stringify([call.command, call.input])).sort();
}

/**
 * A board of `frames` frames some nested, hiding their contents or locked, groups, and cards in
 * them and loose, laid out in rows.
 */
function board(frames: number, cards: number, seed: number): SceneBlock[] {
  const random = seeded(seed);
  const blocks: SceneBlock[] = [];
  // The frames in rows, some with a frame or a group inside.
  for (let at = 0; at < frames; at++) {
    const x = (at % 10) * 1400;
    const y = Math.floor(at / 10) * 1400;
    const hides = random() < 0.1;
    blocks.push(block(`f${at}`, "frame", [x, y, 1200, 1200], null, { contentHidden: hides }));
    if (random() < 0.3) {
      blocks.push(block(`n${at}`, "frame", [x + 100, y + 100, 600, 600], `f${at}`));
    }
    if (random() < 0.1) blocks.push(block(`g${at}`, "group", [x + 50, y + 50, 300, 300], `f${at}`));
  }
  for (let at = 0; at < cards; at++) {
    const frame = Math.floor(random() * frames);
    const inner = blocks.find((one) => one.id === `n${frame}`) !== undefined && random() < 0.5;
    const group = blocks.find((one) => one.id === `g${frame}`) !== undefined && random() < 0.3;
    const parent = random() < 0.2 ? null : group ? `g${frame}` : inner ? `n${frame}` : `f${frame}`;
    const x = (frame % 10) * 1400 + random() * 1100;
    const y = Math.floor(frame / 10) * 1400 + random() * 1100;
    blocks.push(block(`c${at}`, "note", [x, y, 100, 80], parent, {
      locked: random() < 0.05,
      lockedBy: random() < 0.05 ? { kind: "person", name: "someone" } : null,
    }));
  }
  return blocks;
}

/**
 * What a move makes of `blocks`, from the list and from an indexed lookup: the same calls, the
 * same people left out.
 */
function sameMove(
  moves: readonly { id: string; x: number; y: number }[],
  blocks: readonly SceneBlock[],
  keepParents = false,
): Asked {
  const byId = new Map(blocks.map((one) => [one.id, one]));
  const heldBy = (id: string) => byId.get(id)?.lockedBy?.name;
  const options = keepParents ? { keepParents: true } : { capture: { heldBy } };
  const whole = framedMove(moves, blocks, options);
  const { lookup, asked } = indexed(blocks);
  const near = framedMove(moves, lookup, options);
  assertEquals(sorted(near.calls), sorted(whole.calls));
  assertEquals(near.heldBy, whole.heldBy);
  assertEquals(near.lockedStayed, whole.lockedStayed);
  return asked;
}

Deno.test("block lookup: a move gives the same calls from the nearby blocks as from every block", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const blocks = board(40, 400, seed);
    const random = seeded(seed * 97);
    for (let round = 0; round < 12; round++) {
      const chosen = blocks.filter(() => random() < 0.08).slice(0, 25);
      const moves = chosen.map((one) => ({
        id: one.id,
        x: Math.round(one.x + (random() - 0.5) * 1500),
        y: Math.round(one.y + (random() - 0.5) * 1500),
      }));
      sameMove(moves, blocks);
      sameMove(moves, blocks, true);
    }
  }
});

Deno.test("block lookup: a reshape gives the same calls from the nearby blocks as from every block", () => {
  const blocks = board(40, 400, 9);
  const random = seeded(31);
  const byId = new Map(blocks.map((one) => [one.id, one]));
  for (let round = 0; round < 20; round++) {
    const frames = blocks.filter((one) => holdsBlocks(one) && random() < 0.2).slice(0, 5);
    const changes = frames.map((frame) => ({
      id: frame.id,
      x: frame.x + 10,
      y: frame.y - 10,
      w: Math.round(frame.w * (0.5 + random())),
      h: Math.round(frame.h * (0.5 + random())),
    }));
    const options = { capture: { heldBy: (id: string) => byId.get(id)?.lockedBy?.name } };
    const whole = framedReshape(changes, blocks, options);
    const near = framedReshape(changes, indexed(blocks).lookup, options);
    assertEquals(sorted(near.calls), sorted(whole.calls));
    assertEquals([near.heldBy, near.lockedStayed], [whole.heldBy, whole.lockedStayed]);
  }
});

Deno.test("block lookup: dropping 200 frames on 10,000 blocks reads the frames and the blocks near them", () => {
  const blocks = board(200, 9_800, 17);
  const moves = blocks.filter(holdsBlocks).filter((one) => one.parent === null).map((one) => ({
    id: one.id,
    x: one.x + 40,
    y: one.y + 40,
  }));
  assert(moves.length >= 150, `${moves.length} frames moved`);
  const asked = sameMove(moves, blocks);
  // The frames are read once; the blocks handed out are those near each new box, a few
  // hundred in all and not 10,000 for each frame.
  assertEquals(asked.frames, 1);
  assert(asked.handed < blocks.length * 3, `${asked.handed} blocks handed out`);
  assert(asked.blocks < blocks.length, `${asked.blocks} blocks asked for by id`);
});

Deno.test("block lookup: nested frames, groups and held blocks keep the rules a drop always had", () => {
  const blocks = [
    block("outer", "frame", [0, 0, 1000, 1000]),
    block("inner", "frame", [100, 100, 400, 400], "outer"),
    block("group", "group", [600, 100, 200, 200], "outer"),
    block("member", "note", [620, 120, 100, 80], "group"),
    block("free", "note", [2000, 2000, 100, 80]),
    block("locked", "note", [2000, 2200, 100, 80], null, { locked: true }),
    block("held", "note", [2000, 2400, 100, 80], null, {
      lockedBy: { kind: "person", name: "ada" },
    }),
  ];
  const moves = [
    { id: "free", x: 150, y: 150 },
    { id: "locked", x: 160, y: 160 },
    { id: "held", x: 170, y: 170 },
    { id: "member", x: 1500, y: 1500 },
    { id: "inner", x: 1200, y: 1200 },
  ];
  const heldBy = (id: string) => blocks.find((one) => one.id === id)?.lockedBy?.name;
  const whole = framedMove(moves, blocks, { capture: { heldBy } });
  const near = framedMove(moves, indexed(blocks).lookup, { capture: { heldBy } });
  assertEquals(sorted(near.calls), sorted(whole.calls));
  const reparents = near.calls.filter((call) => call.command === "board.block.reparent");
  // The free note lands in the outer frame, since the inner one moves along; a member of a group stays in it; the inner frame
  // leaves the outer frame for the board;
  assert(reparents.some((call) => call.input["id"] === "free" && call.input["parent"] === "outer"));
  assertFalse(reparents.some((call) => call.input["id"] === "member"));
  assert(reparents.some((call) => call.input["id"] === "inner" && call.input["parent"] === null));
  // A frame moved over a locked note and a held one takes in the free note and names the others.
  const over = [{ id: "outer", x: 1900, y: 1900 }];
  const wholeOver = framedMove(over, blocks, { capture: { heldBy } });
  const nearOver = framedMove(over, indexed(blocks).lookup, { capture: { heldBy } });
  assertEquals(sorted(nearOver.calls), sorted(wholeOver.calls));
  assertEquals([nearOver.lockedStayed, nearOver.heldBy], [true, "ada"]);
  assert(nearOver.calls.some((call) => call.input["id"] === "free"));
});

Deno.test("hostile: positions that are no number and a parent loop give the same calls and no crash", () => {
  const blocks = [
    block("a", "frame", [0, 0, 500, 500], "b"),
    block("b", "frame", [0, 0, 700, 700], "a"),
    block("self", "frame", [900, 0, 300, 300], "self"),
    block("card", "note", [100, 100, 100, 80], "a"),
    block("loose", "note", [300, 300, 100, 80]),
  ];
  for (const value of NUMERIC_EDGES) {
    const moves = [
      { id: "card", x: value, y: 10 },
      { id: "loose", x: 10, y: value },
      { id: "a", x: value, y: value },
      { id: "self", x: 5, y: value },
      { id: "ghost", x: 5, y: 5 },
    ];
    const whole = framedMove(moves, blocks, { capture: { heldBy: () => undefined } });
    const near = framedMove(moves, indexed(blocks).lookup, {
      capture: { heldBy: () => undefined },
    });
    assertEquals(sorted(near.calls), sorted(whole.calls), String(value));
  }
  assertEquals(lookupOf(blocks).held("a"), new Set(["b", "card"]));
  assertEquals(lookupOf(blocks).held("self"), new Set());
});

Deno.test("block lookup: a list answers by id, frames, what a frame holds and the blocks in a box", () => {
  const blocks = [
    block("f", "frame", [0, 0, 100, 100]),
    block("c", "note", [10, 10, 20, 20], "f"),
    block("d", "note", [500, 500, 20, 20]),
    block("neg", "note", [300, 300, -50, -50]),
    block("nan", "note", [Number.NaN, 0, 10, 10]),
  ];
  const lookup = lookupOf(blocks);
  assertEquals(lookup.block("c")?.id, "c");
  assertEquals(lookup.block("none"), undefined);
  assertEquals(lookup.frames().map((one) => one.id), ["f"]);
  assertEquals([...lookup.held("f")], ["c"]);
  assertEquals(lookup.meeting({ x: 0, y: 0, w: 50, h: 50 }).map((one) => one.id), ["f", "c"]);
  // The edge counts, a box with a negative side is read from its other edge, and no number meets
  // nothing.
  assertEquals(lookup.meeting({ x: 100, y: 100, w: 0, h: 0 }).map((one) => one.id), ["f"]);
  assertEquals(lookup.meeting({ x: 260, y: 260, w: 0, h: 0 }).map((one) => one.id), ["neg"]);
  assertEquals(lookup.meeting({ x: 0, y: 0, w: Number.NaN, h: 5 }), []);
  assertFalse(lookup.meeting({ x: -10, y: -10, w: 1e9, h: 1e9 }).some((one) => one.id === "nan"));
  assertEquals(lookup.place?.("d"), 2);
  assertEquals(lookup.place?.("none"), Infinity);
  assertEquals(lookupFrom(lookup), lookup, "a lookup is used as it is");
  assertEquals(lookupFrom(blocks).frames().length, 1, "a list is made into one");
  assert(boxMeets(blocks[0] ?? block("x", "note", [0, 0, 0, 0]), { x: 0, y: 0, w: 0, h: 0 }));
});

Deno.test("hostile: ids named like inherited properties are ordinary ids to a lookup", () => {
  const blocks = PROTOTYPE_WORDS.map((word) => block(word, "frame", [0, 0, 10, 10]));
  const lookup = lookupOf(blocks);
  for (const word of PROTOTYPE_WORDS) assertEquals(lookup.block(word)?.id, word);
  assertEquals(lookup.held("__proto__").size, 0);
  assertEquals(lookup.frames().length, PROTOTYPE_WORDS.length);
});

Deno.test("block lookup: a scene is asked by its own indexes, and no scene has no blocks", () => {
  const log: string[] = [];
  const only = block("f", "frame", [0, 0, 100, 100]);
  const scene: LookupScene = {
    block: (id) => (log.push(`block ${id}`), id === "f" ? only : undefined),
    frames: () => (log.push("frames"), [only]),
    held: (id) => (log.push(`held ${id}`), new Set(["c"])),
    blocksMeeting: (area) => (log.push(`meeting ${area.w}`), [only]),
  };
  const lookup = sceneLookup(scene);
  assertEquals(lookup.block("f"), only);
  assertEquals(lookup.frames(), [only]);
  assertEquals([...lookup.held("f")], ["c"]);
  assertEquals(lookup.meeting({ x: 0, y: 0, w: 7, h: 7 }), [only]);
  assertEquals(log, ["block f", "frames", "held f", "meeting 7"]);
  assertEquals(lookup.place, undefined);
  const none = sceneLookup(null);
  assertEquals([none.block("f"), none.frames(), none.meeting({ x: 0, y: 0, w: 9, h: 9 })], [
    undefined,
    [],
    [],
  ]);
});

Deno.test("block lookup: the frame under a point and the smallest block under it are the same from the nearby blocks", () => {
  const blocks = board(40, 400, 5);
  const { lookup } = indexed(blocks);
  const random = seeded(123);
  for (let at = 0; at < 300; at++) {
    const point = { x: random() * 14000, y: random() * 6000 };
    assertEquals(frameAtIn(lookup, point), frameAt(blocks, point));
    assertEquals(frameAtIn(blocks, point), frameAt(blocks, point));
    const near = lookup.meeting({ ...point, w: 0, h: 0 });
    assertEquals(smallestBlockAt(near, point), smallestBlockAt(blocks, point));
  }
  assertEquals(
    smallestBlockAt(lookup.meeting({ x: Number.NaN, y: 0, w: 0, h: 0 }), {
      x: Number.NaN,
      y: 0,
    }),
    undefined,
  );
});

Deno.test("block lookup: the smallest block under a point wins, and nothing for a bad point", () => {
  const blocks = [
    { id: "frame", x: 0, y: 0, w: 1000, h: 1000 },
    { id: "card", x: 10, y: 10, w: 100, h: 100 },
    { id: "empty", x: 20, y: 20, w: 0, h: 0 },
  ];
  assertEquals(smallestBlockAt(blocks, { x: 20, y: 20 }), "card");
  assertEquals(smallestBlockAt(blocks, { x: 500, y: 500 }), "frame");
  assertEquals(smallestBlockAt(blocks, { x: 5000, y: 5000 }), undefined);
  assertEquals(smallestBlockAt(blocks, { x: NaN, y: 0 }), undefined);
});
