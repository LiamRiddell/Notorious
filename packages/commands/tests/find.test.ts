/**
 * @module
 * Find on the board (#210), the parts both the find bar and `board.find` share: the filters and
 * the kinds they search, the query as it is read, the reading order of the matches, the blocks a
 * hidden frame holds, and the answer `board.find` makes from a read of the board and the ids the
 * index found. Hostile queries, loops in the holders and blocks named like inherited properties
 * are attacked here too.
 */
import "./tableStandIn.ts";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { BlocksMessage } from "@notorious/protocol";
import {
  createRegistry,
  FIND_FILTERS,
  FIND_INPUT,
  findAnswer,
  findKinds,
  findQuery,
  findSearch,
  foundMatches,
  hiddenIds,
  InputError,
  isFindFilter,
  matchOrder,
  MAX_FIND_QUERY,
  ROW_TOLERANCE,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A block as a read answers it, at a place.
 */
function block(
  id: string,
  x: number,
  y: number,
  more: { kind?: "note" | "sticky" | "frame" | "table"; parent?: string | null; hidden?: boolean } =
    {},
): BlocksMessage["blocks"][number] {
  return {
    id,
    kind: more.kind ?? "note",
    x,
    y,
    w: 300,
    h: 200,
    title: "",
    text: "",
    parent: more.parent ?? null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
    ...(more.hidden === true ? { contentHidden: true } : {}),
  };
}

/**
 * A reply to a read of the whole board.
 */
function replyOf(
  blocks: BlocksMessage["blocks"],
  connectors: BlocksMessage["connectors"] = [],
): BlocksMessage {
  return { type: "blocks", id: 1, board: BOARD, seq: 3, blocks, connectors };
}

Deno.test("find filters: each names the kinds it searches, and All content names none", () => {
  assertEquals(findKinds([]), null);
  assertEquals(findKinds(["all"]), null);
  assertEquals(findKinds(["all", "notes"]), null, "All content wins over a narrower choice");
  assertEquals(findKinds(["notes"]), ["note", "textBlock"]);
  assertEquals(findKinds(["stickies", "frames"]), ["sticky", "frame"]);
  assertEquals(findKinds(["connectors"]), ["connector"]);
  assertEquals(findKinds(["tables"]), ["table"], "a table is found by its own filter (#1252)");
  assertEquals(findKinds(["links", "images", "shapes"]), ["boardLink", "image", "shape"]);
  assertEquals(findKinds(["notes", "notes"]), ["note", "textBlock"], "a repeat adds nothing");
  for (const filter of FIND_FILTERS) assert(isFindFilter(filter));
});

Deno.test("find filters: a name from outside is a filter only when it is one of the list", () => {
  for (const word of [...PROTOTYPE_WORDS, "All", "comments", "table", "", " notes"]) {
    assertFalse(isFindFilter(word), word);
  }
  for (const value of [undefined, null, 1, {}, [], ["notes"]]) assertFalse(isFindFilter(value));
});

Deno.test("find query: plain text, cut at 256 characters, spaces alone read as nothing", () => {
  assertEquals(findQuery("budget"), "budget");
  assertEquals(findQuery("  budget  "), "  budget  ", "inner and outer spaces are the field's");
  assertEquals(findQuery(""), "");
  assertEquals(findQuery("   "), "");
  assertEquals(findQuery("\t\r\n"), "");
  assertEquals(findQuery("x".repeat(10_000)).length, MAX_FIND_QUERY);
  assertEquals(findQuery(undefined), "");
  assertEquals(findQuery(null), "");
  assertEquals(findQuery(5), "");
  assertEquals(findQuery({}), "");
});

Deno.test("find query: a cut never leaves half a character, and a broken one is replaced", () => {
  // 300 emoji are 600 code units: the cut counts characters, so none is split.
  const cut = findQuery("\u{1F600}".repeat(300));
  assertEquals([...cut].length, MAX_FIND_QUERY);
  assertEquals(cut, cut.toWellFormed());
  assertEquals(findQuery("a\uD800b"), "a�b");
});

Deno.test("find query: regex shapes, markup, direction overrides and look-alikes stay text", () => {
  for (const text of [".*", "(a+)+$", "[", "\\", "a|b", "^$", "<script>alert(1)</script>"]) {
    assertEquals(findQuery(text), text);
  }
  assertEquals(findQuery("‮evil.txt"), "‮evil.txt", "kept as typed: the index drops it");
  assertEquals(findQuery("аdmin"), "аdmin", "Cyrillic a is not Latin a");
  for (const text of TEXT_EDGES) assert(typeof findQuery(text) === "string");
});

Deno.test("find search: board.find asks the index for the query and the kinds of its filters", () => {
  assertEquals(findSearch({ query: "budget" }), { query: "budget", kinds: null });
  assertEquals(findSearch({ query: "budget", types: ["notes"] }), {
    query: "budget",
    kinds: ["note", "textBlock"],
  });
  assertEquals(findSearch({ query: "   " }), { query: "", kinds: null });
});

Deno.test("find input: the query is required and bounded, the filters are the list's", () => {
  // Valid input reads back as given; each invalid shape is refused by name.
  assertEquals(FIND_INPUT.read({ query: "a" }, "input"), { query: "a" });
  assertEquals(FIND_INPUT.read({ query: "a", types: ["notes", "frames"] }, "input").types, [
    "notes",
    "frames",
  ]);
  const refused: unknown[] = [
    undefined,
    null,
    {},
    { query: 1 },
    { query: "a".repeat(MAX_FIND_QUERY + 1) },
    { query: "a", types: ["comments"] },
    { query: "a", types: ["notes", "notes"] },
    { query: "a", types: "notes" },
    { query: "a", extra: 1 },
    ...PROTOTYPE_WORDS.map((word) => ({ query: "a", types: [word] })),
    ...NUMERIC_EDGES.map((number) => ({ query: number })),
  ];
  for (const input of refused) {
    assertThrows(
      () => FIND_INPUT.read(input, "input"),
      InputError,
      undefined,
      JSON.stringify(input),
    );
  }
});

Deno.test("matchOrder: top to bottom by row, left to right inside a row", () => {
  const items = [
    { id: "d", x: 500, y: 300 },
    { id: "b", x: 400, y: 0 },
    { id: "a", x: 0, y: 0 },
    { id: "c", x: 100, y: 300 },
  ];
  assertEquals(matchOrder(items).map((item) => item.id), ["a", "b", "c", "d"]);
});

Deno.test("matchOrder: tops within 20 units of a row's first block are one row", () => {
  const items = [
    { id: "right", x: 400, y: 0 },
    { id: "left", x: 0, y: ROW_TOLERANCE },
    { id: "next", x: 0, y: ROW_TOLERANCE + 1 },
  ];
  // right and left are one row (20 apart); next starts the following row (21 below right's top).
  assertEquals(matchOrder(items).map((item) => item.id), ["left", "right", "next"]);
});

Deno.test("matchOrder: a row is measured from its first block, not chained along", () => {
  const items = [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 100, y: 15 },
    { id: "c", x: 50, y: 30 },
  ];
  // c is 30 below a, so it starts a row of its own even though it is 15 below b.
  assertEquals(matchOrder(items).map((item) => item.id), ["a", "b", "c"]);
});

