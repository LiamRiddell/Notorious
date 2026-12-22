/**
 * @module
 * Connector waypoints in the model (#102, ADR-0198): what the board stores, reads and refuses
 * (64 points accepted, 65 refused, every point a finite board point), reversing a line reversing
 * its points, hostile stored values read leniently, two replicas settling on one list, and a
 * fragment, a copy, the history, JSON Canvas and the import carrying them.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  BoardHistoryReader,
  boardToJsonCanvas,
  CrdtDocument,
  fragmentOf,
  type HistoryChange,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { copyOperations, plainFragmentSource } from "../fragment.ts";
import { loroOf } from "../src/crdt.ts";
import { MAX_WAYPOINTS, readWaypoints, sameWaypoints, storedWaypoints } from "@notorious/protocol";

/**
 * A board of two notes, "Plan" and "Book", and a connector between them with the waypoints given.
 */
function joined(waypoints?: unknown): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100, title: "Plan" });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100, title: "Book" });
  board.addConnector("ab", "a", "b", "", undefined, waypoints === undefined ? {} : { waypoints });
  board.commit();
  return board;
}

/**
 * The connector's stored map.
 */
function stored(board: Board): LoroMap {
  const value = loroOf(board.document).getMap("connectors").get("ab");
  assert(value instanceof LoroMap, "the connector is a map");
  return value;
}

/**
 * The refusal a board edit throws, by its problem.
 */
function refusal(run: () => unknown): string {
  return assertThrows(run, BoardError).problem;
}

/**
 * `count` distinct points.
 */
function line(count: number): { x: number; y: number }[] {
  return Array.from({ length: count }, (_, at) => ({ x: at * 3, y: at * 2 - 40 }));
}

const BENT = [{ x: 150, y: -60 }, { x: 260, y: 90.5 }];

Deno.test("waypoints: added with the line, set whole, replaced and cleared", () => {
  const board = joined(BENT);
  assertEquals(board.connector("ab")?.waypoints, BENT);
  assertEquals(joined().connector("ab")?.waypoints, undefined, "none reads as none");
  board.setConnectorWaypoints("ab", [{ x: 1, y: 2 }]);
  assertEquals(board.connector("ab")?.waypoints, [{ x: 1, y: 2 }], "replaced, not merged");
  board.setConnectorWaypoints("ab", []);
  assertEquals(board.connector("ab")?.waypoints, undefined);
  assertEquals(stored(board).get("waypoints"), undefined, "no field stored for none");
  assert(!("waypoints" in present(board.connector("ab"))), "no key either");
});

Deno.test("waypoints: 64 are accepted and 65 refused with nothing written", () => {
  const board = joined(BENT);
  board.setConnectorWaypoints("ab", line(MAX_WAYPOINTS));
  assertEquals(board.connector("ab")?.waypoints?.length, 64);
  assertEquals(refusal(() => board.setConnectorWaypoints("ab", line(65))), "bad_connector");
  assertEquals(board.connector("ab")?.waypoints?.length, 64, "unchanged");
  assertEquals(refusal(() => joined(line(65))), "bad_connector");
  assertEquals(joined(line(64)).connector("ab")?.waypoints?.length, 64);
});

Deno.test("hostile: points the board cannot take are refused by name and write nothing", async () => {
  const board = joined(BENT);
  const before = board.connector("ab");
  assertEquals(refusal(() => board.setConnectorWaypoints("nope", BENT)), "missing");
  assertEquals(refusal(() => board.setConnectorWaypoints("", BENT)), "bad_id");
  // Every shape of wrong input a document, an agent or a file could carry in the list.
  const bad: unknown[] = [
    "points",
    null,
    {},
    { length: 1, 0: { x: 1, y: 1 } },
    [null],
    [[1, 2]],
    [{ x: "1", y: 2 }],
    [{ x: 1 }],
    [{ x: Number.NaN, y: 0 }],
    [{ x: Number.POSITIVE_INFINITY, y: 0 }],
    [{ x: 0, y: Number.NEGATIVE_INFINITY }],
    [{ x: 1e9 + 1, y: 0 }],
    [{ x: 0, y: -1e9 - 1 }],
    [{ x: 1, y: 1, extra: true }],
    [{ x: Number.MAX_VALUE, y: 0 }],
    [{ x: 1, y: 1 }, null],
  ];
  for (const value of bad) {
    assertEquals(refusal(() => board.setConnectorWaypoints("ab", value)), "bad_connector");
  }
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(refusal(() => board.setConnectorWaypoints("ab", word)), "bad_connector");
      assertEquals(
        refusal(() => board.setConnectorWaypoints("ab", [{ x: 1, y: 1, [word]: 1 }])),
        "bad_connector",
      );
    }
  });
  assertEquals(board.connector("ab"), before, "nothing half written");
});

