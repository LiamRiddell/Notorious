import "#sticky-core";
// The table kind, whose pointer at its dataset this thread writes on the boards (#1675).
import "#every-plugin-model";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { eventually, expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { applyContentEdits, Board, createContentDocument, joinContentType } from "@notorious/model";
import { FIXTURE_CARDS } from "#content-fixtures";
import { NotFoundError } from "@notorious/validation/errors";
import {
  type ActivityChange,
  MAX_SEARCH_BLOCKS,
  ProtocolError,
  type SearchResults,
  type WorkerChannel,
} from "@notorious/protocol";
import {
  MAX_SEARCH_RESTARTS,
  SearchService,
  searchThread,
  touchedBlocks,
} from "../src/searchService.ts";
import { startThread } from "../src/threads.ts";

const FIRST = "01JB8Q00000000000000000BEN";
const SECOND = "01JB8Q00000000000000000XYZ";
const THIRD = "01JB8Q00000000000000000ABC";
const VAULT = "01JB8Q00000000000000000VAT";

/**
 * A change report naming `blocks`, as the activity stream carries it; `count` blocks touched.
 */
function change(blocks: string[], count = blocks.length): ActivityChange {
  return {
    board: FIRST,
    seq: 1,
    at: 0,
    author: null,
    thread: null,
    note: null,
    blocks,
    blockCount: count,
    counts: {
      blocks: { added: 0, changed: count, removed: 0 },
      connectors: { added: 0, changed: 0, removed: 0 },
    },
  };
}

/**
 * A board of one sticky per text, `s0` upwards.
 */
function boardOf(texts: readonly string[]): Board {
  const board = Board.create();
  texts.forEach((text, index) => {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 300, y: 0, w: 200, h: 200, text });
  });
  board.commit("texts");
  return board;
}

/**
 * Starts the real search worker, counting how many times it started.
 */
function counted(): { start: () => Promise<WorkerChannel>; started: WorkerChannel[] } {
  const started: WorkerChannel[] = [];
  const start = async () => {
    const channel =
      (await startThread(searchThread(null), { vault: ".", searchIndex: "." })).channel;
    started.push(channel);
    return channel;
  };
  return { start, started };
}

/**
 * A search service over boards kept in memory, by id, in one vault, VAULT.
 */
function serviceOf(
  boards: Map<string, Board>,
  start?: () => Promise<WorkerChannel>,
): SearchService {
  return new SearchService({
    history: (_vault, board) => {
      const found = boards.get(board);
      if (found === undefined) {
        return Promise.reject(new NotFoundError({ message: "no such board" }));
      }
      return Promise.resolve(found.document.exportSnapshot());
    },
    pauseMs: 5,
    ...(start === undefined ? {} : { startWorker: start }),
  });
}

/**
 * The ids `query` finds on `boards`, best first.
 */
async function found(service: SearchService, query: string, boards: string[]): Promise<string[]> {
  await service.idle();
  const results = await service.query({ query, limit: 50, boards, kinds: null });
  return results.hits.map((hit) => `${hit.board === FIRST ? "1" : "2"}/${hit.id}`);
}

Deno.test("touched blocks: every block a batch named, once, or null past what a report names", () => {
  assertEquals(touchedBlocks([]), new Set());
  assertEquals(touchedBlocks([change(["a", "b"]), change(["b", "c"])]), new Set(["a", "b", "c"]));
  assertEquals(touchedBlocks([change([], 0)]), new Set());
  assertEquals(touchedBlocks([change(["a"]), change(["b"], 51)]), null);
  for (const word of PROTOTYPE_WORDS) assert(touchedBlocks([change([word])])?.has(word));
});

Deno.test("search service: its worker's memory is measured once it runs, and null before and after", async () => {
  const boards = new Map([[FIRST, boardOf(["alpha", "beta"])]]);
  const service = serviceOf(boards);
  // No worker has started: there is nothing to measure.
  assertEquals(await service.measure(), null);
  service.watchVault(VAULT, [FIRST]);
  await service.idle();
  const memory = await service.measure();
  assert(memory !== null && memory.blocks === 2 && memory.heapBytes > 0);
  await service.close();
  // A service that was closed measures nothing and starts no worker.
  assertEquals(await service.measure(), null);
});

