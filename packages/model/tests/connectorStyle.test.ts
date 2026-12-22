/**
 * @module
 * Connector styles in the model (ADR-0100): what the board stores, reads and refuses, each field
 * its own key so two replicas changing different fields both keep them, a reversal swapping the
 * ends with their anchors, the schema step that brought styles, a fragment and its copy carrying
 * them, the history reading them, and JSON Canvas writing and reading them.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  BoardHistoryReader,
  boardToJsonCanvas,
  CrdtDocument,
  fragmentOf,
  type HistoryChange,
  importJsonCanvas,
  plainConnectorStyle,
  readFragment,
} from "../module.ts";
import { copyOperations, plainFragmentSource } from "../fragment.ts";
import { lineFields } from "../src/exportJsonCanvas.ts";
import { isLineColor, isPlainStyle } from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board of two notes and a connector between them, styled as given.
 */
function joined(style?: unknown): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100 });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100 });
  board.addConnector("ab", "a", "b", "then", undefined, {
    fromAnchor: "right",
    ...(style === undefined ? {} : { style }),
  });
  board.commit();
  return board;
}

/**
 * The connector's stored map.
 */
function stored(board: Board, id = "ab"): LoroMap {
  const value = loroOf(board.document).getMap("connectors").get(id);
  assert(value instanceof LoroMap, "the connector is a map");
  return value;
}

Deno.test("connector style: a new connector stores no style and reads none", () => {
  const board = joined();
  assertEquals(board.connector("ab")?.style, undefined);
  assertEquals(stored(board).keys().filter((key) => key.startsWith("style.")), []);
});

Deno.test("connector style: added and set, a field at a time, null resetting it", () => {
  const board = joined({ endCap: "diamond", width: 4, color: "#ABC" });
  assertEquals(board.connector("ab")?.style, { endCap: "diamond", width: 4, color: "#aabbcc" });
  assertEquals(stored(board).get("style.width"), 4);
  board.setConnectorStyle("ab", { width: null, stroke: "dotted", opacity: 0 });
  assertEquals(board.connector("ab")?.style, {
    endCap: "diamond",
    stroke: "dotted",
    color: "#aabbcc",
    opacity: 0,
  });
  assertEquals(stored(board).get("style.width"), undefined, "a reset field stores nothing");
  assertEquals(board.connectorStyleField("ab", "stroke"), "dotted");
  assertEquals(board.connectorStyleField("ab", "width"), null);
  assertEquals(board.connectorStyleField("nope", "width"), undefined);
  // Widths at the edges are kept.
  for (const width of [1, 24, 1.5]) {
    board.setConnectorStyle("ab", { width });
    assertEquals(board.connector("ab")?.style?.width, width);
  }
});

Deno.test("connector style: a line's colors are the palette, auto and hex codes", () => {
  for (const color of ["auto", "blue", "light_yellow", "#000000", "#ffffff"]) {
    assert(isLineColor(color), color);
  }
  for (const color of ["none", "purple", "#ABC", "Blue", "", null, 3, ...PROTOTYPE_WORDS]) {
    assert(!isLineColor(color), String(color));
  }
});

