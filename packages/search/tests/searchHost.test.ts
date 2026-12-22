import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { Board, BOARD_SCHEMA, migrateBoard } from "@notorious/model";
import {
  type ErrorReply,
  MAX_SEARCH_BLOCKS,
  parseSearchReply,
  type SearchBlock,
  type SearchReply,
} from "@notorious/protocol";
import { SearchHost } from "../src/searchHost.ts";

const BOARD = "01JB8Q00000000000000000BEN";
const OTHER = "01JB8Q00000000000000000XYZ";
const VAULT = "01JB8Q00000000000000000VAT";

/**
 * A host and every reply it posted, oldest first.
 */
function host(): { host: SearchHost; replies: (SearchReply | ErrorReply)[] } {
  const replies: (SearchReply | ErrorReply)[] = [];
  return { host: new SearchHost((reply) => replies.push(reply)), replies };
}

/**
 * The bytes of a board holding one sticky with `text` for each entry.
 */
function boardBytes(texts: readonly string[]): Uint8Array {
  const board = Board.create();
  texts.forEach((text, index) => {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 300, y: 0, w: 200, h: 200, text });
  });
  board.commit("texts");
  return board.document.exportSnapshot();
}

/**
 * Sends a query and answers the reply it posted.
 */
function query(
  subject: { host: SearchHost; replies: (SearchReply | ErrorReply)[] },
  text: string,
  narrow: { boards?: string[]; kinds?: string[] } = {},
): SearchReply | ErrorReply {
  subject.host.receive({
    type: "search.query",
    id: 99,
    query: text,
    limit: 20,
    boards: narrow.boards ?? null,
    kinds: narrow.kinds ?? null,
  }, 99);
  return present(subject.replies.at(-1), "reply");
}

/**
 * The ids a query found, best first.
 */
function found(reply: SearchReply | ErrorReply): string[] {
  return reply.type === "search.answer" ? reply.hits.map((hit) => `${hit.board}/${hit.id}`) : [];
}

const STICKY: SearchBlock = { id: "s9", kind: "sticky", title: "", text: "Zebra crossing" };

Deno.test("search host: it reports its memory and how many blocks the index holds, changing nothing", () => {
  const subject = host();
  const measure = () => {
    subject.host.receive({ type: "search.measure", id: 50 }, 50);
    return present(subject.replies.at(-1), "reply");
  };
  const before = measure();
  assert(before.type === "search.measured");
  assertEquals(before.blocks, 0);
  assert(before.heapBytes > 0 && Number.isSafeInteger(before.heapBytes));
  assert(Number.isSafeInteger(before.externalBytes) && before.externalBytes >= 0);
  assertEquals(before.id, 50);
  subject.host.receive({
    type: "search.blocks",
    id: 51,
    board: BOARD,
    set: [{ id: "n1", kind: "note", title: "", text: "harbor" }],
    removed: [],
  }, 51);
  const after = measure();
  assert(after.type === "search.measured");
  assertEquals(after.blocks, 1);
  // Asking changes nothing: the block is still found, and the reply is one the core accepts.
  assertEquals(found(query(subject, "harbor")), [`${BOARD}/n1`]);
  assert(parseSearchReply(after).ok);
});

Deno.test("search host: reads a board's history and answers from it", () => {
  const subject = host();
  subject.host.receive(
    {
      type: "search.board",
      id: 1,
      board: BOARD,
      vault: VAULT,
      state: boardBytes(["Budget review", "Hiring"]),
      only: null,
    },
    1,
  );
  assertEquals(subject.replies[0], { type: "search.indexed", id: 1, board: BOARD, blocks: 2 });
  const answer = query(subject, "budg");
  assertEquals(found(answer), [`${BOARD}/s0`]);
  assert(answer.type === "search.answer" && answer.words.includes("budget"));
  // Every reply reads back through the schema the core reads it with.
  for (const reply of subject.replies) assert(parseSearchReply(reply).ok, JSON.stringify(reply));
});

