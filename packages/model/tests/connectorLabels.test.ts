/**
 * @module
 * Connector labels in the model (#67, ADR-0176): what the board stores, reads and refuses, each
 * label its own map so two replicas changing different labels or fields keep both, the one label
 * from before labels had places read at the middle and moved in by the first edit, hostile stored
 * entries read leniently, and a fragment, JSON Canvas and Markdown carrying them.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import type { ConnectorLabel } from "@notorious/protocol";
import {
  Board,
  BoardError,
  BoardHistoryReader,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  fragmentOf,
  type HistoryChange,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { copyOperations, plainFragmentSource } from "../fragment.ts";
import { loroOf } from "../src/crdt.ts";
import { CONNECTIONS_FILE } from "../src/exportMarkdown.ts";

/**
 * A board of two notes, "Plan" and "Book", and a connector between them with the labels given.
 */
function joined(labels?: unknown, label = ""): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100, title: "Plan" });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100, title: "Book" });
  board.addConnector("ab", "a", "b", label, undefined, labels === undefined ? {} : { labels });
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

/**
 * The refusal a board edit throws, by its problem.
 */
function refusal(run: () => unknown): string {
  const error = assertThrows(run, BoardError);
  return error.problem;
}

Deno.test("connector labels: added in order along the line, the first one's text as label", () => {
  const board = joined([
    { id: "late", text: "no", position: 0.8 },
    { id: "early", text: "yes", position: 0.2, orientation: "aligned" },
  ]);
  const connector = present(board.connector("ab"), "the connector");
  assertEquals(connector.labels, [
    { id: "early", text: "yes", position: 0.2, orientation: "aligned" },
    { id: "late", text: "no", position: 0.8 },
  ]);
  assertEquals(connector.label, "yes");
  assertEquals(joined().connector("ab")?.labels, undefined, "no labels read as none");
});

Deno.test("connector labels: a label string is one label at the middle", () => {
  const board = joined(undefined, "then");
  assertEquals(board.connector("ab")?.labels, [{ id: "label", text: "then", position: 0.5 }]);
  assertEquals(
    refusal(() => joined([{ id: "x", text: "y", position: 0 }], "then")),
    "bad_connector",
  );
});

Deno.test("connector labels: set a field at a time, horizontal and empty stored as none", () => {
  const board = joined();
  board.setConnectorLabel("ab", "l1", { text: "yes" });
  assertEquals(board.connector("ab")?.labels, [{ id: "l1", text: "yes", position: 0.5 }]);
  board.setConnectorLabel("ab", "l1", { position: 0.25, orientation: "aligned" });
  board.setConnectorLabel("ab", "l1", { text: "yes\nplease" });
  assertEquals(board.connector("ab")?.labels, [
    { id: "l1", text: "yes\nplease", position: 0.25, orientation: "aligned" },
  ]);
  board.setConnectorLabel("ab", "l1", { orientation: "horizontal" });
  const label = stored(board).get("labels");
  assert(label instanceof LoroMap);
  const entry = label.get("l1");
  assert(entry instanceof LoroMap);
  assertEquals(entry.get("orientation"), undefined, "horizontal is stored as none");
  board.setConnectorLabel("ab", "l1", { text: "" });
  assertEquals(board.connector("ab")?.labels, undefined);
  assertEquals(board.connector("ab")?.label, "");
});

Deno.test("connector labels: 500 characters are taken, 501 refused; script-shaped and right-to-left kept as typed", () => {
  const board = joined();
  board.setConnectorLabel("ab", "long", { text: "x".repeat(500) });
  assertEquals(board.connector("ab")?.labels?.[0]?.text.length, 500);
  assertEquals(
    refusal(() => board.setConnectorLabel("ab", "long", { text: "x".repeat(501) })),
    "bad_text",
  );
  for (const text of ['<img src=x onerror="alert(1)">', "‮evil", "שלום"]) {
    board.setConnectorLabel("ab", "kept", { text });
    assertEquals(board.connector("ab")?.labels?.find((each) => each.id === "kept")?.text, text);
  }
});

