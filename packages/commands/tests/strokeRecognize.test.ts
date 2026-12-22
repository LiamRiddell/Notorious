/**
 * Smart drawing (#168): `board.stroke.recognize` on a real board. Ordinary: a rough rectangle is
 * added as a rectangle shape in the stroke's box, in the frame under it with the style given; a
 * line between two notes is a connector, with an arrow cap when it ends in a head; a scribble
 * removes what it covers. Boundary: a line end 16 units off a block, a scribble over exactly half
 * a block, fifty blocks and fifty-one. Locks and refusals: a locked block is refused whole, a
 * stroke that is nothing changes nothing. Hostile: points out of range, not numbers, too many,
 * names that look like inherited properties as styles, and a board unchanged after every refusal.
 */
import "./strokeStandIn.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { Board } from "@notorious/model";
import { CommandError, createRegistry } from "../module.ts";
import { MAX_SCRIBBLE_REMOVALS } from "../src/strokePlans.ts";
import { assertFasterThan } from "#test-kit";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A deterministic shake, so the same hand draws on every run.
 */
function shaky(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296 - 0.5;
  };
}

/**
 * A stroke through corners as the flat x, y, pressure list the command takes.
 */
function stroke(
  corners: readonly (readonly [number, number])[],
  perSide = 25,
  wobble = 3,
): number[] {
  const noise = shaky(5);
  const flat: number[] = [];
  for (let side = 0; side < corners.length - 1; side++) {
    const from = corners[side];
    const to = corners[side + 1];
    if (from === undefined || to === undefined) continue;
    for (let step = 0; step < perSide; step++) {
      const share = step / perSide;
      flat.push(
        from[0] + (to[0] - from[0]) * share + noise() * wobble,
        from[1] + (to[1] - from[1]) * share + noise() * wobble,
        0.5,
      );
    }
  }
  const last = corners.at(-1);
  if (last !== undefined) flat.push(last[0], last[1], 0.5);
  return flat;
}

/**
 * Two notes: a at 0, 0 and b at 400, 0, each 100 by 100.
 */
function twoNotes(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 100, h: 100 });
  board.commit();
  return board;
}

/**
 * The operations the command plans for `input`.
 */
function plan(input: unknown, board: Board) {
  const command = createRegistry().edit("board.stroke.recognize");
  assert(command !== undefined);
  return command.plan(command.input.read(input, "input"), board, { board: BOARD });
}

/**
 * The refusal `run` throws.
 */
function refusal(run: () => unknown): CommandError {
  return assertThrows(run, CommandError);
}

const BOX = [[500, 500], [700, 500], [700, 620], [500, 620], [504, 508]] as const;

Deno.test("recognize: a rough rectangle is added as a rectangle shape in the stroke's box", () => {
  const operations = plan({ points: stroke(BOX) }, Board.create());
  assertEquals(operations.length, 1);
  const [added] = operations;
  assert(added?.action === "add");
  assertEquals(added.block.kind, "shape");
  assertEquals(added.block.style?.shape, "rectangle");
  assert(Math.abs(added.block.x - 500) < 6 && Math.abs(added.block.w - 200) < 10);
  assert(Math.abs(added.block.y - 500) < 6 && Math.abs(added.block.h - 120) < 10);
});

Deno.test("recognize: the style given is kept beside the outline, which cannot be overridden", () => {
  const operations = plan(
    { points: stroke(BOX), style: { border: "red", shape: "circle" } },
    Board.create(),
  );
  const [added] = operations;
  assert(added?.action === "add");
  assertEquals(added.block.style?.border, "red");
  assertEquals(added.block.style?.shape, "rectangle");
});

Deno.test("recognize: a triangle drawn point down is a flipped triangle", () => {
  const down = stroke([[500, 500], [700, 500], [600, 660], [504, 508]], 30, 3);
  const [added] = plan({ points: down }, Board.create());
  assert(added?.action === "add");
  assertEquals(added.block.style?.shape, "triangle");
  assertEquals(added.block.flipY, true);
});

Deno.test("recognize: the shape joins the innermost frame that holds its middle", () => {
  const board = Board.create();
  board.addBlock({ id: "outer", kind: "frame", x: 400, y: 400, w: 600, h: 500 });
  board.addBlock({ id: "inner", kind: "frame", x: 450, y: 450, w: 350, h: 250 });
  board.commit();
  const [added] = plan({ points: stroke(BOX) }, board);
  assert(added?.action === "add");
  assertEquals(added.block.parent, "inner");
});