Deno.test("matchOrder: equal places keep id order, and the order does not depend on the input's", () => {
  const items = [{ id: "z", x: 0, y: 0 }, { id: "a", x: 0, y: 0 }, { id: "m", x: 0, y: 0 }];
  const expected = ["a", "m", "z"];
  assertEquals(matchOrder(items).map((item) => item.id), expected);
  assertEquals(matchOrder([...items].reverse()).map((item) => item.id), expected);
});

Deno.test("matchOrder: negatives, negative zero and huge places sort; unplaced items go last", () => {
  const items = [
    { id: "huge", x: Number.MAX_SAFE_INTEGER, y: 0 },
    { id: "negative", x: -500, y: -0 },
    { id: "nan", x: Number.NaN, y: 0 },
    { id: "infinite", x: 0, y: Number.POSITIVE_INFINITY },
    { id: "zero", x: 0, y: 0 },
  ];
  assertEquals(matchOrder(items).map((item) => item.id), [
    "negative",
    "zero",
    "huge",
    "infinite",
    "nan",
  ]);
  assertEquals(matchOrder([]), []);
});

Deno.test("matchOrder: a thousand items are ordered, none lost or repeated", () => {
  const items = Array.from({ length: 1_000 }, (_, at) => ({
    id: `b${at}`,
    x: (at * 7919) % 3_000,
    y: (at * 104_729) % 5_000,
  }));
  const ordered = matchOrder(items);
  assertEquals(ordered.length, 1_000);
  assertEquals(new Set(ordered.map((item) => item.id)).size, 1_000);
});

