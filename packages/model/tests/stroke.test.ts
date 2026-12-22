/**
 * @module
 * Drawings in the model (#167, ADR-0106): the stroke kind's definition, its points as the board
 * stores, reads and refuses them, the schema step that brought it, a fragment and a copy carrying
 * the points, the history reading them, and its ink and its points scaled into its box.
 *
 * The drawing's definition and writers are the drawings plugin's (ADR-0390), proved with the app's
 * composition in `apps/desktop/plugins/tests/strokeModel.test.ts`; the model's handling of the
 * points is proved here over a stand-in definition (`strokeStandIn.ts`).
 */
import "#sticky-kind";
import "./strokeStandIn.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardError, fragmentOf, readFragment } from "../module.ts";
import { copyOperations, MAX_FRAGMENT_POINTS, plainFragmentSource } from "../fragment.ts";
import {
  PEN_OPACITY,
  placedStroke,
  strokeInk,
  strokeNaturalSize,
  strokePointsInBox,
} from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";
import { readArchivedBlock } from "../src/boardHistoryArchive.ts";

/**
 * A wave of three points, x, y and pressure each.
 */
const WAVE = [0, 10, 0.5, 20, 0, 0.8, 40, 10, 0.5];

/**
 * A board with a drawing d (40 by 20) and a sticky s.
 */
function drawn(): Board {
  const board = Board.create();
  board.addBlock({
    id: "d",
    kind: "stroke",
    x: 100,
    y: 100,
    w: 44,
    h: 14,
    points: WAVE,
    style: { pen: "pen", borderWidth: 4 },
  });
  board.addBlock({ id: "s", kind: "sticky", x: 400, y: 0, w: 220, h: 200 });
  return board;
}

Deno.test("stroke: its points are stored as given and read back; other kinds hold none", () => {
  const board = drawn();
  assertEquals(board.block("d")?.points, WAVE);
  assertEquals(board.block("d")?.style, { pen: "pen", borderWidth: 4 });
  assertEquals(Object.hasOwn(board.block("s") ?? {}, "points"), false);
  // A move and a resize leave the points as they were drawn.
  board.moveBlock("d", 0, 0);
  board.resizeBlock("d", 88, 28);
  assertEquals(board.block("d")?.points, WAVE);
});

Deno.test("hostile: a drawing without points, points on another kind, and bad points are refused", () => {
  // An add of a drawing with the fields given, and a check that it is refused with `code`.
  const board = Board.create();
  const add = (fields: Record<string, unknown>) => () =>
    board.addBlock({ id: "x", kind: "stroke", x: 0, y: 0, w: 10, h: 10, ...fields });
  const refused = (run: () => void, code: string) => {
    const error = assertThrows(run, BoardError);
    assertEquals(error.problem, code);
  };
  refused(add({}), "bad_block");
  refused(
    () => board.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 10, h: 10, points: WAVE }),
    "bad_block",
  );
  const bad: unknown[] = [
    [],
    [1, 2],
    [1, 2, 3, 4],
    [Number.NaN, 0, 0.5],
    [Infinity, 0, 0.5],
    [1e8, 0, 0.5],
    ["1", 2, 0.5],
    new Array(30_003).fill(1),
    "0,0,0.5",
    null,
    { 0: 1, 1: 2, 2: 0.5, length: 3 },
  ];
  // Every shape of points that is not x, y and pressure for each of 1 to 10,000 points.
  for (const points of bad) refused(add({ points }), "bad_number");
  assertEquals(board.blocks().size, 0, "a refused drawing leaves nothing behind");
});

Deno.test("stroke: stored points that are hostile read as none, and are never rewritten", () => {
  const board = drawn();
  const blocks = loroOf(board.document).getMap("blocks");
  const stroke = blocks.get("d");
  const sticky = blocks.get("s");
  assert(stroke instanceof LoroMap && sticky instanceof LoroMap);
  for (const value of ["0,0,1", [1, 2], [1, "2", 3], null, true, { x: 1 }]) {
    stroke.set("points", value);
    board.commit();
    assertEquals(board.block("d")?.points, undefined, JSON.stringify(value));
  }
  board.moveBlock("d", 5, 5);
  assertEquals(stroke.get("points"), { x: 1 }, "a read and another edit leave it as stored");
  sticky.set("points", WAVE);
  board.commit();
  assertEquals(Object.hasOwn(board.block("s") ?? {}, "points"), false);
});