Deno.test("recognize: a line from one note to another is a connector between them", () => {
  const [connect] = plan({ points: stroke([[50, 50], [450, 50]], 40, 3) }, twoNotes());
  assert(connect?.action === "connect");
  assertEquals([connect.from, connect.to], ["a", "b"]);
  assertEquals(connect.style?.endCap, "none");
  assertEquals(connect.fromAnchor, undefined, "anchors are automatic");
});

Deno.test("recognize: a line ending in a head keeps the arrow cap, to the tip", () => {
  const arrow = stroke([[50, 50], [450, 50], [420, 30], [450, 50], [420, 70]], 25, 2);
  const [connect] = plan({ points: arrow }, twoNotes());
  assert(connect?.action === "connect");
  assertEquals([connect.from, connect.to], ["a", "b"]);
  assertEquals(connect.style?.endCap, "stealth");
});

Deno.test("recognize: a line style given is kept, the cap is the stroke's", () => {
  const [connect] = plan(
    { points: stroke([[50, 50], [450, 50]], 40, 3), line: { width: 4, endCap: "oval" } },
    twoNotes(),
  );
  assert(connect?.action === "connect");
  assertEquals(connect.style?.width, 4);
  assertEquals(connect.style?.endCap, "none");
});

Deno.test("recognize: a line from a note to open space is a connector with a free end", () => {
  const [connect] = plan({ points: stroke([[50, 50], [300, 300]], 40, 2) }, twoNotes());
  assert(connect?.action === "connect");
  assertEquals(connect.from, "a");
  assert(typeof connect.to === "object" && Math.abs(connect.to.x - 300) <= 1);
});

Deno.test("recognize: a line with neither end on a block, or both on one, stays a stroke", () => {
  assertEquals(plan({ points: stroke([[150, 300], [350, 300]], 40, 2) }, twoNotes()), []);
  assertEquals(plan({ points: stroke([[10, 10], [90, 90]], 40, 1) }, twoNotes()), []);
});

Deno.test("recognize: boundary: an end 16 units off a block is on it, 17 is not", () => {
  const board = twoNotes();
  const on = plan({ points: stroke([[116, 50], [384, 50]], 40, 0) }, board);
  assertEquals(on.length, 1, "both ends 16 off");
  const near = plan({ points: stroke([[117, 50], [383, 50]], 40, 0) }, board);
  assertEquals(near, []);
});

Deno.test("recognize: a frame or a drawing under a line end is not joined", () => {
  const board = twoNotes();
  board.addBlock({ id: "f", kind: "frame", x: 600, y: -50, w: 300, h: 300 });
  board.addBlock({
    id: "d",
    kind: "stroke",
    x: 700,
    y: 0,
    w: 40,
    h: 40,
    points: [0, 0, 0.5, 40, 40, 0.5],
  });
  board.commit();
  const [connect] = plan({ points: stroke([[50, 50], [720, 20]], 40, 0) }, board);
  assert(connect?.action === "connect");
  assertEquals(connect.from, "a");
  assert(typeof connect.to === "object", "the frame and the drawing are open space");
});

const SCRIBBLE = [[0, 0], [300, 20], [0, 40], [300, 60], [0, 80], [300, 100], [0, 120]] as const;

Deno.test("recognize: a scribble removes the blocks it covers by half or more, and no others", () => {
  const board = Board.create();
  board.addBlock({ id: "under", kind: "note", x: 20, y: 10, w: 100, h: 100 });
  board.addBlock({ id: "half", kind: "note", x: 240, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "mostly-out", kind: "note", x: 270, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "far", kind: "note", x: 900, y: 900, w: 100, h: 100 });
  board.addBlock({ id: "f", kind: "frame", x: -50, y: -50, w: 500, h: 300 });
  board.commit();
  const removed = plan({ points: stroke(SCRIBBLE, 25, 2) }, board);
  const gone = removed.map((each) => each.action === "remove" ? each.id : "").sort();
  assertEquals(gone, ["half", "under"]);
});