Deno.test("hiddenIds: the blocks a hiding frame holds at any depth", () => {
  const holders = new Map<string, string | null>([
    ["frame", null],
    ["inner", "frame"],
    ["deep", "inner"],
    ["other", null],
    ["beside", "other"],
  ]);
  assertEquals([...hiddenIds(holders, new Set(["frame"]))].sort(), ["deep", "inner"]);
  assertEquals([...hiddenIds(holders, new Set(["inner"]))], ["deep"]);
  assertEquals([...hiddenIds(holders, new Set())], []);
});

Deno.test("hiddenIds: a loop of holders ends, and a hiding frame is not inside itself", () => {
  const loop = new Map<string, string | null>([["a", "b"], ["b", "a"], ["c", "a"]]);
  assertEquals([...hiddenIds(loop, new Set(["a"]))].sort(), ["b", "c"]);
  assertEquals([...hiddenIds(loop, new Set(["z"]))], []);
  const self = new Map<string, string | null>([["a", "a"]]);
  assertEquals([...hiddenIds(self, new Set(["a"]))], []);
});

Deno.test("hiddenIds: ids named like inherited properties are ordinary ids", async () => {
  await expectPrototypeUntouched(() => {
    const holders = new Map<string, string | null>(PROTOTYPE_WORDS.map((word) => [word, null]));
    holders.set("child", "constructor");
    assertEquals([...hiddenIds(holders, new Set(["constructor"]))], ["child"]);
    assertEquals([...hiddenIds(holders, new Set(PROTOTYPE_WORDS))], ["child"]);
  });
});

Deno.test("foundMatches: hits in reading order with their kind, and a hit the board lost is left out", () => {
  const reply = replyOf([
    block("low", 0, 800),
    block("right", 600, 0, { kind: "sticky" }),
    block("left", 0, 0),
  ]);
  assertEquals(foundMatches(["low", "right", "left", "gone"], reply), [
    { id: "left", kind: "note", inHiddenFrame: false },
    { id: "right", kind: "sticky", inHiddenFrame: false },
    { id: "low", kind: "note", inHiddenFrame: false },
  ]);
});

Deno.test("foundMatches: a table found by a word in a cell is a match like any block, in reading order (#1480)", () => {
  const reply = replyOf([
    block("grid", 400, 0, { kind: "table" }),
    block("before", 0, 0),
    block("later", 0, 900, { kind: "table" }),
  ]);
  assertEquals(foundMatches(["later", "grid", "before"], reply), [
    { id: "before", kind: "note", inHiddenFrame: false },
    { id: "grid", kind: "table", inHiddenFrame: false },
    { id: "later", kind: "table", inHiddenFrame: false },
  ]);
});

Deno.test("foundMatches: a block inside a frame that hides its contents says so, and is still found", () => {
  const reply = replyOf([
    block("frame", 0, 0, { kind: "frame", hidden: true }),
    block("inside", 10, 10, { parent: "frame" }),
    block("outside", 900, 0),
  ]);
  const found = foundMatches(["inside", "outside", "frame"], reply);
  assertEquals(found.map((match) => [match.id, match.inHiddenFrame]), [
    ["frame", false],
    ["inside", true],
    ["outside", false],
  ]);
});

Deno.test("foundMatches: a connector sits where its ends do; free ends and lost blocks are handled", () => {
  const reply = replyOf([block("a", 500, 500), block("b", 800, 100)], [
    { id: "l1", from: "a", to: "b", label: "", z: "", fromAnchor: "auto", toAnchor: "auto" },
    {
      id: "l2",
      from: { x: 10, y: 10 },
      to: { x: 50, y: 60 },
      label: "",
      z: "",
      fromAnchor: "auto",
      toAnchor: "auto",
    },
    {
      id: "l3",
      from: "lost",
      to: "alsolost",
      label: "",
      z: "",
      fromAnchor: "auto",
      toAnchor: "auto",
    },
  ]);
  const found = foundMatches(["a", "b", "l1", "l2", "l3"], reply);
  // l2 (10, 10) first, then l1 at (500, 100) with b at (800, 100): same row, so by x; l3 has no
  // place and goes last.
  assertEquals(found.map((match) => match.id), ["l2", "l1", "b", "a", "l3"]);
  assertEquals(found.find((match) => match.id === "l1")?.kind, "connector");
});