Deno.test("search host: a board read again replaces what it held for the board", () => {
  const subject = host();
  const first = {
    type: "search.board",
    id: 1,
    board: BOARD,
    vault: VAULT,
    state: boardBytes(["alpha", "beta"]),
    only: null,
  };
  subject.host.receive(first, 1);
  subject.host.receive({ ...first, id: 2, state: boardBytes(["gamma"]) }, 2);
  assertEquals(subject.replies[1], { type: "search.indexed", id: 2, board: BOARD, blocks: 1 });
  assertEquals(found(query(subject, "beta")), []);
  assertEquals(found(query(subject, "gamma")), [`${BOARD}/s0`]);
});

Deno.test("search host: a change's blocks are set and removed, and only that board's", () => {
  const subject = host();
  subject.host.receive(
    {
      type: "search.board",
      id: 1,
      board: BOARD,
      vault: VAULT,
      state: boardBytes(["alpha", "beta"]),
      only: null,
    },
    1,
  );
  subject.host.receive(
    { type: "search.blocks", id: 2, board: OTHER, set: [{ ...STICKY, id: "s0" }], removed: [] },
    2,
  );
  subject.host.receive(
    { type: "search.blocks", id: 3, board: BOARD, set: [STICKY], removed: ["s0", "missing"] },
    3,
  );
  assertEquals(subject.replies[2], { type: "search.indexed", id: 3, board: BOARD, blocks: 2 });
  assertEquals(found(query(subject, "alpha")), []);
  // The same id on another board is another block, untouched by the removal.
  assertEquals(found(query(subject, "zebra")).sort(), [`${BOARD}/s9`, `${OTHER}/s0`].sort());
  assertEquals(subject.host.size, 3);
});

Deno.test("search host: a block set again is replaced, never held twice", () => {
  const subject = host();
  const set = { type: "search.blocks", id: 1, board: BOARD, set: [STICKY], removed: [] };
  subject.host.receive(set, 1);
  subject.host.receive({ ...set, id: 2, set: [{ ...STICKY, text: "Horse" }] }, 2);
  assertEquals(subject.host.size, 1);
  assertEquals(found(query(subject, "zebra")), []);
  assertEquals(found(query(subject, "horse")), [`${BOARD}/s9`]);
});

Deno.test("search host: forgetting a board leaves the others", () => {
  const subject = host();
  subject.host.receive(
    { type: "search.blocks", id: 1, board: BOARD, set: [STICKY], removed: [] },
    1,
  );
  subject.host.receive(
    { type: "search.blocks", id: 2, board: OTHER, set: [STICKY], removed: [] },
    2,
  );
  subject.host.receive({ type: "search.forget", id: 3, board: BOARD, discard: false }, 3);
  assertEquals(subject.replies[2], { type: "search.indexed", id: 3, board: BOARD, blocks: 0 });
  assertEquals(found(query(subject, "zebra")), [`${OTHER}/s9`]);
  // Forgetting a board it never held is not an error.
  subject.host.receive({ type: "search.forget", id: 4, board: BOARD, discard: false }, 4);
  assertEquals(subject.replies.at(-1)?.type, "search.indexed");
});

Deno.test("search host: a query narrows to boards and kinds", () => {
  const subject = host();
  const frame = { id: "f1", kind: "frame", title: "Zebra plans", text: "" };
  subject.host.receive(
    { type: "search.blocks", id: 1, board: BOARD, set: [STICKY, frame], removed: [] },
    1,
  );
  subject.host.receive(
    { type: "search.blocks", id: 2, board: OTHER, set: [STICKY], removed: [] },
    2,
  );
  assertEquals(found(query(subject, "zebra", { boards: [OTHER] })), [`${OTHER}/s9`]);
  assertEquals(found(query(subject, "zebra", { kinds: ["frame"] })), [`${BOARD}/f1`]);
  assertEquals(found(query(subject, "zebra", { boards: [], kinds: ["frame"] })), []);
  const all = query(subject, "zebra");
  assert(all.type === "search.answer");
  assertEquals(all.total, 3);
  // The frame's title counts twice, so it comes first.
  assertEquals(all.hits[0]?.id, "f1");
});

