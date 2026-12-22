import { assert, assertEquals } from "@std/assert";
import { FIELDS, NEW_BLOCK } from "@notorious/commands";
import { importJsonCanvas, MAX_IMPORT_BYTES } from "@notorious/model/import";
import { fieldsOf, optional, read } from "@notorious/validation";
import {
  importCalls,
  importSummary,
  readableSize,
  readImport,
  sizeRefusal,
} from "../src/importBoard.ts";

/**
 * Ids in the form the board takes.
 */
function counter(prefix: string): () => string {
  let next = 0;
  return () => `${prefix}${String(next++).padStart(12, "0")}`;
}

const CANVAS = JSON.stringify({
  nodes: [
    { id: "g", type: "group", label: "Week one", x: 0, y: 0, width: 800, height: 600 },
    {
      id: "a",
      type: "text",
      text: "# Budget\n\nrent = 1200",
      x: 40,
      y: 60,
      width: 320,
      height: 180,
    },
    { id: "b", type: "text", text: "Loose", x: 1000, y: 0, width: 320, height: 180 },
  ],
  edges: [{ id: "e", fromNode: "a", toNode: "b" }],
});

/**
 * The two ends of a connector an import draws, read through the board's block field.
 */
const LINK = fieldsOf({ from: FIELDS.block, to: FIELDS.block });

/**
 * A connector's call, each end a block or a free end's point (ADR-0089).
 */
const FREE_LINK = fieldsOf({
  from: FIELDS.end,
  to: FIELDS.end,
  fromAnchor: optional(FIELDS.anchor),
  toAnchor: optional(FIELDS.anchor),
});

Deno.test("readImport: one .canvas file as JSON Canvas, Markdown files as notes, anything else refused", () => {
  assert(readImport([{ name: "Trip.canvas", text: CANVAS }]).ok);
  assert(readImport([{ name: "TRIP.CANVAS", text: CANVAS }]).ok, "the extension in any case");
  assert(readImport([{ name: "a.md", text: "x" }, { name: "b.TXT", text: "y" }]).ok);
  for (
    const files of [
      [],
      [{ name: "picture.png", text: "x" }],
      [{ name: "a.canvas", text: CANVAS }, { name: "b.canvas", text: CANVAS }],
      [{ name: "a.canvas", text: CANVAS }, { name: "b.md", text: "x" }],
      [{ name: "__proto__", text: "x" }],
    ]
  ) {
    assertEquals(readImport(files).ok, false, JSON.stringify(files.map((file) => file.name)));
  }
});

Deno.test("sizeRefusal: over 100 MB is refused, naming the size; at the limit is allowed", () => {
  assertEquals(sizeRefusal([MAX_IMPORT_BYTES]), null);
  assertEquals(sizeRefusal([]), null);
  assertEquals(sizeRefusal([300 * 1024 * 1024]), {
    title: "This file is 300 MB; the limit for one import is 100 MB.",
    description: "Nothing was imported.",
  });
  assertEquals(
    sizeRefusal([60 * 1024 * 1024, 60 * 1024 * 1024])?.title.startsWith("These files"),
    true,
  );
  assertEquals(readableSize(2048), "2 KB");
  assertEquals(readableSize(12), "12 bytes");
});

Deno.test("importCalls: placed around the middle of the view, frames first, connectors last", () => {
  const result = importJsonCanvas(CANVAS);
  assert(result.ok);
  const { calls, ids } = importCalls(result, { x: 5000, y: -200 }, counter("b"), counter("c"));
  assertEquals(ids.length, 3);
  assertEquals(calls.map((call) => call.command), [
    "board.block.add",
    "board.block.add",
    "board.block.add",
    "board.connector.add",
  ]);
  // Each block and the connector read through the commands' own models, as the board reads them.
  const added = calls.slice(0, 3).map((call) => read(NEW_BLOCK, call.input["block"]));
  const left = Math.min(...added.map((item) => item.x));
  const right = Math.max(...added.map((item) => item.x + item.w));
  assert(Math.abs((left + right) / 2 - 5000) <= 1, "centered on the view");
  const budget = added.find((item) => item.title === "Budget");
  assertEquals(budget?.parent, ids[0], "inside the frame added first");
  const link = read(LINK, calls[3]?.input);
  assert(ids.includes(link.from) && ids.includes(link.to));
});

