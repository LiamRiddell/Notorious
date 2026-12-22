/**
 * @module
 * Free connector ends in the model (ADR-0089): an end that holds a point on the board instead of
 * a block, as the board stores, reads and refuses it, moving an end to a point and back, two
 * replicas moving one end at once, the schema step that brought them, the spatial index and the
 * history reading them, a fragment and a copy moving them with the blocks, and JSON Canvas
 * writing and reading them.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  present,
  PROTOTYPE_WORDS,
  VALUE_EDGES,
} from "#test-kit";
import {
  Board,
  BoardError,
  BoardHistoryReader,
  boardToJsonCanvas,
  CrdtDocument,
  fragmentOf,
  importJsonCanvas,
  isAmong,
  MAX_COORDINATE,
  readFragment,
} from "../module.ts";
import { copyOperations, FRAGMENT_VERSION, plainFragmentSource } from "../fragment.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board of two notes, a connector `ab` from `a` to a free end at 900,50, and a sticky `c`.
 */
function freed(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100 });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100 });
  board.addBlock({ id: "c", kind: "sticky", x: 0, y: 400, w: 200, h: 200 });
  board.addConnector("ab", "a", { x: 900, y: 50 }, "then", undefined, { fromAnchor: "right" });
  board.commit();
  return board;
}

/**
 * The connector's stored map, to read what the board wrote or write what a hostile build would.
 */
function storedConnector(board: Board, id = "ab"): LoroMap {
  const value = loroOf(board.document).getMap("connectors").get(id);
  assert(value instanceof LoroMap, "the connector is a map");
  return value;
}

/**
 * A free end's node as a JSON Canvas file holds it.
 */
interface FreeEndNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
  readonly notoriousFreeEnd?: boolean;
}

/**
 * Points no end may hold: past the edge of the board, not numbers, missing a coordinate, with an
 * extra field, and values of every other type.
 */
const BAD_POINTS: readonly unknown[] = [
  ...NUMERIC_EDGES.filter((value) => !(Math.abs(value) <= MAX_COORDINATE)).map((x) => ({
    x,
    y: 0,
  })),
  { x: MAX_COORDINATE + 1, y: 0 },
  { x: 0, y: -MAX_COORDINATE - 1 },
  { x: 10 },
  { x: "10", y: 10 },
  { x: 10, y: 10, z: 0 },
  JSON.parse('{"x":1,"y":1,"__proto__":{"polluted":true}}'),
  ...VALUE_EDGES.filter((value) => typeof value !== "string"),
];

Deno.test("free ends: a connector stores a free end as a point and reads it back", () => {
  const board = freed();
  const read = present(board.connector("ab"), "the connector");
  assertEquals([read.from, read.to, read.fromAnchor, read.toAnchor], [
    "a",
    { x: 900, y: 50 },
    "right",
    "auto",
  ]);
  assertEquals(storedConnector(board).get("to"), { x: 900, y: 50 });
  assertEquals(board.connectors().get("ab"), read);
  // Both ends may be free, as a line drawn on the empty board is.
  board.addConnector("line", { x: -10, y: 0 }, { x: 10, y: -0 });
  const line = present(board.connector("line"), "the free line");
  assertEquals([line.from, line.to], [{ x: -10, y: 0 }, { x: 10, y: 0 }]);
  assert(typeof line.to !== "string" && Object.is(line.to.y, 0), "minus zero is stored as zero");
  // At the edge of the board, exactly, is on it.
  board.addConnector("edge", "b", { x: MAX_COORDINATE, y: -MAX_COORDINATE });
  assert(board.hasConnector("edge"));
});

