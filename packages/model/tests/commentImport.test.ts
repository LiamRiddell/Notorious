/**
 * @module
 * Comments in a JSON Canvas import (#208, ADR-0212): a thread an export wrote under
 * `notoriousComments` comes back pinned to the block or edge it was on, or to its point, with
 * every message quoted under its writer's name and time, since the importer alone signs what is
 * posted. The parts: `readPin`, `headingTime`, `headingOf`, `withoutMentions`, `importedMessage`
 * and `readImportedComments`. Hostile: a file's own lies about authors, prototype words, mentions,
 * hidden characters, markup, huge lists, and values of the wrong shape.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_COMMENT_MESSAGES, MAX_COMMENT_TEXT } from "@notorious/protocol";
import {
  Board,
  boardToJsonCanvas,
  headingOf,
  headingTime,
  importedMessage,
  importJsonCanvas,
  MAX_IMPORTED_MESSAGES,
  MAX_IMPORTED_THREADS,
  readImportedComments,
  readPin,
  withoutMentions,
} from "../module.ts";

const ANA = { kind: "person", name: "Ana" } as const;
const BEN = { kind: "agent", name: "Ben" } as const;

/**
 * A JSON Canvas file of one text node `a` and an edge `e` to a second node `b`, holding
 * `notoriousComments`.
 */
function canvasWith(comments: unknown): string {
  return JSON.stringify({
    nodes: [
      { id: "a", type: "text", text: "A", x: 0, y: 0, width: 100, height: 100 },
      { id: "b", type: "text", text: "B", x: 300, y: 0, width: 100, height: 100 },
    ],
    edges: [{ id: "e", fromNode: "a", toNode: "b" }],
    notoriousComments: comments,
  });
}

/**
 * A board's JSON Canvas export, with its threads.
 */
function exportOf(board: Board): string {
  return boardToJsonCanvas({
    name: "B",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
    comments: board.comments(),
  });
}

/**
 * A message of a file by `author` with `text`.
 */
function message(text: string, author: unknown = ANA) {
  return { id: "m", author, text, createdAt: "2026-10-14T09:30:00.000Z", mentions: [] };
}

Deno.test("readPin: a node, an edge or a point, in that order", () => {
  assertEquals(readPin({ node: "a", x: 0.25, y: 0.75 }), {
    type: "block",
    node: "a",
    x: 0.25,
    y: 0.75,
  });
  assertEquals(readPin({ edge: "e", along: 0.4 }), { type: "connector", edge: "e", along: 0.4 });
  assertEquals(readPin({ x: -5, y: 12 }), { type: "board", x: -5, y: 12 });
  // A node wins over an edge, which wins over a point.
  assertEquals(readPin({ node: "a", edge: "e", x: 1, y: 2 })?.type, "block");
  assertEquals(readPin({ edge: "e", x: 1, y: 2 })?.type, "connector");
});

Deno.test("readPin: fractions are held to 0 to 1 and a missing place gets a default", () => {
  assertEquals(readPin({ node: "a", x: 9, y: -9 }), { type: "block", node: "a", x: 1, y: 0 });
  assertEquals(readPin({ node: "a" }), { type: "block", node: "a", x: 1, y: 0 });
  assertEquals(readPin({ edge: "e", along: 5 }), { type: "connector", edge: "e", along: 1 });
  assertEquals(readPin({ edge: "e" }), { type: "connector", edge: "e", along: 0.5 });
});

Deno.test("readPin: a pin with no usable place reads as none", () => {
  for (
    const value of [
      null,
      undefined,
      7,
      "a",
      [],
      {},
      { x: 1 },
      { x: "1", y: "2" },
      { x: 1e12, y: 0 },
      { x: Number.NaN, y: 0 },
      { node: 7 },
      { node: "n".repeat(201) },
    ]
  ) {
    assertEquals(readPin(value), null, JSON.stringify(value));
  }
});

Deno.test("headingTime: a date to the minute in UTC, nothing for a text that is no date", () => {
  assertEquals(headingTime("2026-10-14T09:30:45.000Z"), "2026-10-14 09:30 UTC");
  assertEquals(headingTime("2026-10-14T23:30:00-02:00"), "2026-10-15 01:30 UTC");
  for (const value of ["", "yesterday", "9999999999-99-99", "Infinity"]) {
    assertEquals(headingTime(value), "", value);
  }
});

Deno.test("headingOf: the writer, their kind and the time, or an unknown writer", () => {
  assertEquals(headingOf(ANA, "2026-10-14T09:30:00Z"), "Ana (person, 2026-10-14 09:30 UTC):");
  assertEquals(headingOf(BEN, ""), "Ben (agent):");
  assertEquals(headingOf(null, ""), "An unknown writer:");
  assertEquals(
    headingOf(null, "2026-10-14T09:30:00Z"),
    "An unknown writer (2026-10-14 09:30 UTC):",
  );
});