Deno.test("search host: bytes that are no board are refused, and the board's blocks stay", () => {
  const subject = host();
  subject.host.receive(
    { type: "search.blocks", id: 1, board: BOARD, set: [STICKY], removed: [] },
    1,
  );
  subject.host.receive(
    {
      type: "search.board",
      id: 2,
      board: BOARD,
      vault: VAULT,
      state: new Uint8Array([0, 1, 2, 3]),
      only: null,
    },
    2,
  );
  const refusal = subject.replies[1];
  assert(refusal?.type === "error");
  assertEquals(refusal.id, 2);
  assertEquals(refusal.code, "invalid_message");
  assertEquals(found(query(subject, "zebra")), [`${BOARD}/s9`]);
});

Deno.test("search host: a board from a newer build is refused as newer", () => {
  const subject = host();
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "later" });
  board.commit("one");
  // A step past this build's schema, as a newer build would have written.
  migrateBoard(
    board.document,
    [{ from: BOARD_SCHEMA, describe: "ahead", apply: () => {} }],
    BOARD_SCHEMA + 1,
  );
  subject.host.receive(
    {
      type: "search.board",
      id: 1,
      board: BOARD,
      vault: VAULT,
      state: board.document.exportSnapshot(),
      only: null,
    },
    1,
  );
  const refusal = subject.replies[0];
  assert(refusal?.type === "error");
  assertEquals(refusal.code, "newer_format");
  assertEquals(subject.host.size, 0);
});

Deno.test("search host: hostile requests are refused by name with their id", () => {
  const subject = host();
  const hostile: unknown[] = [
    null,
    "search.query",
    { type: "search.nothing", id: 5 },
    { type: "search.query", id: 6, query: "x", limit: 0, boards: null, kinds: null },
    { type: "search.blocks", id: 7, board: "../etc", set: [], removed: [] },
    {
      type: "search.blocks",
      id: 8,
      board: BOARD,
      set: [],
      removed: Array.from({ length: MAX_SEARCH_BLOCKS + 1 }, () => "n1"),
    },
  ];
  for (const value of hostile) subject.host.receive(value, 42);
  assertEquals(subject.replies.length, hostile.length);
  for (const reply of subject.replies) {
    assert(reply.type === "error");
    assertEquals(reply.id, 42);
  }
  assertEquals(subject.replies[2]?.type === "error" && subject.replies[2].code, "unknown_type");
  assertEquals(subject.host.size, 0);
});

Deno.test("search host: inherited property names are only words and ids", async () => {
  await expectPrototypeUntouched(() => {
    const subject = host();
    const set = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word)).map((
      word,
    ) => ({ id: word, kind: "sticky", title: word, text: `${word} polluted` }));
    subject.host.receive({ type: "search.blocks", id: 1, board: BOARD, set, removed: [] }, 1);
    assertEquals(subject.host.size, set.length);
    for (const word of PROTOTYPE_WORDS) {
      const reply = query(subject, word);
      assert(reply.type === "search.answer", word);
    }
    assertEquals(found(query(subject, "constructor")), [`${BOARD}/constructor`]);
    subject.host.receive(
      { type: "search.blocks", id: 2, board: BOARD, set: [], removed: ["__proto__", "toString"] },
      2,
    );
    assertEquals(subject.host.size, set.length - 2);
  });
});

Deno.test("search host: any query text answers, markup and look-alikes included", () => {
  const subject = host();
  subject.host.receive(
    { type: "search.blocks", id: 1, board: BOARD, set: [STICKY], removed: [] },
    1,
  );
  for (const text of TEXT_EDGES) {
    const reply = query(subject, text.slice(0, 256));
    const kind = reply.type;
    // A lone surrogate is not text the protocol takes; everything else is answered.
    assertEquals(kind, text.slice(0, 256).isWellFormed() ? "search.answer" : "error", text);
  }
  assertEquals(found(query(subject, "<script>zebra</script>")), []);
  assertEquals(found(query(subject, "ze​bra")), [`${BOARD}/s9`]);
});

/**
 * Sends `board`'s history to the host, whole or only the blocks `only` names.
 */
function send(
  subject: { host: SearchHost },
  board: Board,
  only: string[] | null,
  id = 1,
): void {
  const state = board.document.exportSnapshot();
  subject.host.receive({ type: "search.board", id, board: BOARD, vault: VAULT, state, only }, id);
}