Deno.test("importCalls: a block exported locked is locked again, one call each, after the adds", () => {
  const locked = JSON.stringify({
    nodes: [
      { id: "a", type: "text", text: "A", x: 0, y: 0, notoriousLocked: true },
      { id: "b", type: "text", text: "B", x: 400, y: 0 },
      {
        id: "c",
        type: "group",
        label: "C",
        x: 0,
        y: 400,
        width: 600,
        height: 600,
        notoriousLocked: true,
      },
    ],
    edges: [],
  });
  const result = importJsonCanvas(locked);
  assert(result.ok);
  const { calls, ids } = importCalls(result, { x: 0, y: 0 }, counter("b"), counter("c"));
  assertEquals(calls.map((call) => call.command), [
    "board.block.add",
    "board.block.add",
    "board.block.add",
    "board.block.lock",
    "board.block.lock",
  ]);
  // The frame comes first, so its lock call is the first; each names one new block.
  assertEquals(calls.slice(3).map((call) => call.input["ids"]), [[ids[0]], [ids[1]]]);
});

Deno.test("importCalls: a line exported locked is locked again right after it is drawn (#1099)", () => {
  const text = JSON.stringify({
    nodes: [
      { id: "a", type: "text", text: "A", x: 0, y: 0 },
      { id: "b", type: "text", text: "B", x: 400, y: 0 },
    ],
    edges: [
      { id: "e1", fromNode: "a", toNode: "b", notoriousLocked: true },
      { id: "e2", fromNode: "b", toNode: "a" },
      // Anything but the boolean true locks nothing.
      { id: "e3", fromNode: "a", toNode: "b", notoriousLocked: "true" },
    ],
  });
  const result = importJsonCanvas(text);
  assert(result.ok);
  const { calls, runs } = importCalls(result, { x: 0, y: 0 }, counter("b"), counter("c"));
  assertEquals(calls.map((call) => call.command), [
    "board.block.add",
    "board.block.add",
    "board.connector.add",
    "board.connector.add",
    "board.connector.add",
    "board.block.lock",
  ]);
  const first = calls[2]?.input["id"];
  assertEquals(calls[5]?.input["ids"], [first]);
  // The lock is a run after the one that draws the line, which a command can name only then.
  const drawn = runs.findIndex((run) => run.some((call) => call.command === "board.connector.add"));
  const locking = runs.findIndex((run) => run.some((call) => call.command === "board.block.lock"));
  assert(locking > drawn);
});

Deno.test("importSummary: notes from Markdown, cards from a canvas", () => {
  const notes = readImport([{ name: "a.md", text: "x" }, { name: "b.md", text: "y" }]);
  assert(notes.ok);
  assertEquals(importSummary(notes, "Markdown"), "Imported 2 notes from Markdown");
  const cards = importJsonCanvas(CANVAS);
  assert(cards.ok);
  assertEquals(importSummary(cards, "JSON Canvas"), "Imported 3 cards from JSON Canvas");
});

Deno.test("the page never loads the vault's CRDT: the app imports the model's parsers alone", async () => {
  // The model's main entry starts Loro's WebAssembly, which the page's content policy refuses,
  // so the page reaches the model only through its pure entry points.
  const folder = new URL("../src/", import.meta.url);
  for await (const entry of Deno.readDir(folder)) {
    if (!entry.isFile || !/\.tsx?$/.test(entry.name)) continue;
    const text = await Deno.readTextFile(new URL(entry.name, folder));
    const runtime = text.split("\n").filter((line) =>
      /from "@notorious\/model"/.test(line) && !/^import type /.test(line)
    );
    assertEquals(runtime, [], entry.name);
  }
});

