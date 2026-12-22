/**
 * @module
 * Comments in an import (#208, ADR-0212): a file's `notoriousComments` become `board.comment.*`
 * calls after the blocks and lines they are pinned to, in rounds so every message is stamped later
 * than the one before it, with a resolve last. The importer posts every message (nothing names
 * another author), a pin on something the import did not make is dropped, and a file's thread ids
 * and text never reach a call unchecked. Hostile: pins on groups and on skipped lines, thousands
 * of threads, a thread naming a prototype word.
 */
import { assert, assertEquals } from "@std/assert";
import { importJsonCanvas, MAX_IMPORTED_THREADS } from "@notorious/model/import";
import { CALLS_PER_RUN } from "../src/duplicateBoard.ts";
import { importCalls } from "../src/importBoard.ts";

/**
 * Ids in the form the board takes.
 */
function counter(prefix: string): () => string {
  let next = 0;
  return () => `${prefix}${String(next++).padStart(12, "0")}`;
}

const WHEN = "2026-10-14T09:30:00.000Z";

/**
 * A message of a file.
 */
function said(text: string) {
  return { author: { kind: "person", name: "Ana" }, text, createdAt: WHEN };
}

/**
 * A canvas of two text nodes joined by edge `e`, with `comments` and the extra `nodes`.
 */
function canvas(comments: unknown, nodes: unknown[] = []): string {
  return JSON.stringify({
    nodes: [
      { id: "a", type: "text", text: "A", x: 0, y: 0, width: 100, height: 100 },
      { id: "b", type: "text", text: "B", x: 300, y: 0, width: 100, height: 100 },
      ...nodes,
    ],
    edges: [{ id: "e", fromNode: "a", toNode: "b" }],
    notoriousComments: comments,
  });
}

/**
 * The calls an import of `text` makes, around the middle of the board.
 */
function callsOf(text: string) {
  const result = importJsonCanvas(text);
  assert(result.ok);
  return importCalls(result, { x: 0, y: 0 }, counter("b"), counter("c"), null, counter("m"));
}

Deno.test("importCalls: threads start after the blocks and lines, replies follow, resolve is last", () => {
  // Two threads, one resolved and with replies: the order of the calls is what the board needs.
  const { calls } = callsOf(canvas([
    {
      pinnedTo: { node: "a", x: 0.5, y: 0.25 },
      messages: [said("One"), said("Two"), said("Three")],
      resolved: { at: WHEN },
    },
    { pinnedTo: { edge: "e", along: 0.3 }, messages: [said("On the line")] },
  ]));
  assertEquals(calls.map((call) => call.command), [
    "board.block.add",
    "board.block.add",
    "board.connector.add",
    "board.comment.add",
    "board.comment.add",
    "board.comment.reply",
    "board.comment.reply",
    "board.comment.resolve",
  ]);
  const [first, onLine, replyOne, replyTwo, resolve] = calls.slice(3);
  assertEquals(first?.input["anchor"], { type: "block", block: "b000000000000", x: 0.5, y: 0.25 });
  assertEquals(onLine?.input["anchor"], {
    type: "connector",
    connector: "c000000000000",
    along: 0.3,
  });
  assertEquals(replyOne?.input["thread"], first?.input["id"]);
  assertEquals(replyTwo?.input["thread"], first?.input["id"]);
  assertEquals(resolve?.input, { thread: first?.input["id"] });
  assertEquals(first?.input["text"], "Ana (person, 2026-10-14 09:30 UTC):\nOne");
});

Deno.test("importCalls: no call names an author, a time or a mention", () => {
  const { calls } = callsOf(canvas([{ pinnedTo: { node: "a" }, messages: [said("@Ben hi")] }]));
  for (const call of calls.filter((one) => one.command.startsWith("board.comment"))) {
    assertEquals(
      Object.keys(call.input).filter((key) => ["author", "createdAt", "mentions"].includes(key)),
      [],
    );
    assert(!String(call.input["text"]).includes("@"));
  }
});