Deno.test("hostile: a style no line takes is refused by name and writes nothing", () => {
  const board = joined();
  // Out of range, not a number, a name no line takes, look-alikes and prototype words.
  const bad: unknown[] = [
    { color: "none" },
    { color: "purple" },
    { color: "red;}" },
    { color: "#ggg" },
    { color: "<script>" },
    { width: 0 },
    { width: 25 },
    { width: -0.5 },
    { width: Number.NaN },
    { width: Number.POSITIVE_INFINITY },
    { opacity: 2 },
    { stroke: "Dashed" },
    { startCap: "stealth​" },
    { endCap: "arrow ", width: 4 },
    { extra: 1 },
    "dashed",
    null,
    [],
    ...PROTOTYPE_WORDS.map((word) => ({ endCap: word })),
    JSON.parse('{"__proto__":{"width":4}}'),
  ];
  // Each refused by name, through a restyle and through a new connector alike.
  for (const style of bad) {
    const error = assertThrows(
      () => board.setConnectorStyle("ab", style),
      BoardError,
      undefined,
      JSON.stringify(style),
    );
    assertEquals(error.problem, "bad_style", JSON.stringify(style));
    assertThrows(
      () => board.addConnector("x", "a", "b", "", undefined, { style }),
      BoardError,
      undefined,
      JSON.stringify(style),
    );
  }
  assertEquals(board.connector("ab")?.style, undefined, "nothing half written");
  assertEquals(board.hasConnector("x"), false);
  assertThrows(() => board.setConnectorStyle("nope", { width: 2 }), BoardError, "no connector");
  assertEquals(Object.hasOwn(Object.prototype, "width"), false, "the prototype is untouched");
});

Deno.test("connector style: a field this build cannot read reads as its default and is kept", () => {
  const board = joined({ width: 6 });
  stored(board).set("style.endCap", "erd_one_or_many_newer");
  stored(board).set("style.color", "ultraviolet");
  stored(board).set("style.opacity", "half");
  board.commit();
  assertEquals(board.connector("ab")?.style, { width: 6 });
  assertEquals(stored(board).get("style.endCap"), "erd_one_or_many_newer", "left as it is");
  assertEquals(plainConnectorStyle({ width: 30, endCap: "none", stroke: 3 }), { endCap: "none" });
  assertEquals(plainConnectorStyle(null), {});
  assertEquals(plainConnectorStyle(["width"]), {});
  assertEquals(plainConnectorStyle(JSON.parse('{"__proto__":{"width":2}}')), {});
  assert(isPlainStyle(undefined) && isPlainStyle({}) && !isPlainStyle({ width: 2 }));
});

Deno.test("connector style: two replicas changing different fields at once keep both", () => {
  const first = joined();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.setConnectorStyle("ab", { width: 8 });
  first.commit();
  second.setConnectorStyle("ab", { color: "green", endCap: "none" });
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  const expected = { endCap: "none", width: 8, color: "green" } as const;
  assertEquals(first.connector("ab")?.style, expected);
  assertEquals(second.connector("ab")?.style, expected);
});

Deno.test("connector reverse: the ends swap with their anchors, free ends too", () => {
  const board = joined({ startCap: "none", endCap: "stealth" });
  board.reconnect("ab", "to", "b", { x: 0.5, y: 1 });
  board.reverseConnector("ab");
  const reversed = present(board.connector("ab"), "the connector");
  assertEquals(
    [reversed.from, reversed.fromAnchor, reversed.to, reversed.toAnchor],
    ["b", { x: 0.5, y: 1 }, "a", "right"],
  );
  assertEquals(reversed.style, { startCap: "none", endCap: "stealth" }, "the caps stay");
  // Reversed twice, it is as it was.
  board.reverseConnector("ab");
  assertEquals(board.connector("ab")?.from, "a");
  assertEquals(board.connector("ab")?.toAnchor, { x: 0.5, y: 1 });
  // A free end swaps as a point.
  board.reconnect("ab", "from", { x: -50, y: 20 });
  board.reverseConnector("ab");
  assertEquals(board.connector("ab")?.to, { x: -50, y: 20 });
  assertEquals(board.connector("ab")?.toAnchor, "auto");
  assertEquals(stored(board).get("toAnchor"), undefined, "a free end's anchor stores nothing");
  assertThrows(() => board.reverseConnector("nope"), BoardError, "no connector");
  for (const word of PROTOTYPE_WORDS) assertThrows(() => board.reverseConnector(word), BoardError);
});

