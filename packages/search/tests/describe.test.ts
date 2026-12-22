/**
 * @module
 * `search.describe` in the search worker (ADR-0478): the title and the start of the text of the
 * blocks asked for are read from the history the request carries, as the index reads them. A block
 * the board does not hold is left out, a connector is read from its labels, a text past the cap is
 * cut on a whole character, and bytes that are no board are refused by name and change nothing.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { documentFromRoots } from "@notorious/model";
import {
  type ErrorReply,
  MAX_SEARCH_DESCRIBED,
  MAX_SEARCH_DESCRIBED_TEXT,
  type SearchReply,
} from "@notorious/protocol";
import { SearchHost } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * A host and a way to ask it, answering the reply to each request.
 */
function askingHost(): (request: Record<string, unknown>) => Promise<SearchReply | ErrorReply> {
  const replies: (SearchReply | ErrorReply)[] = [];
  const host = new SearchHost((reply) => replies.push(reply));
  let id = 0;
  return async (request) => {
    const next = ++id;
    host.receive({ ...request, id: next }, next);
    await host.settled();
    return present(replies.find((reply) => reply.id === next), "reply");
  };
}

/**
 * The history of a board of two stickies, one with a long text.
 */
function history(longText = "x"): Uint8Array {
  return documentFromRoots({
    meta: { kind: "board", schema: 1 },
    blocks: {
      s1: {
        kind: "sticky",
        x: 0,
        y: 0,
        w: 220,
        h: 220,
        z: "a0",
        text: { $text: "zyzzyva plan" },
      },
      s2: {
        kind: "sticky",
        x: 300,
        y: 0,
        w: 220,
        h: 220,
        z: "a1",
        text: { $text: longText },
      },
    },
  }).exportSnapshot();
}

Deno.test("search.describe: the blocks asked for come back with their words, the ones the board lacks left out", async () => {
  const ask = askingHost();
  const reply = await ask({
    type: "search.describe",
    board: BOARD,
    state: history(),
    blocks: ["s1", "missing", "s2"],
  });
  assertEquals(reply.type, "search.describe.answer");
  if (reply.type !== "search.describe.answer") return;
  assertEquals(reply.blocks.map((block) => block.id), ["s1", "s2"]);
  assertEquals(reply.blocks[0]?.text, "zyzzyva plan");
});

Deno.test("search.describe: a text past the cap is cut, whole characters only", async () => {
  const ask = askingHost();
  // A surrogate pair at the cap must not be split.
  const long = `${"a".repeat(MAX_SEARCH_DESCRIBED_TEXT - 1)}\u{1F600}${"b".repeat(100)}`;
  const reply = await ask({
    type: "search.describe",
    board: BOARD,
    state: history(long),
    blocks: ["s2"],
  });
  if (reply.type !== "search.describe.answer") throw new Error("not an answer");
  const text = reply.blocks[0]?.text ?? "";
  assertEquals(text.length <= MAX_SEARCH_DESCRIBED_TEXT, true);
  assertEquals(/[\ud800-\udbff]$/.test(text), false, "no half character at the end");
});

Deno.test("search.describe: bytes that are no board are refused by name, and ids are checked", async () => {
  const ask = askingHost();
  const notBoard = await ask({
    type: "search.describe",
    board: BOARD,
    state: new Uint8Array([1, 2, 3, 4]),
    blocks: ["s1"],
  });
  assertEquals(notBoard.type, "error");
  const hostile = [
    { blocks: [] },
    { blocks: ["a b"] },
    { blocks: Array.from({ length: MAX_SEARCH_DESCRIBED + 1 }, (_, at) => `s${at}`) },
    { board: "../x", blocks: ["s1"] },
  ];
  for (const fields of hostile) {
    const reply = await ask({
      type: "search.describe",
      board: BOARD,
      state: history(),
      ...fields,
    });
    assertEquals(reply.type, "error", JSON.stringify(fields).slice(0, 60));
  }
});

Deno.test("search.describe: a prototype's name is no block and answers nothing", async () => {
  const ask = askingHost();
  const reply = await ask({
    type: "search.describe",
    board: BOARD,
    state: history(),
    blocks: ["__proto__", "constructor", "toString"],
  });
  assertEquals(reply.type, "search.describe.answer");
  if (reply.type === "search.describe.answer") assertEquals(reply.blocks, []);
});

Deno.test("search.describe: the worker says how long it took to read the history in and the blocks out", async () => {
  const ask = askingHost();
  const reply = await ask({
    type: "search.describe",
    board: BOARD,
    state: history(),
    blocks: ["s1", "s2"],
  });
  if (reply.type !== "search.describe.answer") throw new Error("not an answer");
  const took = present(reply.workerMs, "the worker's own figures");
  assertEquals(took.import >= 0 && took.read >= 0, true);
  assertEquals(Number.isFinite(took.import) && Number.isFinite(took.read), true);
});