Deno.test("hostile: a label the board cannot take is refused by name and writes nothing", () => {
  const board = joined([{ id: "l1", text: "yes", position: 0.5 }]);
  const before = board.connector("ab");
  assertEquals(refusal(() => board.setConnectorLabel("nope", "l1", { text: "x" })), "missing");
  assertEquals(refusal(() => board.setConnectorLabel("ab", "gone", { text: "" })), "missing");
  assertEquals(
    refusal(() => board.setConnectorLabel("ab", "new", { position: 0.3 })),
    "bad_connector",
  );
  assertEquals(refusal(() => board.setConnectorLabel("ab", "l1", { text: "a\uD800" })), "bad_text");
  assertEquals(refusal(() => board.setConnectorLabel("ab", "l1", { text: 5 })), "bad_text");
  for (const position of [Number.NaN, -0.1, 1.5, Number.POSITIVE_INFINITY, "0.5"]) {
    assertEquals(refusal(() => board.setConnectorLabel("ab", "l1", { position })), "bad_number");
  }
  for (const orientation of ["Aligned", "vertical", "", "__proto__"]) {
    assertEquals(
      refusal(() => board.setConnectorLabel("ab", "l1", { orientation })),
      "bad_connector",
    );
  }
  for (const id of ["", "a b", "x".repeat(65), "ⅼ1"]) {
    assertEquals(refusal(() => board.setConnectorLabel("ab", id, { text: "x" })), "bad_id");
  }
  assertEquals(board.connector("ab"), before, "nothing half written");
  // A prototype word is an ordinary id.
  for (const id of PROTOTYPE_WORDS) board.setConnectorLabel("ab", id, { text: id });
  assertEquals(board.connector("ab")?.labels?.length, 1 + PROTOTYPE_WORDS.length);
  assertEquals(Object.hasOwn(Object.prototype, "text"), false);
});

Deno.test("connector labels: at most 20 on a line; a 21st is refused; an add with an id twice too", () => {
  const board = joined();
  for (let at = 1; at <= 20; at++) {
    board.setConnectorLabel("ab", `l${at}`, { text: `${at}`, position: at / 21 });
  }
  assertEquals(
    refusal(() => board.setConnectorLabel("ab", "l21", { text: "21" })),
    "bad_connector",
  );
  assertEquals(board.connector("ab")?.labels?.length, 20);
  const twice = [{ id: "x", text: "a", position: 0 }, { id: "x", text: "b", position: 1 }];
  assertEquals(refusal(() => joined(twice)), "bad_connector");
  const many = Array.from({ length: 21 }, (_, at) => ({ id: `m${at}`, text: "m", position: 0 }));
  assertEquals(refusal(() => joined(many)), "bad_connector");
});

Deno.test("connector labels: the label from before places is moved in by the first edit, never back", () => {
  const board = joined();
  stored(board).set("label", "old");
  board.commit();
  assertEquals(board.connector("ab")?.labels, [{ id: "label", text: "old", position: 0.5 }]);
  board.setConnectorLabel("ab", "l1", { text: "new", position: 0.9 });
  assertEquals(stored(board).get("label"), undefined, "the old string is cleared");
  assertEquals(board.connector("ab")?.labels?.map((each) => each.id), ["label", "l1"]);
  board.setConnectorLabel("ab", "label", { text: "" });
  board.setConnectorLabel("ab", "l1", { text: "" });
  assertEquals(board.connector("ab")?.labels, undefined, "removed, it does not come back");
});

Deno.test("hostile: stored labels this build cannot read are left out or read leniently", () => {
  // Entries written straight into the document, as a hostile or newer build might write them.
  const board = joined();
  const labels = stored(board).setContainer("labels", new LoroMap());
  const put = (id: string, fields: Record<string, unknown>) => {
    const entry = labels.setContainer(id, new LoroMap());
    for (const [key, value] of Object.entries(fields)) {
      if (typeof value === "string" || typeof value === "number") entry.set(key, value);
    }
  };
  put("bad id!", { text: "x", position: 0.5 });
  put("notext", { text: 7, position: 0.5 });
  put("empty", { text: "", position: 0.5 });
  put("far", { text: "far", position: 9 });
  put("nan", { text: "nan", position: Number.NaN });
  put("long", { text: "y".repeat(600), position: 0.1 });
  put("turned", { text: "t", position: 0.2, orientation: "sideways" });
  for (let at = 0; at < 25; at++) put(`many${at}`, { text: "m", position: 1 });
  board.commit();
  const read = present(board.connector("ab")?.labels, "labels");
  assertEquals(read.length, 20, "at most 20 read");
  assertEquals(read[0], { id: "long", text: "y".repeat(500), position: 0.1 });
  assertEquals(read[1], { id: "turned", text: "t", position: 0.2 });
  assertEquals(read.filter((each) => each.id === "far" || each.id === "nan").length, 2);
  assert(read.every((each) => each.position >= 0 && each.position <= 1));
  assert(!read.some((each) => ["bad id!", "notext", "empty"].includes(each.id)));
});

