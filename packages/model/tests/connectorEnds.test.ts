/**
 * @module
 * Connector ends in the model (ADR-0083): where each end attaches as the board stores, reads and
 * refuses it, moving an end with `reconnect`, two replicas moving one end at once, the schema
 * step that brought anchors, a fragment and a copy carrying them, the history reading them, and
 * JSON Canvas writing and reading sides.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  present,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import type { ConnectorAnchor, ConnectorTarget } from "@notorious/protocol";
import {
  anchorSide,
  Board,
  BoardError,
  boardToJsonCanvas,
  CrdtDocument,
  fragmentOf,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { copyOperations, plainFragmentSource } from "../fragment.ts";
import { connectorPath } from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board of two notes and a connector between them, the connector's ends attached as given.
 */
function joined(fromAnchor?: ConnectorAnchor, toAnchor?: ConnectorAnchor): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100 });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100 });
  board.addBlock({ id: "c", kind: "sticky", x: 0, y: 400, w: 200, h: 200 });
  board.addConnector("ab", "a", "b", "then", undefined, {
    ...(fromAnchor === undefined ? {} : { fromAnchor }),
    ...(toAnchor === undefined ? {} : { toAnchor }),
  });
  board.commit();
  return board;
}

/**
 * The connector's stored map, to read what the board wrote or write what an older or hostile
 * build would.
 */
function storedConnector(board: Board, id = "ab"): LoroMap {
  const value = loroOf(board.document).getMap("connectors").get(id);
  assert(value instanceof LoroMap, "the connector is a map");
  return value;
}

/**
 * Anchors no edit may write: prototype words, look-alike and padded names, names in another case,
 * points off the block or not numbers, points with extra fields, and values of every other type.
 */
const BAD_ANCHORS: readonly unknown[] = [
  ...PROTOTYPE_WORDS,
  ...TEXT_EDGES,
  "Top",
  "top ",
  "tоp",
  "center",
  { x: -0.01, y: 0 },
  { x: 0, y: 1.01 },
  { x: 0.5 },
  { x: "0.5", y: 0.5 },
  { x: 0.5, y: 0.5, z: 0 },
  ...NUMERIC_EDGES.filter((value) => !(value >= 0 && value <= 1)).map((x) => ({ x, y: 0.5 })),
  // An anchor left out is `auto`, so only values that are there are bad.
  ...VALUE_EDGES.filter((value) => typeof value !== "string" && value !== undefined),
];

/**
 * The bad anchors JSON can carry, as a file or a message holds them.
 */
const BAD_JSON_ANCHORS: readonly unknown[] = BAD_ANCHORS.filter((value) =>
  !["bigint", "symbol", "function"].includes(typeof value)
);

Deno.test("connector ends: a new connector stores each end's anchor and reads it back", () => {
  const board = joined("right", { x: 0.25, y: 1 });
  const read = present(board.connector("ab"), "the connector");
  assertEquals([read.fromAnchor, read.toAnchor], ["right", { x: 0.25, y: 1 }]);
  assertEquals(board.connectors().get("ab"), read);
  // An end left auto stores nothing, as a connector drawn before anchors holds nothing.
  const plain = joined();
  assertEquals(storedConnector(plain).get("fromAnchor"), undefined);
  assertEquals(storedConnector(plain).get("toAnchor"), undefined);
  assertEquals(plain.connector("ab")?.fromAnchor, "auto");
  // Minus zero is stored as zero, so every replica holds the same value.
  const zero = joined({ x: -0, y: 0.5 });
  const fromAnchor = present(zero.connector("ab"), "the connector").fromAnchor;
  assert(typeof fromAnchor === "object" && Object.is(fromAnchor.x, 0), "minus zero reads as 0");
});

Deno.test("hostile: an anchor that is none is refused by name and writes nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const anchor of BAD_ANCHORS) {
      const board = joined();
      const error = assertThrows(
        () =>
          Reflect.apply(board.addConnector, board, ["bad", "a", "b", "", undefined, {
            toAnchor: anchor,
          }]),
        BoardError,
      );
      assertEquals(error.problem, "bad_connector", typeof anchor);
      assert(error.message.startsWith("toAnchor:"), error.message);
      assertEquals(board.hasConnector("bad"), false, "nothing is half written");
      const moved = assertThrows(
        () => Reflect.apply(board.reconnect, board, ["ab", "to", "c", anchor]),
        BoardError,
      );
      assertEquals(moved.problem, "bad_connector");
      assertEquals(board.connector("ab")?.to, "b", "the end stays where it was");
    }
  });
});