Deno.test("recognize: a scribble over nothing, or over a frame alone, changes nothing", () => {
  assertEquals(plan({ points: stroke(SCRIBBLE, 25, 2) }, Board.create()), []);
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: -50, y: -50, w: 500, h: 300 });
  board.commit();
  assertEquals(plan({ points: stroke(SCRIBBLE, 25, 2) }, board), []);
});

Deno.test("recognize: a scribble over a locked block is refused whole and removes nothing", () => {
  const board = Board.create();
  board.addBlock({ id: "free", kind: "note", x: 20, y: 10, w: 100, h: 100 });
  board.addBlock({ id: "held", kind: "note", x: 150, y: 10, w: 100, h: 100 });
  board.setLocked("held", true, { kind: "person", name: "Ana" });
  board.commit();
  assertEquals(
    refusal(() => plan({ points: stroke(SCRIBBLE, 25, 2) }, board)).reason,
    "locked_block",
  );
  assertEquals(board.hasBlock("free"), true);
});

Deno.test("recognize: boundary: a scribble over fifty blocks removes them, over fifty-one is refused", () => {
  const crowd = (count: number) => {
    const board = Board.create();
    for (let at = 0; at < count; at++) {
      board.addBlock({
        id: `k${at}`,
        kind: "note",
        x: (at % 10) * 20,
        y: Math.floor(at / 10) * 20,
        w: 10,
        h: 10,
      });
    }
    board.commit();
    return board;
  };
  const big = stroke([[0, 0], [300, 20], [0, 40], [300, 60], [0, 80], [300, 100], [0, 120]], 25, 1);
  assertEquals(plan({ points: big }, crowd(MAX_SCRIBBLE_REMOVALS)).length, MAX_SCRIBBLE_REMOVALS);
  assertEquals(
    refusal(() => plan({ points: big }, crowd(MAX_SCRIBBLE_REMOVALS + 1))).reason,
    "too_large",
  );
});

Deno.test("recognize: a stroke that is nothing changes nothing and stays a stroke", () => {
  const curve: number[] = [];
  for (let at = 0; at < 60; at++) curve.push(at * 6, Math.sin(at / 9) * 60, 0.5);
  assertEquals(plan({ points: curve }, twoNotes()), []);
  assertEquals(plan({ points: [5, 5, 0.5] }, twoNotes()), []);
  assertEquals(plan({ points: [0, 0, 0.5, 4, 4, 0.5, 8, 0, 0.5, 0, 8, 0.5] }, twoNotes()), []);
});

Deno.test("recognize: hostile: points out of range, not numbers or too many are refused by schema", () => {
  const board = twoNotes();
  assertThrows(() => plan({ points: [] }, board));
  assertThrows(() => plan({ points: [1, 2] }, board));
  assertThrows(() => plan({ points: [Number.NaN, 0, 0.5] }, board));
  assertThrows(() => plan({ points: [Infinity, 0, 0.5] }, board));
  assertThrows(() => plan({ points: [1e9, 0, 0.5] }, board));
  assertThrows(() => plan({ points: ["a", "b", "c"] }, board));
  assertThrows(() => plan({ points: Array.from({ length: 30_003 }, () => 1) }, board));
  assertThrows(() => plan({}, board));
});

Deno.test("recognize: hostile: a style that is script text or an inherited name is refused", () => {
  const board = twoNotes();
  for (const style of [{ shape: "<script>" }, { border: "<img onerror=x>" }, { constructor: 1 }]) {
    assertThrows(() => plan({ points: stroke(BOX), style }, board));
  }
  assertThrows(() => plan({ points: stroke(BOX), line: { endCap: "__proto__" } }, board));
});

Deno.test("recognize: hostile: ten thousand points of rectangle plan in a few milliseconds", () => {
  const dense = stroke(BOX, 2_499, 2);
  const started = performance.now();
  const operations = plan({ points: dense }, Board.create());
  assertEquals(operations.length, 1);
  assertFasterThan(performance.now() - started, 100, "the time limit");
});

Deno.test("recognize: the board is unchanged by planning, and ids are new each time", () => {
  const board = twoNotes();
  const first = plan({ points: stroke(BOX) }, board);
  const second = plan({ points: stroke(BOX) }, board);
  assertEquals(board.hasBlock("a"), true);
  const ids = [first, second].map((each) => each[0]?.action === "add" ? each[0].block.id : "");
  assert(ids[0] !== ids[1] && ids.every((id) => !board.hasBlock(id)));
});