Deno.test("search service: reads every board of a vault, then answers from them", async () => {
  const boards = new Map([[FIRST, boardOf(["alpha", "beta"])], [SECOND, boardOf(["alpha"])]]);
  const service = serviceOf(boards);
  try {
    service.watchVault(VAULT, [FIRST, SECOND]);
    // Asked at once, the boards are still waiting: the answer says so.
    const early = await service.query({ query: "alpha", limit: 5, boards: [FIRST], kinds: null });
    assertEquals(early.reading, 1);
    assertEquals((await found(service, "alpha", [FIRST, SECOND])).sort(), ["1/s0", "2/s0"]);
    assertEquals(await found(service, "alpha", [SECOND]), ["2/s0"]);
    const later = await service.query({ query: "alpha", limit: 5, boards: [FIRST], kinds: null });
    assertEquals(later.reading, 0);
  } finally {
    await service.close();
  }
});

Deno.test("search service: a change reads again every block changed since the last read", async () => {
  const board = boardOf(["alpha", "beta"]);
  const service = serviceOf(new Map([[FIRST, board]]));
  try {
    service.watchVault(VAULT, [FIRST]);
    await service.idle();
    board.insertText("s0", 0, "orchard ");
    board.insertText("s1", 0, "meadow ");
    board.commit("both");
    // The report names s0 only, as when a second change's report is still on its way: the
    // board's own history says s1 changed too, so both are read (ADR-0154).
    service.changed(VAULT, FIRST, [change(["s0"])]);
    assertEquals(await found(service, "orchard", [FIRST]), ["1/s0"]);
    assertEquals(await found(service, "meadow", [FIRST]), ["1/s1"]);
    // A report naming fewer blocks than it touched reads the board whole, to the same answer.
    service.changed(VAULT, FIRST, [change(["s0"], 60)]);
    assertEquals(await found(service, "meadow", [FIRST]), ["1/s1"]);
  } finally {
    await service.close();
  }
});

Deno.test("search service: changes gathered past the most a read names read the board whole", async () => {
  const board = boardOf(["alpha"]);
  const service = serviceOf(new Map([[FIRST, board]]));
  try {
    service.watchVault(VAULT, [FIRST]);
    await service.idle();
    board.insertText("s0", 0, "orchard ");
    board.commit("edit");
    const many = Array.from({ length: 50 }, (_unused, index) => `x${index}`);
    const reports = Array.from(
      { length: MAX_SEARCH_BLOCKS / 50 + 1 },
      (_unused, round) => change(many.map((id) => `${id}r${round}`)),
    );
    service.changed(VAULT, FIRST, reports);
    assertEquals(await found(service, "orchard", [FIRST]), ["1/s0"]);
  } finally {
    await service.close();
  }
});

Deno.test("search service: a board gone from its vault, or a vault closed, is forgotten", async () => {
  const boards = new Map([[FIRST, boardOf(["alpha"])], [SECOND, boardOf(["alpha"])]]);
  const service = serviceOf(boards);
  try {
    service.watchVault(VAULT, [FIRST, SECOND]);
    assertEquals((await found(service, "alpha", [FIRST, SECOND])).length, 2);
    service.watchVault(VAULT, [SECOND]);
    assertEquals(await found(service, "alpha", [FIRST, SECOND]), ["2/s0"]);
    service.forgetVault(VAULT);
    assertEquals(await found(service, "alpha", [FIRST, SECOND]), []);
    // A change to a vault no longer watched is not read.
    service.changed(VAULT, SECOND, [change(["s0"])]);
    assertEquals(await found(service, "alpha", [FIRST, SECOND]), []);
  } finally {
    await service.close();
  }
});

Deno.test("search service: a board its vault cannot give is skipped, and the rest are read", async () => {
  const boards = new Map([[SECOND, boardOf(["alpha"])]]);
  const service = serviceOf(boards);
  try {
    service.watchVault(VAULT, [FIRST, SECOND, THIRD]);
    assertEquals(await found(service, "alpha", [FIRST, SECOND, THIRD]), ["2/s0"]);
  } finally {
    await service.close();
  }
});