Deno.test("stroke: a fragment and its copy keep the points; a fragment without them still reads", () => {
  const board = drawn();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["d", "s"], null);
  assert(made.ok);
  assertEquals(made.fragment.blocks.find((block) => block.id === "d")?.points, WAVE);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  let next = 0;
  const copied = copyOperations(read.fragment, {
    dx: 10,
    dy: 10,
    newId: (letter) => `${letter}${next++}`,
    frameFor: () => null,
  });
  assert(copied.ok);
  const target = Board.create();
  for (const operation of copied.operations) {
    if (operation.action === "add") target.addBlock(operation.block);
  }
  const copy = [...target.blocks().values()].find((block) => block.kind === "stroke");
  assertEquals(copy?.points, WAVE);
  const older = made.fragment.blocks.filter((block) => block.kind !== "stroke");
  assert(readFragment({ ...made.fragment, blocks: older }).ok);
});

Deno.test("hostile: a fragment's sticky with points, a drawing without, or too many are refused", async () => {
  const board = drawn();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["d", "s"], null);
  assert(made.ok);
  const read = (blocks: unknown) =>
    readFragment(JSON.parse(JSON.stringify({ ...made.fragment, blocks })));
  const sticky = read(
    made.fragment.blocks.map((block) =>
      block.kind === "sticky" ? { ...block, points: WAVE } : block
    ),
  );
  assert(!sticky.ok);
  assertEquals(sticky.code, "bad_block");
  const bare = read(made.fragment.blocks.map(({ points: _p, ...block }) => block));
  assert(!bare.ok);
  assertEquals(bare.code, "bad_block");
  // More point numbers than a fragment holds in all, across many drawings.
  const full = new Array(30_000).fill(0.5);
  const count = Math.ceil(MAX_FRAGMENT_POINTS / full.length) + 1;
  const many = Array.from({ length: count }, (_, at) => ({
    ...made.fragment.blocks.find((block) => block.id === "d"),
    id: `d${at}`,
    points: full,
  }));
  const large = read(many);
  assert(!large.ok);
  assertEquals(large.code, "too_large");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const odd = read(
        made.fragment.blocks.map((block) => ({ ...block, points: { [word]: WAVE } })),
      );
      assert(!odd.ok, word);
    }
  });
});

Deno.test("stroke: the history reads a drawing's points as the board does", () => {
  const archived = {
    kind: "stroke",
    x: 0,
    y: 0,
    w: 44,
    h: 14,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
  };
  assertEquals(readArchivedBlock("d", { ...archived, points: WAVE })?.points, WAVE);
  assertEquals(readArchivedBlock("d", archived)?.points, undefined);
  assertEquals(
    readArchivedBlock("s", { ...archived, kind: "sticky", points: WAVE })?.points,
    undefined,
  );
});

Deno.test("stroke: its ink, its points scaled into its box, and its natural size", () => {
  assertEquals(strokeInk({ style: {} }), { pen: "pen", width: 4, opacity: 1 });
  assertEquals(strokeInk({ style: { pen: "highlighter", borderWidth: 16 } }), {
    pen: "highlighter",
    width: 16,
    opacity: PEN_OPACITY.highlighter,
  });
  const block = { w: 44, h: 14, points: WAVE, style: { borderWidth: 4 } };
  // Drawn at its own size, the points are as stored.
  assertEquals(strokeNaturalSize(block), { w: 42, h: 12 });
  // Scaled twice as large, every point moves out with it.
  const scaled = strokePointsInBox({ ...block, w: 84, h: 24 });
  assertEquals(scaled.map((point) => [point.x, point.y]), [[0, 20], [40, 0], [80, 20]]);
  const placed = placedStroke(
    [{ x: 10, y: 10, pressure: 0.5 }, { x: 50, y: 30, pressure: 0.5 }],
    4,
  );
  assertEquals(placed?.box, { x: 8, y: 8, w: 44, h: 24 });
});