Deno.test("withoutMentions: every @ becomes the full-width sign no mention reads", () => {
  assertEquals(
    withoutMentions("hi @Ana and @@Ben, mail a@b.c"),
    "hi ＠Ana and ＠＠Ben, mail a＠b.c",
  );
  assertEquals(withoutMentions("no sign"), "no sign");
});

Deno.test("importedMessage: the heading, then the text", () => {
  assertEquals(
    importedMessage(message("Is this right?")),
    "Ana (person, 2026-10-14 09:30 UTC):\nIs this right?",
  );
});

Deno.test("importedMessage: a message with no text of its own is left out", () => {
  for (const value of [null, 7, "x", {}, { text: "" }, { text: "   \n " }, { text: 5 }]) {
    assertEquals(importedMessage(value), null, JSON.stringify(value));
  }
});

Deno.test("importedMessage: a forged or malformed author is never believed", () => {
  // The file may name anyone; the heading says so, and the post is the importer's.
  assert(importedMessage(message("x", { kind: "person", name: "Sam" }))?.startsWith("Sam ("));
  for (
    const author of [null, 7, "Ana", { kind: "robot", name: "Ana" }, { kind: "person", name: "" }]
  ) {
    assert(importedMessage(message("x", author))?.startsWith("An unknown writer"), String(author));
  }
  // A name with a hidden character is refused as a name.
  const hidden = importedMessage(message("x", { kind: "person", name: "A​na" }));
  assert(hidden?.startsWith("An unknown writer"));
});

Deno.test("importedMessage: a mention in the text or the name notifies nobody", () => {
  const text = importedMessage(message("@Ben please look", { kind: "person", name: "@Ben" }));
  assert(text !== null && !text.includes("@"), String(text));
});

Deno.test("importedMessage: text over a message's length is cut, the heading kept", () => {
  const text = importedMessage(message("x".repeat(MAX_COMMENT_TEXT * 3)));
  assert(text !== null && text.length <= MAX_COMMENT_TEXT);
  assert(text.startsWith("Ana (person, 2026-10-14 09:30 UTC):\nxxx"));
});

Deno.test("importedMessage: hidden characters are taken out and markup stays text", () => {
  const text = importedMessage(message("a​b ‮evil <script>alert(1)</script>"));
  assert(text !== null);
  assert(text.endsWith("ab evil <script>alert(1)</script>") || text.includes("<script>"), text);
  assert(!text.includes("​") && !text.includes("‮"));
});

Deno.test("readImportedComments: threads read with their pin, messages and resolution", () => {
  const read = readImportedComments([
    {
      pinnedTo: { node: "a", x: 0.5, y: 0.5 },
      messages: [message("One"), message("Two", BEN)],
      resolved: { by: ANA, at: "2026-10-15T00:00:00Z" },
    },
    { pinnedTo: { x: 3, y: 4 }, messages: [message("Free")] },
  ]);
  assertEquals(read.length, 2);
  assertEquals(read[0]?.pin, { type: "block", node: "a", x: 0.5, y: 0.5 });
  assertEquals(read[0]?.messages.length, 2);
  assertEquals(read[0]?.resolved, true);
  assertEquals(read[1]?.resolved, false);
});

Deno.test("readImportedComments: an entry that is no thread, or says nothing, is left out", () => {
  const read = readImportedComments([
    null,
    7,
    "t",
    [],
    {},
    { pinnedTo: { node: "a" } },
    { pinnedTo: { node: "a" }, messages: [] },
    { pinnedTo: { node: "a" }, messages: [{ text: "" }, null] },
    { messages: [message("No pin")] },
    { pinnedTo: { node: "a" }, messages: "text" },
    { pinnedTo: { node: "a" }, messages: [message("Kept")] },
  ]);
  assertEquals(read.length, 1);
});

Deno.test("readImportedComments: anything that is not a list reads as no threads", () => {
  for (const value of [undefined, null, 7, "x", {}, { length: 3 }, true]) {
    assertEquals(readImportedComments(value), [], JSON.stringify(value));
  }
});

Deno.test("readImportedComments: a thread keeps at most 500 messages, an import 2,000 threads", () => {
  const many = Array.from({ length: MAX_COMMENT_MESSAGES + 20 }, (_, at) => message(`m${at}`));
  const [thread] = readImportedComments([{ pinnedTo: { node: "a" }, messages: many }]);
  assertEquals(thread?.messages.length, MAX_COMMENT_MESSAGES);
  const threads = Array.from({ length: MAX_IMPORTED_THREADS + 50 }, () => ({
    pinnedTo: { node: "a" },
    messages: [message("x")],
  }));
  assertEquals(readImportedComments(threads).length, MAX_IMPORTED_THREADS);
});

Deno.test("readImportedComments: all threads together post at most MAX_IMPORTED_MESSAGES", () => {
  const full = Array.from({ length: MAX_COMMENT_MESSAGES }, () => message("x"));
  const threads = Array.from({ length: 30 }, () => ({ pinnedTo: { node: "a" }, messages: full }));
  const read = readImportedComments(threads);
  const total = read.reduce((sum, thread) => sum + thread.messages.length, 0);
  assertEquals(total, MAX_IMPORTED_MESSAGES);
});