Deno.test("importCalls: a free end moves with the blocks it was exported beside (ADR-0089)", () => {
  const canvas = JSON.stringify({
    nodes: [
      { id: "a", type: "text", text: "Card", x: 0, y: 0, width: 200, height: 100 },
      {
        id: "e",
        type: "text",
        text: "",
        x: 600,
        y: 50,
        width: 1,
        height: 1,
        notoriousFreeEnd: true,
      },
    ],
    edges: [{ id: "ae", fromNode: "a", toNode: "e", fromSide: "right", toSide: "left" }],
  });
  const result = importJsonCanvas(canvas);
  assert(result.ok);
  assertEquals(result.blocks.length, 1, "the free end's node is no card");
  const { calls, ids } = importCalls(result, { x: 1100, y: 50 }, counter("b"), counter("c"));
  const added = read(NEW_BLOCK, calls[0]?.input["block"]);
  const line = read(FREE_LINK, calls[1]?.input);
  // The card moved by 1,000 units, and so did the free end; its side is not read.
  assertEquals([added.x, added.y], [1000, 0]);
  assertEquals([line.from, line.to, line.fromAnchor, line.toAnchor], [
    ids[0],
    { x: 1600, y: 50 },
    "right",
    undefined,
  ]);
});

/**
 * A JSON Canvas node Notorious wrote for a group, `group` naming the one it sits in.
 */
function groupNode(id: string, group?: string) {
  return {
    id,
    type: "group",
    label: "",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    notorious: { kind: "group", style: {} },
    ...(group === undefined ? {} : { notoriousGroup: group }),
  };
}

/**
 * A text node at `x`, `y`, a member of `group` when one is named.
 */
function textNode(id: string, x: number, group?: string, y = 0) {
  return {
    id,
    type: "text",
    text: id,
    x,
    y,
    width: 200,
    height: 200,
    ...(group === undefined ? {} : { notoriousGroup: group }),
  };
}

Deno.test("importCalls: groups are made once their members are on the board, innermost first", () => {
  const result = importJsonCanvas(JSON.stringify({
    nodes: [
      groupNode("outer"),
      groupNode("inner", "outer"),
      textNode("a", 0, "inner"),
      textNode("b", 300, "inner"),
      textNode("c", 600, "outer"),
      { ...textNode("lonely", 2000, "single") },
      groupNode("single"),
    ],
    edges: [{ id: "e", fromNode: "a", toNode: "single" }],
  }));
  assert(result.ok);
  const { calls, runs, ids } = importCalls(result, { x: 0, y: 0 }, counter("b"), counter("c"));
  // Four cards, then a group call for inner, then one for outer; the group of one is not made, and
  // the line to it goes with it.
  assertEquals(calls.map((call) => call.command), [
    "board.block.add",
    "board.block.add",
    "board.block.add",
    "board.block.add",
    "board.block.group",
    "board.block.group",
  ]);
  const [inner, outer] = calls.slice(4).map((call) => call.input);
  const added = calls.slice(0, 4).map((call) => read(NEW_BLOCK, call.input["block"]));
  const idOf = (text: string) => added.find((block) => block.text === text)?.id;
  assertEquals(inner?.["blocks"], [idOf("a"), idOf("b")]);
  assertEquals(outer?.["blocks"], [inner?.["id"], idOf("c")]);
  // No card is added inside a group: the group call makes it a member.
  for (const block of added) assertEquals(block.parent, undefined, block.text);
  // Each group call is a run of its own, after the run of adds.
  assertEquals(runs.map((run) => run.length), [4, 1, 1]);
  assertEquals(ids.length, 6);
  assertEquals(importSummary(result, "JSON Canvas"), "Imported 4 notes from JSON Canvas");
});