Deno.test("search service: a query on no boards answers nothing without starting the worker", async () => {
  const { start, started } = counted();
  const service = serviceOf(new Map(), start);
  try {
    const results = await service.query({ query: "alpha", limit: 5, boards: [], kinds: null });
    assertEquals(results, {
      total: 0,
      hits: [],
      words: [],
      reading: 0,
      savedIndexOff: false,
      pointedTotal: 0,
      pointed: [],
    });
    assertEquals(started.length, 0);
  } finally {
    await service.close();
  }
});

Deno.test("search service: a worker that stopped is started again and reads every board", async () => {
  const { start, started } = counted();
  const board = boardOf(["alpha"]);
  const service = serviceOf(new Map([[FIRST, board]]), start);
  try {
    service.watchVault(VAULT, [FIRST]);
    assertEquals(await found(service, "alpha", [FIRST]), ["1/s0"]);
    started[0]?.close();
    // The next read finds the worker gone: it starts again and reads the board whole.
    service.changed(VAULT, FIRST, [change(["s0"])]);
    await service.idle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assertEquals(await found(service, "alpha", [FIRST]), ["1/s0"]);
    assertEquals(started.length, 2);
  } finally {
    await service.close();
  }
});

Deno.test("search service: a worker that keeps stopping is given up on, and search refused", async () => {
  const { start, started } = counted();
  const failing = async () => {
    const channel = await start();
    channel.close();
    return channel;
  };
  const service = serviceOf(new Map([[FIRST, boardOf(["alpha"])]]), failing);
  try {
    service.watchVault(VAULT, [FIRST]);
    // Each start waits for a new worker's first ping, seconds apiece on a busy machine (#1359),
    // so the wait is for the last start itself. The read that start failed gives search up
    // before the read ends, so once nothing is being read, the count says search gave up.
    await eventually(async () => {
      await service.idle();
      return started.length > MAX_SEARCH_RESTARTS;
    }, "the last start of the search worker");
    await assertRejects(
      () => service.query({ query: "alpha", limit: 5, boards: [FIRST], kinds: null }),
      ProtocolError,
      "search stopped",
    );
    assertEquals(started.length, MAX_SEARCH_RESTARTS + 1);
  } finally {
    await service.close();
  }
});

Deno.test("search service: once closed it reads nothing and answers nothing", async () => {
  const { start, started } = counted();
  const service = serviceOf(new Map([[FIRST, boardOf(["alpha"])]]), start);
  service.watchVault(VAULT, [FIRST]);
  await service.close();
  service.watchVault(VAULT, [FIRST]);
  service.changed(VAULT, FIRST, [change(["s0"])]);
  await service.idle();
  assertEquals(started.length, 0);
  await assertRejects(
    () => service.query({ query: "alpha", limit: 5, boards: [FIRST], kinds: null }),
    ProtocolError,
  );
});

Deno.test("search service: hostile names reach no lookup", async () => {
  await expectPrototypeUntouched(async () => {
    const board = boardOf(["alpha"]);
    const service = serviceOf(new Map([[FIRST, board]]));
    try {
      for (const word of PROTOTYPE_WORDS) {
        service.changed(word, FIRST, [change([word])]);
        service.forgetVault(word);
      }
      service.watchVault(VAULT, [FIRST]);
      service.changed(VAULT, FIRST, [change(PROTOTYPE_WORDS.slice(0, 3))]);
      assertEquals(await found(service, "alpha", [FIRST]), ["1/s0"]);
    } finally {
      await service.close();
    }
  });
});

Deno.test("search service: a board read again is read whole, and only a board it holds", async () => {
  const board = boardOf(["alpha"]);
  const service = serviceOf(new Map([[FIRST, board]]));
  try {
    service.readAgain(VAULT, FIRST);
    await service.idle();
    service.watchVault(VAULT, [FIRST]);
    assertEquals(await found(service, "alpha", [FIRST]), ["1/s0"]);
    board.insertText("s0", 0, "orchard ");
    board.commit("edit");
    // No report names the block: reading the board again finds it all the same.
    service.readAgain(VAULT, FIRST);
    assertEquals(await found(service, "orchard", [FIRST]), ["1/s0"]);
    service.readAgain(VAULT, SECOND);
    service.readAgain("other", FIRST);
    await service.idle();
  } finally {
    await service.close();
  }
});

/**
 * A search service over `boards` that keeps its index in `folder`, its worker fenced to it, whose
 * history reads wait until `released` resolves, and whose worker starts only once `begun` does.
 */