Deno.test("waypoints: the board's edges, minus zero and the largest doubles are refused or kept as the board holds them", () => {
  const board = joined();
  board.setConnectorWaypoints("ab", [{ x: 1e9, y: -1e9 }, { x: -0, y: -0 }, {
    x: 0.1,
    y: 2 ** 29,
  }]);
  const read = present(board.connector("ab")?.waypoints);
  assertEquals(read, [{ x: 1e9, y: -1e9 }, { x: 0, y: 0 }, { x: 0.1, y: 2 ** 29 }]);
  assert(Object.is(read[1]?.x, 0) && Object.is(read[1]?.y, 0), "minus zero is stored as zero");
  for (const edge of NUMERIC_EDGES) {
    if (typeof edge !== "number") continue;
    const inside = Number.isFinite(edge) && Math.abs(edge) <= 1e9;
    const run = () => board.setConnectorWaypoints("ab", [{ x: edge, y: 0 }]);
    if (inside) run();
    else assertEquals(refusal(run), "bad_connector", `${edge}`);
  }
});

Deno.test("waypoints: reversing a line reverses its points, twice puts them back", () => {
  const board = joined(BENT);
  board.reverseConnector("ab");
  assertEquals(board.connector("ab")?.waypoints, [...BENT].reverse());
  assertEquals([board.connector("ab")?.from, board.connector("ab")?.to], ["b", "a"]);
  board.reverseConnector("ab");
  assertEquals(board.connector("ab")?.waypoints, BENT);
  const plain = joined();
  plain.reverseConnector("ab");
  assertEquals(plain.connector("ab")?.waypoints, undefined, "a line with none gains none");
});

Deno.test("waypoints: a reconnect keeps them and a block's removal takes them with the line", () => {
  const board = joined(BENT);
  board.addBlock({ id: "c", kind: "note", x: 800, y: 0, w: 200, h: 100 });
  board.reconnect("ab", "to", "c");
  assertEquals(board.connector("ab")?.waypoints, BENT);
  board.removeBlock("c");
  assertEquals(board.connector("ab"), undefined);
});

Deno.test("hostile: stored waypoints this build cannot read are left out, the rest read in order", () => {
  const board = joined();
  stored(board).set("waypoints", [
    { x: 1, y: 2 },
    { x: "3", y: 4 },
    null,
    { x: 5 },
    { x: 1e12, y: 0 },
    { x: Number.NaN, y: 0 },
    { x: 7, y: -0 },
    "text",
    [1, 2],
  ]);
  board.commit();
  assertEquals(board.connector("ab")?.waypoints, [{ x: 1, y: 2 }, { x: 7, y: 0 }]);
  // All unreadable reads as none, not as an empty list.
  stored(board).set("waypoints", [null, "x"]);
  stored(board).set("waypoints", 7);
  board.commit();
  assertEquals(board.connector("ab")?.waypoints, undefined);
  // Past the limit only the first 64 are read.
  stored(board).set("waypoints", line(200));
  board.commit();
  assertEquals(board.connector("ab")?.waypoints?.length, 64);
});

Deno.test("waypoints: readWaypoints, storedWaypoints and sameWaypoints on ordinary, empty and hostile lists", () => {
  assertEquals(readWaypoints(undefined), undefined);
  assertEquals(readWaypoints([]), undefined);
  assertEquals(readWaypoints({ 0: { x: 1, y: 1 }, length: 1 }), undefined);
  assertEquals(readWaypoints([{ x: 1, y: 2 }]), [{ x: 1, y: 2 }]);
  assert(Object.isFrozen(readWaypoints([{ x: 1, y: 2 }])?.[0]));
  assertEquals(readWaypoints([{ x: 1, y: 2, __proto__: { x: 9 } }]), [{ x: 1, y: 2 }]);
  assertEquals(storedWaypoints([{ x: -0, y: 3 }]), [{ x: 0, y: 3 }]);
  assert(sameWaypoints(undefined, []));
  assert(sameWaypoints([{ x: 1, y: 2 }], [{ x: 1, y: 2 }]));
  assert(!sameWaypoints([{ x: 1, y: 2 }], [{ x: 1, y: 3 }]));
  assert(!sameWaypoints([{ x: 1, y: 2 }], undefined));
  assert(!sameWaypoints([{ x: 1, y: 2 }], [{ x: 1, y: 2 }, { x: 1, y: 2 }]));
});