Deno.test("hostile: a stored anchor this build cannot read reads as auto, never throws", () => {
  // A point with a field a newer build added keeps its point; every other value reads as auto.
  const kept = (value: unknown) =>
    typeof value === "object" && value !== null && Object.hasOwn(value, "z");
  for (const stored of [...BAD_JSON_ANCHORS.filter((value) => !kept(value)), "middle"]) {
    const board = joined("left", "top");
    const map = storedConnector(board);
    // A newer build's anchor, or a hostile file's, is kept and read as auto.
    map.set("fromAnchor", JSON.parse(JSON.stringify({ value: stored ?? null })).value);
    board.commit();
    const read = present(board.connector("ab"), "the connector");
    assertEquals(read.fromAnchor, "auto", JSON.stringify(stored));
    assertEquals(read.toAnchor, "top");
  }
  const newer = joined();
  storedConnector(newer).set("fromAnchor", { x: 0.5, y: 1, z: 0 });
  assertEquals(newer.connector("ab")?.fromAnchor, { x: 0.5, y: 1 });
});

Deno.test("connector ends: reconnect moves one end to a block and an anchor", () => {
  const board = joined("right", "left");
  board.reconnect("ab", "to", "c", "top");
  board.commit();
  const read = present(board.connector("ab"), "the connector");
  assertEquals([read.from, read.fromAnchor, read.to, read.toAnchor], ["a", "right", "c", "top"]);
  // Back to auto, and onto the block at the other end, which the board holds.
  board.reconnect("ab", "from", "c", "auto");
  assertEquals(board.connector("ab")?.fromAnchor, "auto");
  assertEquals(board.connector("ab")?.from, "c");
  // The block it moved from can go without taking the connector with it.
  board.removeBlock("a");
  assert(board.hasConnector("ab"), "a connector attached elsewhere stays");
  board.removeBlock("c");
  assertEquals(board.hasConnector("ab"), false, "removing its block removes it");
});

Deno.test("hostile: reconnect refuses a missing connector, block or end by name", () => {
  const board = joined();
  const missing = assertThrows(() => board.reconnect("nope", "to", "c", "top"), BoardError);
  assertEquals(missing.problem, "missing");
  const gone = assertThrows(() => board.reconnect("ab", "to", "gone", "top"), BoardError);
  assertEquals(gone.problem, "missing");
  for (const word of PROTOTYPE_WORDS) {
    const error = assertThrows(() => board.reconnect("ab", "to", word, "top"), BoardError);
    assert(["missing", "bad_id"].includes(error.problem), error.problem);
  }
  for (const end of ["middle", "From", "__proto__", "", 0]) {
    const error = assertThrows(
      () => Reflect.apply(board.reconnect, board, ["ab", end, "c", "top"]),
      BoardError,
    );
    assertEquals(error.problem, "bad_connector");
  }
  assertEquals(board.connector("ab")?.to, "b");
});

Deno.test("connector ends: two replicas moving one end at once settle on one writer's end", () => {
  for (let round = 0; round < 20; round++) {
    const first = joined();
    const copy = CrdtDocument.create();
    copy.import(first.document.exportSince(null));
    const second = Board.open(copy);
    first.reconnect("ab", "to", "c", "top");
    first.commit();
    second.reconnect("ab", "to", "a", { x: 0.5, y: 1 });
    second.commit();
    first.document.import(second.document.exportSince(null));
    second.document.import(first.document.exportSince(null));
    const one = present(first.connector("ab"), "the connector");
    assertEquals(one, second.connector("ab"));
    // Never one writer's block with the other's anchor.
    const pair = JSON.stringify([one.to, one.toAnchor]);
    assert([`["c","top"]`, `["a",{"x":0.5,"y":1}]`].includes(pair), pair);
  }
});