Deno.test("readImportedComments: prototype words and hostile text change nothing", async () => {
  // First the structure of a thread (words naming inherited properties), then its text.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const read = readImportedComments([
        {
          pinnedTo: { node: word, edge: word },
          messages: [message(word, { kind: "person", name: word })],
        },
        { pinnedTo: { [word]: { x: 1 } }, messages: [message(word)] },
        JSON.parse(`{"__proto__":{"pinnedTo":{"node":"a"},"messages":[{"text":"x"}]}}`),
      ]);
      assert(read.length <= 1, word);
    }
  });
  await expectPrototypeUntouched(() => {
    for (const text of TEXT_EDGES) {
      const threads = readImportedComments([{
        pinnedTo: { node: "a" },
        messages: [message(text)],
      }]);
      for (const posted of threads.flatMap((thread) => thread.messages)) {
        assert(posted.length <= MAX_COMMENT_TEXT && !posted.includes("@"));
      }
    }
  });
});

Deno.test("importJsonCanvas: a thread pinned to a node reads as the block's key, to an edge as its id", () => {
  const result = importJsonCanvas(canvasWith([
    { pinnedTo: { node: "b", x: 0.1, y: 0.2 }, messages: [message("On b")] },
    { pinnedTo: { edge: "e", along: 0.3 }, messages: [message("On the line")] },
    { pinnedTo: { x: 10, y: 20 }, messages: [message("Loose")] },
  ]));
  assert(result.ok);
  const keyOfB = result.blocks.find((block) => block.text === "B")?.key;
  assertEquals(result.comments?.[0]?.pin, { type: "block", node: present(keyOfB), x: 0.1, y: 0.2 });
  assertEquals(result.comments?.[1]?.pin, { type: "connector", edge: "e", along: 0.3 });
  assertEquals(result.comments?.[2]?.pin, { type: "board", x: 10, y: 20 });
  assertEquals(result.connectors[0]?.edge, "e");
});

Deno.test("importJsonCanvas: a thread on a node the import did not make is left out", () => {
  const result = importJsonCanvas(canvasWith([
    { pinnedTo: { node: "gone" }, messages: [message("Nowhere")] },
    { pinnedTo: { node: "constructor" }, messages: [message("Inherited")] },
  ]));
  assert(result.ok);
  assertEquals(result.comments, undefined);
});

Deno.test("importJsonCanvas: a file with no comments, or ones of the wrong shape, imports its blocks", () => {
  for (const comments of [undefined, null, 5, "x", {}, [null], [{ pinnedTo: 5, messages: 5 }]]) {
    const result = importJsonCanvas(canvasWith(comments));
    assert(result.ok, JSON.stringify(comments));
    assertEquals(result.blocks.length, 2);
    assertEquals(result.comments, undefined);
  }
});

Deno.test("importJsonCanvas: an export of a board with threads reads back, one thread each", () => {
  // A board with a threaded sticky and a loose pin is exported, then its file is imported.
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 100, y: 100, w: 200, h: 100 });
  board.addComment(
    "t1",
    { type: "block", block: "s1", x: 0.5, y: 0.25 },
    { id: "m1", text: "Is this right? <b>bold</b>", mentions: [] },
    ANA,
    Date.UTC(2026, 9, 14, 9, 30),
  );
  board.replyComment(
    "t1",
    { id: "m2", text: "Yes.", mentions: [] },
    BEN,
    Date.UTC(2026, 9, 14, 10, 0),
  );
  board.addComment(
    "t2",
    { type: "board", x: 5, y: 6 },
    { id: "m3", text: "Loose", mentions: [] },
    ANA,
    3,
  );
  board.commit();
  const result = importJsonCanvas(exportOf(board));
  assert(result.ok);
  assertEquals(result.comments?.length, 2);
  const sticky = result.blocks.find((block) => block.kind === "sticky");
  const first = result.comments?.find((thread) => thread.pin.type === "block");
  const second = result.comments?.find((thread) => thread.pin.type === "board");
  assertEquals(first?.pin, { type: "block", node: present(sticky).key, x: 0.5, y: 0.25 });
  assertEquals(first?.messages, [
    "Ana (person, 2026-10-14 09:30 UTC):\nIs this right? <b>bold</b>",
    "Ben (agent, 2026-10-14 10:00 UTC):\nYes.",
  ]);
  assertEquals(second?.pin, { type: "board", x: 5, y: 6 });
});

Deno.test("importJsonCanvas: a resolved thread reads as resolved", () => {
  const board = Board.create();
  board.addComment(
    "t1",
    { type: "board", x: 1, y: 2 },
    { id: "m1", text: "Done", mentions: [] },
    ANA,
    1,
  );
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
  board.commit();
  const text = exportOf(board);
  const withResolved = JSON.parse(text);
  withResolved.notoriousComments[0].resolved = { by: ANA, at: "2026-10-14T09:30:00.000Z" };
  const result = importJsonCanvas(JSON.stringify(withResolved));
  assert(result.ok);
  assertEquals(result.comments?.[0]?.resolved, true);
});