function savingService(
  boards: Map<string, Board>,
  folder: string,
  released: Promise<void> = Promise.resolve(),
  reads: string[] = [],
  begun: Promise<void> = Promise.resolve(),
): SearchService {
  return new SearchService({
    history: async (_vault, board) => {
      reads.push(board);
      await released;
      const found = boards.get(board);
      if (found === undefined) throw new NotFoundError({ message: "no such board" });
      return found.document.exportSnapshot();
    },
    folder,
    startWorker: async () => {
      await begun;
      return (await startThread(searchThread(folder), { vault: ".", searchIndex: folder })).channel;
    },
    pauseMs: 5,
  });
}

/**
 * The names of the files saved for VAULT's boards in the search index `folder`, sorted.
 */
async function savedBoards(folder: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(join(folder, VAULT))) names.push(entry.name);
  return names.sort();
}

/**
 * Reads FIRST and SECOND of `boards` into a service keeping its index in `folder`, closes it,
 * and checks that the close answered only once both boards' entries were saved there.
 */
async function saveBoards(boards: Map<string, Board>, folder: string): Promise<void> {
  const first = savingService(boards, folder);
  first.watchVault(VAULT, [FIRST, SECOND]);
  assertEquals((await found(first, "alpha", [FIRST, SECOND])).length, 2);
  await first.close();
  assertEquals(await savedBoards(folder), [`${SECOND}.segment`, `${FIRST}.segment`].sort());
}

/**
 * Asks `service` for "alpha" on all three boards until it finds both saved boards and counts
 * at most THIRD as waiting, answering what it found then.
 */
function savedAnswer(service: SearchService): Promise<SearchResults> {
  const request = { query: "alpha", limit: 5, boards: [FIRST, SECOND, THIRD], kinds: null };
  return eventually(async () => {
    const answer = await service.query(request);
    return answer.total >= 2 && answer.reading <= 1 ? answer : null;
  }, "answers from both saved boards");
}