Deno.test("waypoints: two replicas setting them at once settle on one whole list", () => {
  const first = joined(BENT);
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.setConnectorWaypoints("ab", [{ x: 10, y: 10 }]);
  second.setConnectorWaypoints("ab", [{ x: 20, y: 20 }, { x: 30, y: 30 }]);
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  const settled = first.connector("ab")?.waypoints;
  assert(settled === undefined || settled.length === 1 || settled.length === 2);
  assertEquals(second.connector("ab")?.waypoints, settled, "one writer's list, whole");
  assert(
    sameWaypoints(settled, [{ x: 10, y: 10 }]) ||
      sameWaypoints(settled, [{ x: 20, y: 20 }, { x: 30, y: 30 }]),
    "never a mixture of the two",
  );
});

Deno.test("waypoints: the history reads them", () => {
  const board = joined();
  board.setConnectorWaypoints("ab", BENT);
  board.commit("bend");
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const changes: HistoryChange[] = [];
  while (!reader.done) changes.push(...reader.read(1_000));
  reader.free();
  const connector = present(changes.at(-1)?.connectors.get("ab"), "the connector then");
  assertEquals(connector.waypoints, BENT);
});

Deno.test("waypoints: a fragment copies them, a paste moves them with the blocks and refuses a landing off the board", () => {
  const board = joined(BENT);
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(made.ok);
  assertEquals(made.fragment.connectors[0]?.waypoints, BENT);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  const place = (dx: number) => ({
    dx,
    dy: 10,
    newId: (letter: string) => `${letter}1`,
    frameFor: () => null,
  });
  const copied = copyOperations(read.fragment, place(100));
  assert(copied.ok);
  const connect = copied.operations.find((operation) => operation.action === "connect");
  assert(connect?.action === "connect");
  assertEquals(connect.waypoints, [{ x: 250, y: -50 }, { x: 360, y: 100.5 }]);
  const off = copyOperations(read.fragment, place(2e9));
  assertEquals(off.ok, false, "a waypoint past the edge refuses the paste, as a free end does");
  // A fragment from before waypoints reads, with none.
  const { waypoints: _waypoints, ...older } = made.fragment.connectors[0] ?? { label: "" };
  const old = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, connectors: [older] })));
  assert(old.ok);
});

Deno.test("hostile: a fragment with 65 waypoints, or a point off the board, is refused", () => {
  const board = joined(BENT);
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(made.ok);
  const wrong = (waypoints: unknown) =>
    readFragment(JSON.parse(JSON.stringify({
      ...made.fragment,
      connectors: [{ ...made.fragment.connectors[0], waypoints }],
    }))).ok;
  assertEquals(wrong(line(64)), true);
  assertEquals(wrong(line(65)), false);
  assertEquals(wrong([{ x: 1e10, y: 0 }]), false);
  assertEquals(wrong([{ x: "1", y: 0 }]), false);
});

Deno.test("waypoints: JSON Canvas carries them in notoriousWaypoints and the import reads them back", () => {
  const board = joined(BENT);
  const file = JSON.parse(boardToJsonCanvas({
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  }));
  const [edge] = file.edges;
  assertEquals(edge.notoriousWaypoints, BENT);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.connectors[0]?.waypoints, BENT);
  // A line that bends nowhere writes no field.
  const plain = joined();
  const plainFile = JSON.parse(boardToJsonCanvas({
    name: "Board",
    blocks: [...plain.blocks().values()],
    connectors: [...plain.connectors().values()],
    results: new Map(),
  }));
  assertEquals(plainFile.edges[0].notoriousWaypoints, undefined);
  // Points another tool or a hand wrote wrong leave the line straight.
  for (const broken of ["text", [{ x: "1", y: 2 }], line(65), [{ x: 1e12, y: 0 }], {}, []]) {
    const fallback = importJsonCanvas(
      JSON.stringify({ ...file, edges: [{ ...edge, notoriousWaypoints: broken }] }),
    );
    assert(fallback.ok);
    assertEquals(fallback.connectors[0]?.waypoints, undefined);
  }
});