Deno.test("hostile: a free end that is no point is refused by name and writes nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const point of BAD_POINTS) {
      const board = freed();
      const error = assertThrows(
        () => Reflect.apply(board.addConnector, board, ["bad", "a", point]),
        BoardError,
      );
      assertEquals(error.problem, "bad_connector", typeof point);
      assert(error.message.startsWith("to:"), error.message);
      assertEquals(board.hasConnector("bad"), false, "nothing is half written");
      const moved = assertThrows(
        () => Reflect.apply(board.reconnect, board, ["ab", "to", point]),
        BoardError,
      );
      assertEquals(moved.problem, "bad_connector");
      assertEquals(board.connector("ab")?.to, { x: 900, y: 50 }, "the end stays where it was");
    }
    assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
  });
});

Deno.test("hostile: two free ends at one point, or an anchor on a free end, are refused", () => {
  const board = freed();
  const same = assertThrows(
    () => board.addConnector("dot", { x: 5, y: 5 }, { x: 5, y: 5 }),
    BoardError,
  );
  assertEquals(same.problem, "bad_connector");
  assertEquals(board.hasConnector("dot"), false);
  // The same block at both ends stays allowed, as ADR-0083 keeps it.
  board.addConnector("loop", "a", "a");
  const anchored = assertThrows(
    () => board.addConnector("pin", "a", { x: 5, y: 5 }, "", undefined, { toAnchor: "top" }),
    BoardError,
  );
  assertEquals([anchored.problem, anchored.message.split(":")[0]], ["bad_connector", "toAnchor"]);
  // An auto anchor is the free end's own, so it is allowed.
  board.addConnector("pin", "a", { x: 5, y: 5 }, "", undefined, { toAnchor: "auto" });
  // Moving one free end onto the other's point, or with an anchor, is refused the same way.
  board.addConnector("line", { x: 0, y: 0 }, { x: 100, y: 0 });
  const onto = assertThrows(() => board.reconnect("line", "to", { x: 0, y: 0 }), BoardError);
  assertEquals(onto.problem, "bad_connector");
  const pinned = assertThrows(
    () => board.reconnect("line", "to", { x: 50, y: 50 }, "left"),
    BoardError,
  );
  assertEquals(pinned.problem, "bad_connector");
  assertEquals(board.connector("line")?.to, { x: 100, y: 0 }, "nothing moved");
});

Deno.test("free ends: reconnect frees an end at a point, and attaches it again", () => {
  const board = freed();
  board.reconnect("ab", "from", { x: -50.25, y: 20 });
  board.commit();
  const read = present(board.connector("ab"), "the connector");
  assertEquals([read.from, read.fromAnchor], [{ x: -50.25, y: 20 }, "auto"]);
  // The anchor it had is written over, so attaching again starts from what the move says.
  assertEquals(storedConnector(board).get("fromAnchor"), "auto");
  board.reconnect("ab", "to", "c", "top");
  assertEquals([board.connector("ab")?.to, board.connector("ab")?.toAnchor], ["c", "top"]);
  board.reconnect("ab", "to", { x: 300, y: 300 });
  assertEquals(board.connector("ab")?.to, { x: 300, y: 300 });
  // A line with both ends free belongs to no block, so removing blocks leaves it.
  board.removeBlock("c");
  assert(board.hasConnector("ab"));
});

Deno.test("free ends: removing the block at the other end removes the connector", () => {
  const board = freed();
  board.removeBlock("a");
  assertEquals(board.hasConnector("ab"), false);
});

Deno.test("hostile: a stored end that is neither a block nor a point leaves the connector out", () => {
  for (
    const stored of [
      { x: Number.NaN, y: 0 },
      { x: 2e9, y: 0 },
      { x: "1", y: 1 },
      { y: 1 },
      [1, 2],
      7,
      true,
      null,
    ]
  ) {
    const board = freed();
    storedConnector(board).set("to", stored);
    board.commit();
    assertEquals(board.connector("ab"), undefined, JSON.stringify(stored));
    assertEquals(board.connectors().has("ab"), false);
    // The board can still be read whole, and the connector is still there for a repair.
    assertEquals(board.blocks().size, 3);
    assert(board.hasConnector("ab"));
  }
  // A point with a field a newer build added keeps its point; an anchor beside it is not read.
  const newer = freed();
  storedConnector(newer).set("to", { x: 1, y: 2, z: 3 });
  storedConnector(newer).set("toAnchor", "top");
  assertEquals([newer.connector("ab")?.to, newer.connector("ab")?.toAnchor], [
    { x: 1, y: 2 },
    "auto",
  ]);
});