Deno.test("connector style: a fragment and its copy keep the style", () => {
  const board = joined({ endCap: "none", stroke: "dashed", color: "#123456" });
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(made.ok);
  const style = { endCap: "none", stroke: "dashed", color: "#123456" } as const;
  assertEquals(made.fragment.connectors[0]?.style, style);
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
  assertEquals(connect.style, style);
  // A color no line takes is dropped, not the paste.
  const connectors = [{ ...made.fragment.connectors[0], style: { color: "ultraviolet" } }];
  const lenient = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, connectors })));
  assert(lenient.ok);
  assertEquals(lenient.fragment.connectors[0]?.style, {});
  // A cap no build lists is refused as invalid.
  const capped = [{ ...made.fragment.connectors[0], style: { endCap: "__proto__" } }];
  const refused = readFragment(
    JSON.parse(JSON.stringify({ ...made.fragment, connectors: capped })),
  );
  assertEquals(refused.ok ? "read" : refused.code, "invalid");
  // A plain connector carries no style.
  const plain = joined();
  const plainMade = fragmentOf(
    plainFragmentSource([...plain.blocks().values()], [...plain.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(plainMade.ok);
  assertEquals(Object.hasOwn(plainMade.fragment.connectors[0] ?? {}, "style"), false);
});

Deno.test("connector style: the history reads a connector's style", () => {
  const board = joined();
  board.setConnectorStyle("ab", { width: 10, color: "red" });
  board.commit("style ab");
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const changes: HistoryChange[] = [];
  while (!reader.done) changes.push(...reader.read(1_000));
  reader.free();
  const last = present(changes.at(-1), "the last change");
  assertEquals(last.connectors.get("ab")?.style, { width: 10, color: "red" });
});

Deno.test("connector style: JSON Canvas writes the caps, the color and the whole style", () => {
  const board = joined({ startCap: "diamond", endCap: "none", color: "blue", width: 4 });
  const file = JSON.parse(boardToJsonCanvas({
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  }));
  const [edge] = file.edges;
  assertEquals([edge.fromEnd, edge.toEnd], ["arrow", "none"], "every cap but none is an arrow");
  assert(/^#[0-9a-f]{6}$/.test(edge.color), "a palette color in its light value");
  assertEquals(edge.notoriousLine, {
    startCap: "diamond",
    endCap: "none",
    width: 4,
    color: "blue",
  });
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.connectors[0]?.style, edge.notoriousLine, "read back whole");
  // A plain line writes none of it.
  assertEquals(lineFields(undefined), {});
  assertEquals(lineFields({ color: "auto" }), { notoriousLine: { color: "auto" } });
  assertEquals(lineFields({ color: "#00ff00" })["color"], "#00ff00");
});

Deno.test("connector style: a JSON Canvas file from another tool reads its ends and colors", () => {
  const file = {
    nodes: [
      { id: "1", type: "text", text: "one", x: 0, y: 0, width: 100, height: 50 },
      { id: "2", type: "text", text: "two", x: 300, y: 0, width: 100, height: 50 },
    ],
    edges: [
      { id: "e1", fromNode: "1", toNode: "2", fromEnd: "arrow", toEnd: "none", color: "#FF0000" },
      { id: "e2", fromNode: "1", toNode: "2", color: "4" },
      { id: "e3", fromNode: "1", toNode: "2", color: "url(x)", fromEnd: "Arrow" },
      { id: "e4", fromNode: "1", toNode: "2", notoriousLine: { width: 99, endCap: "none" } },
    ],
  };
  const read = importJsonCanvas(JSON.stringify(file));
  assert(read.ok);
  assertEquals(read.connectors.map((connector) => connector.style), [
    { startCap: "stealth", endCap: "none", color: "#ff0000" },
    { color: "green" },
    undefined,
    { endCap: "none" },
  ]);
});

Deno.test("line shape: elbowed is stored, straight never is, and a shape no build lists reads straight", () => {
  const board = joined({ shape: "elbowed" });
  assertEquals(board.connector("ab")?.style, { shape: "elbowed" });
  assertEquals(stored(board).get("style.shape"), "elbowed");
  // Set straight, it is stored as no shape, as every line from before shapes is (#57).
  board.setConnectorStyle("ab", { shape: "straight" });
  assertEquals(stored(board).get("style.shape"), undefined);
  assertEquals(board.connector("ab")?.style, undefined);
  const straight = joined({ shape: "straight" });
  assertEquals(straight.connector("ab")?.style, undefined);
  // A shape a newer build writes reads straight and is kept.
  stored(board).set("style.shape", "spiral");
  assertEquals(board.connector("ab")?.style, undefined);
  assertEquals(stored(board).get("style.shape"), "spiral");
});

Deno.test("hostile: a line shape no build lists is refused by name and writes nothing", () => {
  const board = joined();
  for (const shape of [...PROTOTYPE_WORDS, "Elbowed", "elbowed ", "еlbowed", "", 1, {}]) {
    const error = assertThrows(
      () => board.setConnectorStyle("ab", { shape }),
      BoardError,
      undefined,
      String(shape),
    );
    assertEquals(error.problem, "bad_style", String(shape));
  }
  assertEquals(board.connector("ab")?.style, undefined, "nothing written");
});

Deno.test("line shape: a fragment, its copy and JSON Canvas keep the shape", () => {
  // The fragment and its copy.
  const board = joined({ shape: "elbowed" });
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(made.ok);
  assertEquals(made.fragment.connectors[0]?.style, { shape: "elbowed" });
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  const copied = copyOperations(read.fragment, {
    dx: 0,
    dy: 0,
    newId: (letter) => `${letter}1`,
    frameFor: () => null,
  });
  assert(copied.ok);
  const connect = copied.operations.find((operation) => operation.action === "connect");
  assert(connect?.action === "connect");
  assertEquals(connect.style, { shape: "elbowed" });
  // JSON Canvas, there and back.
  const file = JSON.parse(boardToJsonCanvas({
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  }));
  assertEquals(file.edges[0].notoriousLine, { shape: "elbowed" });
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.connectors[0]?.style, { shape: "elbowed" });
});