Deno.test("findAnswer: the ids in order, how many matched, and the matches with their frames", () => {
  const reply = replyOf([block("b", 300, 0), block("a", 0, 0)]);
  const answer = findAnswer({ ids: ["b", "a"], total: 2 }, reply);
  assert(answer.ok);
  assertEquals(answer.value, {
    ids: ["a", "b"],
    total: 2,
    indexing: false,
    matches: [
      { id: "a", kind: "note", inHiddenFrame: false },
      { id: "b", kind: "note", inHiddenFrame: false },
    ],
  });
});

Deno.test("findAnswer: the total is the index's when the best only came back, and indexing is said", () => {
  const reply = replyOf([block("a", 0, 0)]);
  const answer = findAnswer({ ids: ["a"], total: 5_000, reading: 2 }, reply);
  assert(answer.ok);
  assertEquals(answer.value["total"], 5_000);
  assertEquals(answer.value["indexing"], true);
  // A total below what came back is never reported: the matches are real.
  const low = findAnswer({ ids: ["a"], total: 0 }, reply);
  assert(low.ok);
  assertEquals(low.value["total"], 1);
});

Deno.test("findAnswer: no hits, and none given, answer nothing", () => {
  const reply = replyOf([block("a", 0, 0)]);
  for (const hits of [{ ids: [], total: 0 }, undefined]) {
    const answer = findAnswer(hits, reply);
    assert(answer.ok);
    assertEquals(answer.value["ids"], []);
    assertEquals(answer.value["total"], 0);
  }
  const empty = findAnswer({ ids: ["a"], total: 1 }, replyOf([]));
  assert(empty.ok);
  assertEquals(empty.value["ids"], [], "an empty board has nothing to find");
});

Deno.test("findAnswer: ids named like inherited properties are ordinary ids", async () => {
  await expectPrototypeUntouched(() => {
    const reply = replyOf(PROTOTYPE_WORDS.map((word, at) => block(word, at * 400, 0)));
    const answer = findAnswer({ ids: [...PROTOTYPE_WORDS].reverse(), total: 9 }, reply);
    assert(answer.ok);
    assertEquals(answer.value["ids"], PROTOTYPE_WORDS);
  });
});

Deno.test("board.find: a read-only request command that reads the whole board and asks the index", () => {
  const command = createRegistry().get("board.find");
  assert(command?.kind === "request");
  assertEquals(command.effect, "read");
  const input = command.input.read({ query: "budget", types: ["notes"] }, "input");
  assertEquals(command.request(input), { type: "read", blocks: null });
  assertEquals(command.search?.(input), { query: "budget", kinds: ["note", "textBlock"] });
  const reply = replyOf([block("a", 0, 0)]);
  const answer = command.answer?.(input, reply, { board: () => undefined }, {
    ids: ["a"],
    total: 1,
  });
  assert(answer?.ok);
  assertEquals(answer.value["ids"], ["a"]);
});

Deno.test("foundMatches: a hit inside a collapsed frame, at any depth, is in a hidden frame (#3511)", () => {
  const collapsedFrame = { ...block("f", 0, 0, { kind: "frame" }), collapsed: true };
  const reply = replyOf([
    collapsedFrame,
    block("in", 10, 10, { parent: "f" }),
    block("deep", 20, 20, { parent: "in" }),
    block("out", 900, 0),
  ]);
  const found = foundMatches(["in", "deep", "out"], reply);
  assertEquals(found.map((match) => [match.id, match.inHiddenFrame]), [
    ["in", true],
    ["deep", true],
    ["out", false],
  ]);
});

Deno.test("foundMatches: an open frame hides nothing and a collapsed frame loop ends", () => {
  const open = replyOf([block("f", 0, 0, { kind: "frame" }), block("in", 10, 10, { parent: "f" })]);
  assertEquals(foundMatches(["in"], open)[0]?.inHiddenFrame, false);
  const loop = replyOf([
    { ...block("a", 0, 0, { kind: "frame", parent: "b" }), collapsed: true },
    { ...block("b", 0, 0, { kind: "frame", parent: "a" }), collapsed: true },
  ]);
  assertEquals(foundMatches(["a", "b"], loop).length, 2);
});