Deno.test("free ends: two replicas moving one end at once settle on one writer's end", () => {
  for (let round = 0; round < 20; round++) {
    const first = freed();
    const copy = CrdtDocument.create();
    copy.import(first.document.exportSince(null));
    const second = Board.open(copy);
    first.reconnect("ab", "to", "c", "top");
    first.commit();
    second.reconnect("ab", "to", { x: 10, y: 20 });
    second.commit();
    first.document.import(second.document.exportSince(null));
    second.document.import(first.document.exportSince(null));
    const one = present(first.connector("ab"), "the connector");
    assertEquals(one, second.connector("ab"));
    // Never one writer's block with the other's anchor, or a point with an anchor.
    const pair = JSON.stringify([one.to, one.toAnchor]);
    assert([`["c","top"]`, `[{"x":10,"y":20},"auto"]`].includes(pair), pair);
  }
});

Deno.test("free ends: the spatial index places a free end at its point", () => {
  const board = freed();
  board.addConnector("far", { x: 5000, y: 5000 }, { x: 5100, y: 5000 });
  board.commit();
  const near = (x: number, y: number) =>
    [...board.stackSource().overlapping([{ x, y, w: 10, h: 10 }])]
      .filter((item) => item.item === "connector")
      .map((item) => item.id);
  assertEquals(near(5040, 4995), ["far"], "a line between two free ends");
  assertEquals(near(800, 45), ["ab"], "a line from a block's middle to a free end");
  assertEquals(near(-500, -500), []);
  // Moving the free end moves where the index finds the line.
  board.reconnect("far", "to", { x: 5000, y: 6000 });
  assertEquals(near(5040, 4995), []);
  assertEquals(near(4995, 5500), ["far"]);
});

Deno.test("free ends: the history reads a free end at each point", () => {
  const board = freed();
  board.reconnect("ab", "to", { x: 1, y: 2 });
  board.commit("moved");
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const changes = [];
  while (!reader.done) changes.push(...reader.read(100));
  reader.free();
  const connectors = changes.flatMap((change) => [...change.connectors.values()]);
  const ends = connectors.flatMap((connector) => connector === null ? [] : [connector.to]);
  assertEquals(ends, [{ x: 900, y: 50 }, { x: 1, y: 2 }]);
});

Deno.test("free ends: a copy moves a free end with the blocks, and goes with its block", () => {
  const board = freed();
  board.addConnector("loose", { x: 0, y: 0 }, { x: 10, y: 0 });
  const source = plainFragmentSource([...board.blocks().values()], [
    ...board.connectors().values(),
  ]);
  // A line with both ends free goes with no blocks; one with a free end goes with its block.
  assertEquals(isAmong(present(board.connector("loose"), "the line"), new Set(["a"])), false);
  const made = fragmentOf(source, ["a"], null);
  assert(made.ok);
  assertEquals(made.fragment.connectors.map((line) => [line.id, line.to]), [["ab", {
    x: 900,
    y: 50,
  }]]);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  let next = 0;
  const copied = copyOperations(read.fragment, {
    dx: 30,
    dy: -10,
    newId: (letter) => `${letter}${next++}`,
    frameFor: () => null,
  });
  assert(copied.ok);
  const connect = copied.operations.find((operation) => operation.action === "connect");
  assert(connect?.action === "connect");
  assertEquals([connect.from, connect.to], ["b0", { x: 930, y: 40 }]);
  // A copy whose free end would land past the edge of the board is refused, not cut short.
  const far = copyOperations(read.fragment, {
    dx: MAX_COORDINATE,
    dy: 0,
    newId: (letter) => `${letter}${next++}`,
    frameFor: () => null,
  });
  assertEquals(far.ok, false);
});