Deno.test("line flow: stored under its own key, a still flow never stored, null resets it (#514)", () => {
  const board = joined();
  board.setConnectorStyle("ab", { flow: "forward" });
  board.commit();
  assertEquals(stored(board).get("style.flow"), "forward");
  assertEquals(board.connector("ab")?.style, { flow: "forward" });
  // Another field set beside it leaves it alone, as each field is its own key.
  board.setConnectorStyle("ab", { width: 4 });
  board.commit();
  assertEquals(board.connector("ab")?.style, { flow: "forward", width: 4 });
  // Set still, or reset with null, it is not stored: the line reads as one from before flows.
  board.setConnectorStyle("ab", { flow: "none" });
  board.commit();
  assertEquals(stored(board).get("style.flow"), undefined);
  board.setConnectorStyle("ab", { flow: "backward" });
  board.setConnectorStyle("ab", { flow: null });
  board.commit();
  assertEquals(stored(board).get("style.flow"), undefined);
  assertEquals(board.connector("ab")?.style, { width: 4 });
});

Deno.test("hostile: a flow no build lists is refused by name and writes nothing (#514)", () => {
  const board = joined();
  for (const flow of [...PROTOTYPE_WORDS, "Forward", "forward ", "fоrward", "", 1, {}, true]) {
    const error = assertThrows(
      () => board.setConnectorStyle("ab", { flow }),
      BoardError,
      undefined,
      String(flow),
    );
    assertEquals(error.problem, "bad_style", String(flow));
  }
  assertEquals(board.connector("ab")?.style, undefined, "nothing written");
});

Deno.test("line flow: a field a newer build wrote reads as still, and JSON Canvas stays static (#514)", () => {
  const read = plainConnectorStyle({ flow: "sideways", width: 4 });
  assertEquals(read, { width: 4 });
  assertEquals(plainConnectorStyle({ flow: "forward" }), { flow: "forward" });
  // The export carries the field in `notoriousLine` only; no standard edge field moves.
  const fields = lineFields({ flow: "forward" });
  assertEquals(fields, { notoriousLine: { flow: "forward" } });
  assertEquals(plainConnectorStyle(fields["notoriousLine"]), { flow: "forward" });
});