/**
 * A board of three stickies and a connector, `s0` tagged Risk.
 */
function liveBoard(): Board {
  const board = Board.create();
  ["alpha", "beta", "gamma"].forEach((text, index) => {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 300, y: 0, w: 200, h: 200, text });
  });
  board.setTag({ id: "t1", name: "Risk", color: "red" });
  board.setBlockTag("s0", "t1", true);
  board.addConnector("c1", "s0", "s1", "depends");
  board.commit("start");
  return board;
}

Deno.test("search host: a change's blocks are read again, and the rest stay as they were", () => {
  const subject = host();
  const board = liveBoard();
  send(subject, board, null);
  board.insertText("s0", 0, "orchard ");
  board.removeBlock("s1");
  board.addBlock({ id: "s9", kind: "sticky", x: 0, y: 500, w: 200, h: 200, text: "meadow" });
  board.commit("edit");
  send(subject, board, ["s0", "s1", "s9", "s9"], 2);
  assertEquals(subject.replies.at(-1), { type: "search.indexed", id: 2, board: BOARD, blocks: 3 });
  assertEquals(found(query(subject, "orchard")), [`${BOARD}/s0`]);
  assertEquals(found(query(subject, "beta")), []);
  assertEquals(found(query(subject, "meadow")), [`${BOARD}/s9`]);
  assertEquals(found(query(subject, "gamma")), [`${BOARD}/s2`]);
  // The connector went with the block at one end of it, though the change did not name it.
  assertEquals(found(query(subject, "depends")), []);
  assertEquals(found(query(subject, "risk")), [`${BOARD}/s0`]);
});

Deno.test("search host: a change naming no block still reads every connector again", () => {
  const subject = host();
  const board = liveBoard();
  send(subject, board, null);
  board.addConnector("c2", "s1", "s2", "blocks launch");
  board.commit("connect");
  send(subject, board, [], 2);
  assertEquals(found(query(subject, "launch")), [`${BOARD}/c2`]);
  assertEquals(found(query(subject, "depends")), [`${BOARD}/c1`]);
  // An untouched block that was never read again is still found.
  assertEquals(found(query(subject, "alpha")), [`${BOARD}/s0`]);
});

Deno.test("search host: a board not read whole before, or with its tags changed, is read whole", () => {
  const subject = host();
  const board = liveBoard();
  // Never read whole: the few blocks named stand for the board, so all of it is read.
  send(subject, board, ["s0"]);
  assertEquals(subject.host.size, 4);
  board.setTag({ id: "t1", name: "Hazard", color: "red" });
  board.commit("rename");
  send(subject, board, [], 2);
  assertEquals(found(query(subject, "hazard")), [`${BOARD}/s0`]);
  assertEquals(found(query(subject, "risk")), []);
  // Forgetting the board forgets what was read of it, so the next few blocks read it whole.
  subject.host.receive({ type: "search.forget", id: 3, board: BOARD, discard: false }, 3);
  send(subject, board, ["s1"], 4);
  assertEquals(subject.host.size, 4);
});

Deno.test("search host: hostile names in a change's blocks are only names", async () => {
  await expectPrototypeUntouched(() => {
    const subject = host();
    const board = liveBoard();
    send(subject, board, null);
    const hostile = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    // A connector's id among them is read again as the connector, not removed.
    send(subject, board, [...hostile, "c1"], 2);
    assertEquals(subject.replies.at(-1)?.type, "search.indexed");
    assertEquals(subject.host.size, 4);
    assertEquals(found(query(subject, "depends")), [`${BOARD}/c1`]);
  });
});

/**
 * The bytes of a board of `count` stickies, each reading `sticky <index>` and a shared word.
 */
function largeBoard(count: number, word: string): Uint8Array {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    const text = `sticky${index} ${word}`;
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 250, y: 0, w: 200, h: 200, text });
  }
  board.commit("stickies");
  return board.document.exportSnapshot();
}