Deno.test("hostile: a fragment's free end that is no point is refused", () => {
  const made = fragmentOf(
    plainFragmentSource([...freed().blocks().values()], [...freed().connectors().values()]),
    ["a"],
    null,
  );
  assert(made.ok);
  for (const point of [{ x: 2e9, y: 0 }, { x: "1", y: 0 }, { x: 1 }, { x: 1, y: 1, z: 1 }]) {
    const connectors = [{ ...made.fragment.connectors[0], to: point }];
    const read = readFragment({ ...made.fragment, connectors });
    assertEquals(read.ok ? "read" : read.code, "invalid", JSON.stringify(point));
  }
  // A fragment from a newer build is refused as newer.
  const newer = readFragment({ ...made.fragment, version: FRAGMENT_VERSION + 1 });
  assertEquals(newer.ok ? "read" : newer.code, "newer_fragment");
});

Deno.test("free ends: JSON Canvas writes a free end as a node of its own and reads it back", () => {
  const board = freed();
  board.addConnector("loose", { x: 10.4, y: 20.6 }, { x: 300, y: 300 });
  // A block named as the end's node would be is not taken.
  board.addBlock({ id: "ab-end", kind: "note", x: 1000, y: 1000, w: 100, h: 100 });
  const text = boardToJsonCanvas({
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  });
  const file = JSON.parse(text);
  const ends = file.nodes.filter((node: FreeEndNode) => node.notoriousFreeEnd);
  assertEquals(
    ends.map((node: FreeEndNode) => [node.id, node.x, node.y, node.width, node.text]),
    [
      ["ab-end-2", 900, 50, 1, ""],
      ["loose-start", 10, 21, 1, ""],
      ["loose-end", 300, 300, 1, ""],
    ],
  );
  const edge = file.edges.find((each: { id: string }) => each.id === "ab");
  assertEquals([edge.fromNode, edge.toNode, edge.fromSide, edge.toSide], [
    "a",
    "ab-end-2",
    "right",
    undefined,
  ]);
  // An import reads the ends back as points, not cards.
  const imported = importJsonCanvas(text);
  assert(imported.ok);
  assertEquals(imported.blocks.length, 4);
  const line = imported.connectors.find((connector) => connector.label === "then");
  assertEquals(line?.to, { x: 900, y: 50 });
  assertEquals(line?.toSide, undefined);
  const loose = imported.connectors.find((connector) => typeof connector.from !== "string");
  assertEquals([loose?.from, loose?.to], [{ x: 10, y: 21 }, { x: 300, y: 300 }]);
});

Deno.test("hostile: an imported edge between two free ends at one point is left out", () => {
  const file = {
    nodes: [
      { id: "n", type: "text", text: "Card", x: 0, y: 0, width: 100, height: 100 },
      { id: "p", type: "text", text: "", x: 5, y: 5, width: 1, height: 1, notoriousFreeEnd: true },
      { id: "q", type: "text", text: "", x: 5, y: 5, width: 1, height: 1, notoriousFreeEnd: true },
      ...PROTOTYPE_WORDS.map((id) => ({ id, notoriousFreeEnd: "yes", x: 0, y: 0 })),
    ],
    edges: [
      { id: "e1", fromNode: "p", toNode: "q" },
      { id: "e2", fromNode: "p", toNode: "p" },
      { id: "e3", fromNode: "n", toNode: "p" },
    ],
  };
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.connectors.map((connector) => [connector.from, connector.to]), [
    [imported.blocks[0]?.key ?? "", { x: 5, y: 5 }],
  ]);
});
