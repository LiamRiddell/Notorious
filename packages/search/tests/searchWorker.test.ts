import { assert, assertEquals, assertRejects } from "@std/assert";
import { eventually } from "#test-kit";
import { join } from "@std/path";
import { Board } from "@notorious/model";
import { ProtocolError, WorkerChannel, type WorkerLike } from "@notorious/protocol";
import { SEARCH_WORKER_URL } from "../module.ts";
import { SearchClient } from "../src/searchClient.ts";

const BOARD = "01JB8Q00000000000000000BEN";
const VAULT = "01JB8Q00000000000000000VAT";
const EVERYTHING = { limit: 20, boards: null, kinds: null };

/**
 * How long a fresh worker has for its first answer, as the core's `THREAD_START_TIMEOUT_MS`
 * gives it: that answer waits for the worker's code to load, which on a busy machine takes far
 * longer than the 5 s a later request has (#1260).
 */
const FIRST_ANSWER_MS = 30_000;

/**
 * The search worker with no permissions at all, or allowed only `folder`: it works on the bytes
 * and blocks it is sent, and keeps its entries in its folder. It is answered once its code has
 * loaded, as the core starts each of its threads, so later requests have their usual time.
 */
async function start(folder: string | null = null): Promise<WorkerChannel> {
  const channel = opened(folder);
  try {
    await channel.ping(FIRST_ANSWER_MS);
  } catch (error) {
    channel.close();
    throw error;
  }
  return channel;
}

/**
 * The worker's channel, before its code has loaded.
 */
function opened(folder: string | null): WorkerChannel {
  const grant = folder === null ? false : [folder];
  return new WorkerChannel(
    new Worker(SEARCH_WORKER_URL, {
      type: "module",
      name: "search",
      deno: {
        permissions: {
          read: grant,
          write: grant,
          net: false,
          env: false,
          run: false,
          ffi: false,
          sys: false,
          import: false,
        },
      },
    }),
  );
}

/**
 * A board of `count` notes, the one at `index` reading `sticky <index>` and a shared word.
 */
function boardOf(count: number): Board {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    const text = `sticky${index} meadow`;
    board.addBlock({ id: `s${index}`, kind: "note", x: index * 250, y: 0, w: 200, h: 200, text });
  }
  board.commit("stickies");
  return board;
}

/**
 * A stand-in thread that answers every message with what `answer` makes of it.
 */
function fakeThread(answer: (message: Record<string, unknown>) => unknown): WorkerLike {
  const thread: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message) {
      const data = answer({ ...message });
      queueMicrotask(() => thread.onmessage?.(new MessageEvent("message", { data })));
    },
    terminate() {},
  };
  return thread;
}

Deno.test("search worker: answers pings as search, with no permissions", async () => {
  const channel = await start();
  try {
    const pong = await channel.ping();
    assertEquals(pong.role, "search");
    assert(Object.values(pong.permissions).every((grant) => grant === "restricted"));
  } finally {
    channel.close();
  }
});

Deno.test("search worker: reads a board, follows its changes and forgets it", async () => {
  const channel = await start();
  const client = new SearchClient(channel);
  try {
    const board = boardOf(50);
    const bytes = board.document.exportSnapshot();
    assertEquals((await client.board(VAULT, BOARD, bytes)).blocks, 50);
    // The worker read a copy: the caller's bytes are its own still.
    assertEquals(bytes, board.document.exportSnapshot());
    // The exact word ranks first; one typo away, `sticky1` and the rest follow.
    const first = await client.query("sticky7", EVERYTHING);
    assertEquals(first.hits[0]?.id, "s7");
    assertEquals((await client.query("meadow", EVERYTHING)).total, 50);
    const edited = { id: "s7", kind: "note", title: "", text: "orchard" };
    assertEquals((await client.blocks(BOARD, [edited], ["s8"])).blocks, 49);
    assertEquals((await client.query("orch", EVERYTHING)).hits.map((hit) => hit.id), ["s7"]);
    const removed = await client.query("sticky8", { ...EVERYTHING, limit: 1_000 });
    assert(!removed.hits.some((hit) => hit.id === "s8"));
    assertEquals((await client.forget(BOARD)).blocks, 0);
    assertEquals((await client.query("meadow", EVERYTHING)).total, 0);
  } finally {
    channel.close();
  }
});

Deno.test("search worker: a refused request rejects by name and the worker keeps going", async () => {
  const channel = await start();
  const client = new SearchClient(channel);
  try {
    await client.blocks(BOARD, [{ id: "n1", kind: "note", title: "", text: "kept" }], []);
    await assertRejects(
      () => client.board(VAULT, BOARD, new Uint8Array([9, 9, 9])),
      ProtocolError,
      "could not be read",
    );
    await assertRejects(
      () => client.query("kept", { limit: 0, boards: null, kinds: null }),
      ProtocolError,
      "limit",
    );
    await assertRejects(
      () => channel.call({ type: "search.__proto__", board: BOARD }),
      ProtocolError,
      "unknown request type",
    );
    await assertRejects(
      () => client.blocks("../../etc", [], []),
      ProtocolError,
      "board",
    );
    // What it held before the refusals answers as before.
    assertEquals((await client.query("kept", EVERYTHING)).total, 1);
    assertEquals((await channel.ping()).role, "search");
  } finally {
    channel.close();
  }
});