Deno.test("search host: a large board is read in slices, queries answered between them", async () => {
  const subject = host();
  const state = largeBoard(3_000, "meadow");
  subject.host.receive(
    { type: "search.board", id: 1, board: BOARD, vault: VAULT, state, only: null },
    1,
  );
  // The read outlasts its first slice: nothing is answered yet, and a query is answered at once
  // from the blocks read so far.
  assertEquals(subject.replies.length, 0);
  const early = query(subject, "meadow");
  assert(early.type === "search.answer" && early.total > 0 && early.total < 3_000);
  // A change and a forget sent meanwhile wait their turn, in order.
  subject.host.receive(
    { type: "search.blocks", id: 2, board: BOARD, set: [STICKY], removed: [] },
    2,
  );
  subject.host.receive({ type: "search.forget", id: 3, board: OTHER, discard: false }, 3);
  await subject.host.settled();
  const order = subject.replies.filter((reply) => reply.type !== "search.answer").map((reply) =>
    reply.id
  );
  assertEquals(order, [1, 2, 3]);
  assertEquals(subject.replies.find((reply) => reply.id === 1), {
    type: "search.indexed",
    id: 1,
    board: BOARD,
    blocks: 3_000,
  });
  assertEquals(found(query(subject, "zebra")), [`${BOARD}/s9`]);
  // The change, run after the read, replaced s9's words.
  const late = query(subject, "meadow");
  assertEquals(late.type === "search.answer" ? late.total : -1, 2_999);
});

/**
 * Bytes that read as bytes until `failing` is set, then fail whatever looks at their length.
 */
let failing = false;
class FailingBytes extends Uint8Array {
  override get length(): number {
    if (failing) throw new Error("the bytes failed");
    return super.length;
  }
}

Deno.test("search host: a waiting request refused when its turn comes is answered in order, and the rest still run", async () => {
  const subject = host();
  subject.host.receive(
    {
      type: "search.board",
      id: 1,
      board: BOARD,
      vault: VAULT,
      state: largeBoard(3_000, "meadow"),
      only: null,
    },
    1,
  );
  // Accepted, and waiting behind the read; its bytes fail by the time its turn comes.
  const state = new FailingBytes(boardBytes(["kept"]));
  subject.host.receive({
    type: "search.board",
    id: 2,
    board: OTHER,
    vault: VAULT,
    state,
    only: null,
  }, 2);
  failing = true;
  subject.host.receive(
    { type: "search.blocks", id: 3, board: OTHER, set: [STICKY], removed: [] },
    3,
  );
  await subject.host.settled();
  failing = false;
  const replies = subject.replies.filter((reply) => reply.type !== "search.answer");
  assertEquals(replies.map((reply) => reply.id), [1, 2, 3]);
  const failed = replies[1];
  assert(failed?.type === "error" && failed.code === "invalid_message", JSON.stringify(failed));
  assertEquals(found(query(subject, "zebra")), [`${OTHER}/s9`]);
});

Deno.test("search host: a board read whole again keeps every block findable while it is read", async () => {
  const subject = host();
  subject.host.receive(
    {
      type: "search.board",
      id: 1,
      board: BOARD,
      vault: VAULT,
      state: largeBoard(3_000, "meadow"),
      only: null,
    },
    1,
  );
  await subject.host.settled();
  // Read again whole (the board was replaced): the old blocks stay until each is read again,
  // so a query meanwhile finds every block, as it was or as it now is.
  subject.host.receive(
    {
      type: "search.board",
      id: 2,
      board: OTHER,
      vault: VAULT,
      state: largeBoard(10, "x"),
      only: null,
    },
    2,
  );
  await subject.host.settled();
  subject.host.receive(
    {
      type: "search.board",
      id: 3,
      board: BOARD,
      vault: VAULT,
      state: largeBoard(2_000, "orchard"),
      only: null,
    },
    3,
  );
  const during = query(subject, "sticky1999");
  assert(during.type === "search.answer" && during.hits[0]?.id === "s1999");
  await subject.host.settled();
  // Blocks the board no longer has went first; the rest were each replaced.
  const after = query(subject, "meadow");
  assertEquals(after.type === "search.answer" ? after.total : -1, 0);
  const orchard = query(subject, "orchard", { boards: [BOARD] });
  assertEquals(orchard.type === "search.answer" ? orchard.total : -1, 2_000);
});