Deno.test("connector ends: a fragment and its copy keep each end's anchor", () => {
  const board = joined("bottom", { x: 1, y: 0.5 });
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(made.ok);
  const [connector] = made.fragment.connectors;
  assertEquals([connector?.fromAnchor, connector?.toAnchor], ["bottom", { x: 1, y: 0.5 }]);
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
  const connect = copied.operations.find((operation) => operation.action === "connect");
  assert(connect?.action === "connect");
  assertEquals([connect.fromAnchor, connect.toAnchor], ["bottom", { x: 1, y: 0.5 }]);
  // An auto end is left out of the fragment, so one with none reads the same.
  const auto = fragmentOf(
    plainFragmentSource([...joined().blocks().values()], [...joined().connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(auto.ok);
  assertEquals(Object.hasOwn(auto.fragment.connectors[0] ?? {}, "fromAnchor"), false);
  // A fragment with no anchors still reads.
  assert(readFragment({ ...auto.fragment }).ok);
});

Deno.test("hostile: a fragment's connector with an anchor that is none is refused", () => {
  const board = joined();
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(made.ok);
  for (const anchor of BAD_JSON_ANCHORS) {
    const connectors = [{ ...made.fragment.connectors[0], toAnchor: anchor }];
    const read = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, connectors })));
    // JSON has no undefined, infinity or function: those vanish or turn null on the way.
    if (read.ok) assertEquals(read.fragment.connectors[0]?.toAnchor, undefined);
    else assertEquals(read.code, "invalid");
  }
});

Deno.test("connector ends: JSON Canvas writes sides and reads them back", () => {
  const board = joined("right", { x: 0.1, y: 0.5 });
  const file = JSON.parse(
    boardToJsonCanvas({
      name: "Board",
      blocks: [...board.blocks().values()],
      connectors: [...board.connectors().values()],
      results: new Map(),
    }),
  );
  const [edge] = file.edges;
  assertEquals([edge.fromSide, edge.toSide], ["right", "left"]);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(
    [imported.connectors[0]?.fromSide, imported.connectors[0]?.toSide],
    ["right", "left"],
  );
  // An auto end writes no side, and a side that is none reads as auto.
  const plain = JSON.parse(boardToJsonCanvas({
    name: "Board",
    blocks: [...joined().blocks().values()],
    connectors: [...joined().connectors().values()],
    results: new Map(),
  }));
  assertEquals(Object.hasOwn(plain.edges[0], "fromSide"), false);
  for (const side of [...PROTOTYPE_WORDS, "Top", "center", 3, null]) {
    plain.edges[0].fromSide = side;
    const read = importJsonCanvas(JSON.stringify(plain));
    assert(read.ok);
    assertEquals(read.connectors[0]?.fromSide, undefined, String(side));
  }
});

Deno.test("connector ends: an exact point is written as the side it lies nearest", () => {
  assertEquals(anchorSide("auto"), null);
  assertEquals(anchorSide("bottom"), "bottom");
  assertEquals(anchorSide({ x: 0.5, y: 0 }), "top");
  assertEquals(anchorSide({ x: 1, y: 0.4 }), "right");
  assertEquals(anchorSide({ x: 0.5, y: 0.95 }), "bottom");
  assertEquals(anchorSide({ x: 0, y: 0.5 }), "left");
  // The middle is as near every side: it is written as the top.
  assertEquals(anchorSide({ x: 0.5, y: 0.5 }), "top");
});

Deno.test("connector ends: two replicas moving the two ends' blocks at once draw one line", () => {
  const first = joined("right", "auto");
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.moveBlock("a", 0, 600);
  first.commit();
  second.moveBlock("b", -800, 0);
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  // Both replicas hold both moves, so the line each draws from them is the same.
  const path = (board: Board) => {
    const connector = present(board.connector("ab"), "the connector");
    const blockAt = (end: ConnectorTarget) =>
      typeof end === "string" ? board.block(end) : undefined;
    const from = present(blockAt(connector.from), "the from block");
    const to = present(blockAt(connector.to), "the to block");
    return connectorPath(
      { block: from, anchor: connector.fromAnchor },
      { block: to, anchor: connector.toAnchor },
      2,
    );
  };
  assertEquals(path(first), path(second));
  assertEquals(present(path(first), "the path").start, { x: 200, y: 650 });
});