Deno.test("importCalls: members spread wider than a block can be are imported ungrouped", () => {
  const result = importJsonCanvas(JSON.stringify({
    nodes: [
      groupNode("wide"),
      textNode("a", -600_000, "wide"),
      textNode("b", 600_000, "wide"),
    ],
    edges: [],
  }));
  assert(result.ok);
  const { calls } = importCalls(result, { x: 0, y: 0 }, counter("b"), counter("c"));
  assertEquals(calls.map((call) => call.command), ["board.block.add", "board.block.add"]);
});

Deno.test("importCalls: a member of a group in a frame is added in that frame", () => {
  const result = importJsonCanvas(JSON.stringify({
    nodes: [
      { id: "f", type: "group", label: "Week", x: -100, y: -100, width: 2000, height: 1000 },
      { ...groupNode("g"), x: 0, y: 0, width: 500, height: 200 },
      textNode("a", 0, "g"),
      textNode("b", 300, "g"),
    ],
    edges: [],
  }));
  assert(result.ok);
  const { calls, ids } = importCalls(result, { x: 0, y: 0 }, counter("b"), counter("c"));
  const added = calls.filter((call) => call.command === "board.block.add")
    .map((call) => read(NEW_BLOCK, call.input["block"]));
  const frame = added.find((block) => block.kind === "frame");
  assert(frame !== undefined && ids.includes(frame.id));
  for (const block of added.filter((each) => each.kind !== "frame")) {
    assertEquals(block.parent, frame.id, block.text);
  }
});

Deno.test("importCalls: a card exported collapsed is added collapsed, at its full size (ADR-0159)", () => {
  const file = JSON.stringify({
    nodes: [
      {
        id: "a",
        type: "text",
        text: "Kept whole",
        x: 0,
        y: 0,
        width: 320,
        height: 240,
        notoriousCollapsed: true,
      },
      { id: "b", type: "text", text: "Open", x: 400, y: 0, width: 320, height: 240 },
      // Another app's value that is not true leaves the card open.
      { id: "c", type: "text", text: "Odd", x: 800, y: 0, notoriousCollapsed: "yes" },
    ],
    edges: [],
  });
  const result = importJsonCanvas(file);
  assert(result.ok);
  const { calls } = importCalls(result, { x: 0, y: 0 }, counter("b"), counter("c"));
  const adds = calls.map((call) => read(NEW_BLOCK, call.input["block"], "block"));
  assertEquals(adds.map((block) => block.collapsed), [true, undefined, undefined]);
  assertEquals([adds[0]?.h, adds[0]?.text], [240, "Kept whole"]);
});

Deno.test("importCalls: a line's waypoints move with the blocks and travel in the add call", () => {
  const bent = JSON.stringify({
    nodes: [
      { id: "a", type: "text", text: "A", x: 0, y: 0, width: 200, height: 100 },
      { id: "b", type: "text", text: "B", x: 400, y: 0, width: 200, height: 100 },
    ],
    edges: [{
      id: "e",
      fromNode: "a",
      toNode: "b",
      notoriousWaypoints: [{ x: 300, y: -80 }, { x: 320, y: 140 }],
    }],
  });
  const result = importJsonCanvas(bent);
  assert(result.ok);
  const { calls } = importCalls(result, { x: 1000, y: 1000 }, counter("b"), counter("c"));
  const link = calls.find((call) => call.command === "board.connector.add");
  // The blocks are centered on (1000, 1000): their middle was (300, 50), so everything moves by
  // (700, 950).
  assertEquals(link?.input["waypoints"], [{ x: 1000, y: 870 }, { x: 1020, y: 1090 }]);
  // A line without waypoints adds none.
  const plain = importJsonCanvas(CANVAS);
  assert(plain.ok);
  const plainCalls = importCalls(plain, { x: 0, y: 0 }, counter("b"), counter("c")).calls;
  assertEquals(plainCalls.at(-1)?.input["waypoints"], undefined);
});