Deno.test("search worker: a large board reads within its time", async () => {
  const channel = await start();
  const client = new SearchClient(channel);
  try {
    const board = boardOf(2_000);
    const indexed = await client.board(VAULT, BOARD, board.document.exportSnapshot());
    assertEquals(indexed.blocks, 2_000);
    assertEquals((await client.query("sticky1999", EVERYTHING)).hits[0]?.id, "s1999");
  } finally {
    channel.close();
  }
});

Deno.test("search client: a reply that is not the one asked for is refused", async () => {
  // A worker answering the wrong kind of reply, a reply out of range, and a type it never sends.
  const wrongType = new SearchClient(
    new WorkerChannel(fakeThread((message) => ({
      type: "search.indexed",
      id: message["id"],
      board: BOARD,
      blocks: 0,
    }))),
  );
  await assertRejects(
    () => wrongType.query("x", EVERYTHING),
    ProtocolError,
    "did not answer search.answer",
  );
  const malformed = new SearchClient(
    new WorkerChannel(fakeThread((message) => ({
      type: "search.answer",
      id: message["id"],
      total: -1,
      hits: [],
      words: [],
    }))),
  );
  await assertRejects(() => malformed.query("x", EVERYTHING), ProtocolError, "total");
  const unknown = new SearchClient(
    new WorkerChannel(fakeThread((message) => ({ type: "constructor", id: message["id"] }))),
  );
  await assertRejects(() => unknown.forget(BOARD), ProtocolError, "unknown reply type");
});

Deno.test("search worker: keeps a board's entries in its folder and loads them when started again", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-" }));
  const folder = join(root, "search");
  try {
    const first = await start(folder);
    const client = new SearchClient(first);
    await client.start(folder);
    await client.board(VAULT, BOARD, boardOf(20).document.exportSnapshot());
    assertEquals((await client.save()).boards, 1);
    first.close();
    const names = [...Deno.readDirSync(join(folder, VAULT))].map((entry) => entry.name);
    assertEquals(names, [`${BOARD}.segment`]);
    const second = await start(folder);
    try {
      const again = new SearchClient(second);
      await again.start(folder);
      assertEquals((await again.load(VAULT, [BOARD])).boards, [BOARD]);
      // Near spellings match too (`sticky1` is one edit away); the exact word ranks first.
      assertEquals((await again.query("sticky7", EVERYTHING)).hits[0]?.id, "s7");
      // The board removed from its vault: its saved entries go with it.
      await again.forget(BOARD, true);
      await again.save();
      // Windows lists a removed file until every program that opened it (a virus scanner on a
      // busy machine, say) lets go, so the test waits for the folder to be empty (#1223).
      await eventually(
        () => [...Deno.readDirSync(join(folder, VAULT))].length === 0,
        "the board's saved entries removed",
      );
    } finally {
      second.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("search worker: told a folder outside its own, it saves and loads nothing there", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-" }));
  const allowed = join(root, "search");
  const outside = join(root, "elsewhere");
  const channel = await start(allowed);
  try {
    const client = new SearchClient(channel);
    await client.start(outside);
    await client.board(VAULT, BOARD, boardOf(3).document.exportSnapshot());
    assertEquals((await client.save()).boards, 0);
    assertEquals((await client.load(VAULT, [BOARD])).boards, []);
    // The index still answers from memory; nothing was written anywhere.
    assertEquals((await client.query("sticky1", EVERYTHING)).hits[0]?.id, "s1");
    assertEquals([...Deno.readDirSync(root)], []);
  } finally {
    channel.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("search worker: a query sent while a large board is read is answered before the read ends", async () => {
  const channel = await start();
  try {
    const client = new SearchClient(channel);
    const state = boardOf(10_000).document.exportSnapshot();
    let readEnded = 0;
    const reading = client.board(VAULT, BOARD, state).then((reply) => {
      readEnded = performance.now();
      return reply;
    });
    // Give the worker the board before asking, so the query arrives mid-read.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const asked = performance.now();
    const answer = await client.query("meadow", EVERYTHING);
    const answered = performance.now();
    assertEquals((await reading).blocks, 10_000);
    // The query was answered while the board was still being read: before the read ended, and
    // from an index that did not hold the whole board yet. Both are about order, not how fast
    // the machine is, so a busy machine cannot fail them (#1223); the time is in the message.
    const took = `${(answered - asked).toFixed(0)} ms`;
    assert(readEnded > answered, `the query waited for the whole board (${took})`);
    assert(answer.total < 10_000, `the query saw the whole board (${took})`);
  } finally {
    channel.close();
  }
});