Deno.test("search service: a vault attached again answers from its saved boards at once", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-" }));
  const folder = join(root, "search");
  const boards = new Map([[FIRST, boardOf(["alpha", "beta"])], [SECOND, boardOf(["alpha"])]]);
  try {
    // Closing saves what the worker holds, and answers only once both boards reached the folder.
    await saveBoards(boards, folder);
    let release = () => {};
    const released = new Promise<void>((resolve) => release = resolve);
    const reads: string[] = [];
    const second = savingService(boards, folder, released, reads);
    try {
      second.watchVault(VAULT, [FIRST, SECOND, THIRD]);
      // No history has been read yet: the answers come from the saved boards. A query counts the
      // boards still waiting before the worker answers, so for a moment it can find the saved
      // boards and still count them as waiting; ask again until both settle. The first query
      // waits for the new worker's first ping, which takes seconds on a busy machine, so the test
      // waits for the answer itself: a 5 s guess ran out before the worker had loaded (#1359).
      const results = await savedAnswer(second);
      assertEquals(results.total, 2);
      // Only the board with nothing saved is still waiting for its first read.
      assertEquals(results.reading, 1);
      release();
      assertEquals((await found(second, "alpha", [FIRST, SECOND, THIRD])).sort(), ["1/s0", "2/s0"]);
      assertEquals(new Set(reads), new Set([FIRST, SECOND, THIRD]));
    } finally {
      release();
      await second.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("search service: a worker slow to start answers from the saved boards once it has", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-" }));
  const folder = join(root, "search");
  const boards = new Map([[FIRST, boardOf(["alpha", "beta"])], [SECOND, boardOf(["alpha"])]]);
  try {
    await saveBoards(boards, folder);
    let begin = () => {};
    const begun = new Promise<void>((resolve) => begin = resolve);
    let release = () => {};
    const released = new Promise<void>((resolve) => release = resolve);
    // The worker's start is held, as a busy machine holds a worker's first ping (#1359).
    const second = savingService(boards, folder, released, [], begun);
    try {
      second.watchVault(VAULT, [FIRST, SECOND, THIRD]);
      let answered = false;
      const early = second.query({ query: "alpha", limit: 5, boards: [FIRST], kinds: null })
        .then((answer) => {
          answered = true;
          return answer;
        });
      await new Promise((resolve) => setTimeout(resolve, 50));
      // A query asked while the worker starts waits for it, then says honestly that the board it
      // asked for was still waiting when it asked.
      assert(!answered, "the query answered before the worker started");
      begin();
      assertEquals((await early).reading, 1);
      const results = await savedAnswer(second);
      assertEquals([results.total, results.reading], [2, 1]);
      release();
      assertEquals((await found(second, "alpha", [FIRST, SECOND, THIRD])).sort(), ["1/s0", "2/s0"]);
    } finally {
      begin();
      release();
      await second.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("search service: an edit made while a vault was closed is found after it opens", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-" }));
  const folder = join(root, "search");
  const board = boardOf(["alpha", "beta"]);
  const boards = new Map([[FIRST, board]]);
  try {
    // The vault is read, then let go, which saves its board.
    const first = savingService(boards, folder);
    first.watchVault(VAULT, [FIRST]);
    await first.idle();
    first.forgetVault(VAULT);
    await first.close();
    board.insertText("s1", 0, "orchard ");
    board.removeBlock("s0");
    board.commit("while closed");
    const second = savingService(boards, folder);
    try {
      second.watchVault(VAULT, [FIRST]);
      assertEquals(await found(second, "orchard", [FIRST]), ["1/s1"]);
      assertEquals(await found(second, "alpha", [FIRST]), []);
    } finally {
      await second.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("search service: a board removed from its vault leaves nothing saved", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-" }));
  const folder = join(root, "search");
  const boards = new Map([[FIRST, boardOf(["alpha"])], [SECOND, boardOf(["beta"])]]);
  try {
    const service = savingService(boards, folder);
    service.watchVault(VAULT, [FIRST, SECOND]);
    await service.idle();
    service.watchVault(VAULT, [SECOND]);
    await service.close();
    const names = [...Deno.readDirSync(join(folder, VAULT))].map((entry) => entry.name);
    assertEquals(names, [`${SECOND}.segment`]);
  } finally {
    await removeWithRetry(root);
  }
});

const DATASET = "01JB8Q0000000000000000DATA";

joinContentType("timers", FIXTURE_CARDS);

/**
 * A board showing the dataset in a table, `id` the table's block.
 */
function datasetBoard(id: string): Board {
  const board = Board.create();
  const table = { id, kind: "table" as const, x: 0, y: 0, w: 400, h: 200, title: "Budget" };
  board.addBlock({ ...table, content: { asset: DATASET } });
  board.commit("a table of the dataset");
  return board;
}

Deno.test("search service: a word in a dataset shown on two boards is found once, under both blocks", async () => {
  const boards = new Map([
    [FIRST, datasetBoard("t1")],
    [SECOND, datasetBoard("t2")],
    [THIRD, boardOf(["harbor"])],
  ]);
  const service = serviceOf(boards);
  try {
    service.watchVault(VAULT, [FIRST, SECOND, THIRD]);
    await found(service, "budget", [FIRST, SECOND]);
    // The content actor's entries for the dataset: a row each, more than one message's worth.
    const entries = Array.from(
      { length: 12_000 },
      (_, at) => ({ key: `r${at}`, text: `row ${at}` }),
    );
    entries[4] = { key: "r4", text: "harbor budget" };
    entries[11_999] = { key: "r11999", text: "lighthouse" };
    await service.content(VAULT, DATASET, "v.1", entries);
    const both = await eventually(
      async () => {
        const answer = await service.query({
          query: "harbor",
          limit: 5,
          boards: [FIRST, SECOND],
          kinds: null,
        });
        return answer.pointed.length > 0 ? answer : null;
      },
      "the dataset's entries",
      8_000,
    );
    assertEquals(both.pointedTotal, 1);
    assertEquals(both.pointed.map((hit) => [hit.asset, hit.entry]), [[DATASET, "r4"]]);
    assertEquals(
      both.pointed[0]?.blocks.map((block) => `${block.board}/${block.id}`).sort(),
      [`${FIRST}/t1`, `${SECOND}/t2`].sort(),
    );
    assertEquals(both.hits, [], "the word is not on either board");
    // A row past the first message's entries is found too: the later messages added, not replaced.
    const late = await service.query({
      query: "lighthouse",
      limit: 5,
      boards: [FIRST],
      kinds: null,
    });
    assertEquals(late.pointed.map((hit) => hit.entry), ["r11999"]);
    // One board asked: its block alone. A board showing no block of it: no match at all.
    const one = await service.query({ query: "harbor", limit: 5, boards: [FIRST], kinds: null });
    assertEquals(one.pointed[0]?.blocks.map((block) => block.id), ["t1"]);
    const elsewhere = await service.query({
      query: "harbor",
      limit: 5,
      boards: [THIRD],
      kinds: null,
    });
    assertEquals([elsewhere.pointed, elsewhere.pointedTotal], [[], 0]);
    assertEquals(elsewhere.hits.length, 1, "the third board's own sticky");
    // New entries replace the old: the word gone from the dataset is found no more.
    await service.content(VAULT, DATASET, "v.2", [{ key: "r4", text: "calm sea" }]);
    const gone = await service.query({
      query: "harbor",
      limit: 5,
      boards: [FIRST, SECOND],
      kinds: null,
    });
    assertEquals(gone.pointed, []);
  } finally {
    await service.close();
  }
});

Deno.test("search service: hostile content is refused by the worker and logged, never thrown", async () => {
  const service = serviceOf(new Map([[FIRST, datasetBoard("t1")]]));
  try {
    service.watchVault(VAULT, [FIRST]);
    await found(service, "budget", [FIRST]);
    for (
      const [asset, version] of [["__proto__", "v.1"], ["../../escape/00000000000000", "v.1"], [
        DATASET,
        "v/../1",
      ]]
    ) {
      await service.content(VAULT, asset ?? "", version ?? "", [{ key: "r1", text: "harbor" }]);
    }
    await service.content(VAULT, DATASET, "v.1", [{ key: "<script>", text: "harbor" }]);
    const answer = await service.query({ query: "harbor", limit: 5, boards: [FIRST], kinds: null });
    assertEquals(answer.pointed, [], "nothing hostile was kept");
  } finally {
    await service.close();
  }
});

Deno.test("search service: a vault's dataset no one opened here is found after it attaches (#2079)", async () => {
  const boards = new Map([[FIRST, datasetBoard("t1")]]);
  const service = serviceOf(boards);
  const reads: string[] = [];
  const state = (() => {
    const document = createContentDocument(FIXTURE_CARDS, 1);
    applyContentEdits(document, FIXTURE_CARDS, [
      { operation: "set", root: "cells", key: "r1", value: "lighthouse" },
    ]);
    document.commit("seed");
    return document.exportSince(null);
  })();
  const thread = {
    assetRequest: () =>
      Promise.resolve({
        assets: [{
          id: DATASET,
          kind: "document",
          type: FIXTURE_CARDS.type,
          group: "document",
          bytes: 1,
          name: "Budget",
          addedBy: "person",
          added: 0,
          project: null,
          trashed: false,
        }],
        next: null,
      }),
    contentVersions: (documents: readonly string[]) =>
      Promise.resolve(new Map(documents.map((id) => [id, "c.1"]))),
    readContent: (document: string) => {
      reads.push(document);
      return Promise.resolve(state);
    },
  };
  const vault = { id: VAULT, thread };
  const pool = { get: () => Promise.resolve({ holdersOf: () => [] }), feedSearch: () => {} };
  service.takeContent(pool, () => vault, (id) => (id === VAULT ? vault : null));
  try {
    service.watchVault(VAULT, [FIRST]);
    const found = await eventually(
      async () => {
        const answer = await service.query({
          query: "lighthouse",
          limit: 5,
          boards: [FIRST],
          kinds: null,
        });
        return answer.pointed.length > 0 ? answer : null;
      },
      "the walked dataset",
      20_000,
    );
    assertEquals(found.pointed[0]?.blocks.map((block) => block.id), ["t1"]);
    assertEquals(reads, [DATASET], "read once");
    // Attached again at the same version: the walk reads nothing.
    service.forgetVault(VAULT);
    service.watchVault(VAULT, [FIRST]);
    await service.idle();
    await new Promise((resolve) => setTimeout(resolve, 300));
    assertEquals(reads, [DATASET], "nothing stale, nothing read");
  } finally {
    await service.close();
  }
});