Deno.test("connector labels: two replicas changing different labels, or one label's fields, keep both", () => {
  const first = joined([{ id: "l1", text: "yes", position: 0.5 }]);
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.setConnectorLabel("ab", "l1", { text: "sure" });
  second.setConnectorLabel("ab", "l1", { position: 0.75 });
  second.setConnectorLabel("ab", "l2", { text: "no", position: 0.1 });
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  const expected = [
    { id: "l2", text: "no", position: 0.1 },
    { id: "l1", text: "sure", position: 0.75 },
  ];
  assertEquals(first.connector("ab")?.labels, expected);
  assertEquals(second.connector("ab")?.labels, expected);
});

Deno.test("connector labels: the history reads them", () => {
  const board = joined();
  board.setConnectorLabel("ab", "l1", { text: "yes", position: 0.3 });
  board.commit("label");
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const changes: HistoryChange[] = [];
  while (!reader.done) changes.push(...reader.read(1_000));
  reader.free();
  const connector = present(changes.at(-1)?.connectors.get("ab"), "the connector then");
  assertEquals(connector.labels, [{ id: "l1", text: "yes", position: 0.3 }]);
  assertEquals(connector.label, "yes");
});

Deno.test("connector labels: a fragment and its copy keep them; an older fragment's label stands", () => {
  const labels: ConnectorLabel[] = [
    { id: "l1", text: "yes", position: 0.3, orientation: "aligned" },
    { id: "l2", text: "no", position: 0.7 },
  ];
  const board = joined(labels);
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(made.ok);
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
  assertEquals(connect.labels, labels);
  assertEquals(connect.label, undefined, "never both");
  // A fragment from before places carries its one label as a string.
  const { labels: _labels, ...older } = made.fragment.connectors[0] ?? { label: "" };
  const old = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, connectors: [older] })));
  assert(old.ok);
  const pasted = copyOperations(old.fragment, {
    dx: 0,
    dy: 0,
    newId: (letter) => `${letter}2`,
    frameFor: () => null,
  });
  assert(pasted.ok);
  const plain = pasted.operations.find((operation) => operation.action === "connect");
  assert(plain?.action === "connect");
  assertEquals([plain.label, plain.labels], ["yes", undefined]);
});

Deno.test("connector labels: JSON Canvas writes the first as label and all in notoriousLabels", () => {
  const board = joined([
    { id: "l1", text: "yes", position: 0.3 },
    { id: "l2", text: "no", position: 0.7, orientation: "aligned" },
  ]);
  const file = JSON.parse(boardToJsonCanvas({
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  }));
  const [edge] = file.edges;
  assertEquals(edge.label, "yes");
  assertEquals(edge.notoriousLabels.length, 2);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.connectors[0]?.labels, board.connector("ab")?.labels);
  // One label at the middle is a plain JSON Canvas label.
  const plain = joined(undefined, "then");
  const plainFile = JSON.parse(boardToJsonCanvas({
    name: "Board",
    blocks: [...plain.blocks().values()],
    connectors: [...plain.connectors().values()],
    results: new Map(),
  }));
  assertEquals([plainFile.edges[0].label, plainFile.edges[0].notoriousLabels], ["then", undefined]);
  // Labels another tool or a hand wrote wrong leave the plain label.
  const broken = { ...file, edges: [{ ...edge, notoriousLabels: [{ id: "x" }] }] };
  const fallback = importJsonCanvas(JSON.stringify(broken));
  assert(fallback.ok);
  assertEquals([fallback.connectors[0]?.label, fallback.connectors[0]?.labels], ["yes", undefined]);
});

Deno.test("connector labels: Markdown lists each labeled connection by its ends", () => {
  const board = joined([
    { id: "l1", text: "yes\nplease", position: 0.3 },
    { id: "l2", text: "no", position: 0.7 },
  ]);
  const files = boardToMarkdown({
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  });
  const connections = files.find((file) => file.name === `${CONNECTIONS_FILE}.md`);
  assertEquals(connections?.text, "# Connections\n\n- Plan → Book: yes please; no\n");
  const none = boardToMarkdown({
    name: "Board",
    blocks: [...joined().blocks().values()],
    connectors: [...joined().connectors().values()],
    results: new Map(),
  });
  assert(!none.some((file) => file.name.startsWith(CONNECTIONS_FILE)), "no file without labels");
});