Deno.test("importCalls: each message is in a run after the one before it in its thread", () => {
  const { runs } = callsOf(canvas([
    { pinnedTo: { node: "a" }, messages: [said("1"), said("2")] },
    {
      pinnedTo: { node: "b" },
      messages: [said("1"), said("2"), said("3")],
      resolved: { at: WHEN },
    },
  ]));
  const commentRuns = runs.filter((run) =>
    run.every((call) => call.command.startsWith("board.comment"))
  );
  assertEquals(commentRuns.map((run) => run.map((call) => call.command)), [
    ["board.comment.add", "board.comment.add"],
    ["board.comment.reply", "board.comment.reply"],
    ["board.comment.reply"],
    ["board.comment.resolve"],
  ]);
});

Deno.test("importCalls: a board pin moves with the blocks and stays within the board", () => {
  const result = importJsonCanvas(
    canvas([{ pinnedTo: { x: 1000, y: 2000 }, messages: [said("x")] }]),
  );
  assert(result.ok);
  const { calls } = importCalls(
    result,
    { x: 5000, y: -200 },
    counter("b"),
    counter("c"),
    null,
    counter("m"),
  );
  const anchor = calls.find((call) => call.command === "board.comment.add")?.input["anchor"];
  // The two blocks span 0 to 400 across, so their middle (200, 50) lands on the view's middle.
  assertEquals(anchor, { type: "board", x: 1000 + 4800, y: 2000 - 250 });
  const far = importJsonCanvas(canvas([{ pinnedTo: { x: 1e9, y: -1e9 }, messages: [said("x")] }]));
  assert(far.ok);
  const held = importCalls(
    far,
    { x: 5000, y: -200 },
    counter("b"),
    counter("c"),
    null,
    counter("m"),
  );
  assertEquals(held.calls.find((call) => call.command === "board.comment.add")?.input["anchor"], {
    type: "board",
    x: 1e9,
    y: -1e9,
  });
});

Deno.test("importCalls: a pin on a group, or on a line the import left out, is dropped", () => {
  const nodes = [
    { id: "g", type: "group", label: "G", x: -50, y: -50, width: 600, height: 300 },
    { id: "free", type: "text", text: "", x: 0, y: 0, width: 1, height: 1, notoriousFreeEnd: true },
  ];
  const { calls } = callsOf(canvas([
    { pinnedTo: { node: "free" }, messages: [said("on a free end")] },
    { pinnedTo: { edge: "missing" }, messages: [said("on no line")] },
    { pinnedTo: { node: "a" }, messages: [said("kept")] },
  ], nodes));
  const added = calls.filter((call) => call.command === "board.comment.add");
  assertEquals(added.length, 1);
  assert(String(added[0]?.input["text"]).endsWith("kept"));
});

Deno.test("importCalls: a file with no comments makes no comment call", () => {
  const { calls } = callsOf(canvas(undefined));
  assert(calls.every((call) => !call.command.startsWith("board.comment")));
});

Deno.test("importCalls: thread ids are the importer's own, never the file's", () => {
  const { calls } = callsOf(canvas([{
    id: "constructor",
    pinnedTo: { node: "a" },
    messages: [said("x")],
  }]));
  const added = calls.find((call) => call.command === "board.comment.add");
  assertEquals(added?.input["id"], "m000000000000");
});

Deno.test("importCalls: thousands of threads are capped and split into runs of a change", () => {
  const threads = Array.from({ length: MAX_IMPORTED_THREADS + 500 }, () => ({
    pinnedTo: { node: "a" },
    messages: [said("x")],
  }));
  const { calls, runs } = callsOf(canvas(threads));
  assertEquals(
    calls.filter((call) => call.command === "board.comment.add").length,
    MAX_IMPORTED_THREADS,
  );
  assert(runs.every((run) => run.length <= CALLS_PER_RUN));
  assertEquals(runs.flat().length, calls.length);
});