Deno.test("line jumps: stored under their own key, off never stored, null resets them (#165)", () => {
  const board = joined();
  board.setConnectorStyle("ab", { jumps: "on" });
  board.commit();
  assertEquals(stored(board).get("style.jumps"), "on");
  assertEquals(board.connector("ab")?.style, { jumps: "on" });
  board.setConnectorStyle("ab", { width: 4 });
  board.commit();
  assertEquals(board.connector("ab")?.style, { jumps: "on", width: 4 });
  board.setConnectorStyle("ab", { jumps: "off" });
  board.commit();
  assertEquals(stored(board).get("style.jumps"), undefined);
  board.setConnectorStyle("ab", { jumps: "on" });
  board.setConnectorStyle("ab", { jumps: null });
  board.commit();
  assertEquals(stored(board).get("style.jumps"), undefined);
  assertEquals(board.connector("ab")?.style, { width: 4 });
});

Deno.test("hostile: a jumps value no build lists is refused by name and writes nothing (#165)", () => {
  const board = joined();
  for (const jumps of [...PROTOTYPE_WORDS, "On", "yes", "оn", "", 1, {}, true]) {
    const error = assertThrows(
      () => board.setConnectorStyle("ab", { jumps }),
      BoardError,
      undefined,
      String(jumps),
    );
    assertEquals(error.problem, "bad_style", String(jumps));
  }
  assertEquals(board.connector("ab")?.style, undefined, "nothing written");
  // A value a newer build wrote reads as off and the rest of the style is kept.
  assertEquals(plainConnectorStyle({ jumps: "sideways", width: 4 }), { width: 4 });
  assertEquals(plainConnectorStyle({ jumps: "on" }), { jumps: "on" });
});

Deno.test("line avoid: stored under its own key, off never stored, null resets it (#522)", () => {
  const board = joined();
  board.setConnectorStyle("ab", { avoid: "on" });
  board.commit();
  assertEquals(stored(board).get("style.avoid"), "on");
  assertEquals(board.connector("ab")?.style, { avoid: "on" });
  board.setConnectorStyle("ab", { width: 4 });
  board.commit();
  assertEquals(board.connector("ab")?.style, { avoid: "on", width: 4 });
  board.setConnectorStyle("ab", { avoid: "off" });
  board.commit();
  assertEquals(stored(board).get("style.avoid"), undefined);
  board.setConnectorStyle("ab", { avoid: "on" });
  board.setConnectorStyle("ab", { avoid: null });
  board.commit();
  assertEquals(stored(board).get("style.avoid"), undefined);
  assertEquals(board.connector("ab")?.style, { width: 4 });
});

Deno.test("hostile: an avoid value no build lists is refused by name and writes nothing (#522)", () => {
  const board = joined();
  for (const avoid of [...PROTOTYPE_WORDS, "On", "yes", "\u043en", "", 1, {}, true]) {
    const error = assertThrows(
      () => board.setConnectorStyle("ab", { avoid }),
      BoardError,
      undefined,
      String(avoid),
    );
    assertEquals(error.problem, "bad_style", String(avoid));
  }
  assertEquals(board.connector("ab")?.style, undefined, "nothing written");
  // A value a newer build wrote reads as off and the rest of the style is kept.
  assertEquals(plainConnectorStyle({ avoid: "sideways", width: 4 }), { width: 4 });
  assertEquals(plainConnectorStyle({ avoid: "on" }), { avoid: "on" });
});

Deno.test("line avoid: a JSON Canvas edge carries it in notoriousLine and reads it back (#522)", () => {
  assertEquals(plainConnectorStyle({ shape: "elbowed", avoid: "on" }), {
    shape: "elbowed",
    avoid: "on",
  });
});
