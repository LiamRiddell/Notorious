/**
 * @module
 * The page's search over the vault on screen (ADR-0478), on a search service that answers what it
 * is told and a vault of known boards: a describe reads only the boards the vault holds, at most a
 * page of hits from at most eight boards, in the order asked; a board whose history cannot be read
 * leaves its hits with no text and the rest are still answered; a block the board lost is left
 * out; and a query is narrowed to the vault's boards.
 */
import { assertEquals } from "@std/assert";
import type { SearchDescribeReply } from "@notorious/protocol";
import { MAX_DESCRIBED_BOARDS, PageSearch, type PageSearchService } from "../src/pageSearch.ts";

const VAULT = { id: "v1", boardList: () => [{ id: "b1" }, { id: "b2" }] };

/**
 * A page search over a vault holding `boards`, whose search service answers each describe with
 * `blocks` for the ids asked for (or refuses when `broken` names the board), and remembers the
 * boards it read and the boards a query was narrowed to.
 */
function pageSearchOver(
  boards: readonly string[],
  options: {
    readonly broken?: string;
    readonly lost?: string;
    readonly timed?: { readonly import: number; readonly read: number };
    /**
     * The block ids the worker holds current words of, as a cache answers them (ADR-0501).
     */
    readonly held?: readonly string[];
    /**
     * Whether the worker's cache lookup throws, which the page's search must answer around.
     */
    readonly cacheFails?: boolean;
  } = {},
) {
  // What the service saw: the boards a describe read and the boards each query was narrowed to.
  const read: string[] = [];
  const asked: (readonly string[])[] = [];
  const histories: string[] = [];
  const cacheCalls: string[] = [];
  const service: PageSearchService = {
    pageQuery: (request) => {
      asked.push(request.boards);
      return Promise.resolve({
        total: 0,
        hits: [],
        words: [],
        reading: 0,
        savedIndexOff: false,
        pointedTotal: 0,
        pointed: [],
      });
    },
    describe: (board, state, ids) => {
      // A cache lookup (no history) answers the ids the test says it holds; a read answers them all.
      if (board === options.broken) return Promise.reject(new Error("worker stopped"));
      if (state === null) {
        cacheCalls.push(board);
        if (options.cacheFails === true) return Promise.reject(new Error("the cache failed"));
        const held = ids.filter((id) => options.held?.includes(id) === true);
        return Promise.resolve<SearchDescribeReply>({
          type: "search.describe.answer",
          id: 1,
          blocks: held.map((id) => ({ id, title: `Held ${id}`, text: `held words of ${id}` })),
          missing: ids.filter((id) => !held.includes(id)),
        });
      }
      read.push(board);
      const blocks = ids.filter((id) => id !== options.lost).map((id) => ({
        id,
        title: `Title ${id}`,
        text: `the zyzzyva of ${id} and more words`,
      }));
      return Promise.resolve<SearchDescribeReply>({
        type: "search.describe.answer",
        id: 1,
        blocks,
        ...(options.timed === undefined ? {} : { workerMs: options.timed }),
      });
    },
  };
  const vault = { id: VAULT.id, boardList: () => boards.map((id) => ({ id })) };
  const page = new PageSearch(
    () => service,
    (window) => (window === "main" ? vault : null),
    (_vault, board) => {
      histories.push(board);
      return Promise.resolve(new Uint8Array([1]));
    },
  );
  return { page, read, asked, histories, cacheCalls };
}

Deno.test("page search: a query is narrowed to the boards the vault on screen holds", async () => {
  const { page, asked } = pageSearchOver(["b1", "b2"]);
  await page.query("plan", 20, null, ["b2", "elsewhere"], "main");
  await page.query("plan", 20, null, null, "main");
  await page.query("plan", 20, null, null, "other-window");
  assertEquals(asked, [["b2"], ["b1", "b2"], []]);
});

Deno.test("page search: a describe reads only the vault's boards, in the order asked, and cuts around the words", async () => {
  const { page, read } = pageSearchOver(["b1", "b2"]);
  const hits = await page.describe(
    [
      { board: "b2", id: "x" },
      { board: "stranger", id: "y" },
      { board: "b1", id: "z" },
    ],
    ["zyzzyva"],
    "main",
  );
  assertEquals(hits.map((hit) => `${hit.board}/${hit.id}`), ["b2/x", "b1/z"]);
  assertEquals(hits[0]?.title, "Title x");
  assertEquals(hits[0]?.snippet, "the zyzzyva of x and more words");
  assertEquals(read.sort(), ["b1", "b2"]);
  assertEquals(await page.describe([{ board: "b1", id: "z" }], [], "no-window"), []);
});

Deno.test("page search: a block the board lost is left out and a board that cannot be read leaves its hits with no text", async () => {
  const lost = pageSearchOver(["b1", "b2"], { lost: "gone" });
  assertEquals(
    (await lost.page.describe(
      [{ board: "b1", id: "gone" }, { board: "b1", id: "kept" }],
      [],
      "main",
    ))
      .map((hit) => hit.id),
    ["kept"],
  );
  const broken = pageSearchOver(["b1", "b2"], { broken: "b1" });
  const hits = await broken.page.describe(
    [{ board: "b1", id: "a" }, { board: "b2", id: "b" }],
    ["words"],
    "main",
  );
  assertEquals(hits.map((hit) => [hit.id, hit.title, hit.snippet === ""]), [
    ["a", "", true],
    ["b", "Title b", false],
  ]);
});

Deno.test("page search: a page of hits from at most eight boards is read, the rest answer with no text", async () => {
  const boards = Array.from({ length: 12 }, (_, at) => `b${at}`);
  const { page, read } = pageSearchOver(boards);
  const places = boards.map((board) => ({ board, id: "n" }));
  const hits = await page.describe(places, [], "main");
  assertEquals(read.length, MAX_DESCRIBED_BOARDS);
  // The boards past the eighth keep their hits, with no text.
  assertEquals(hits.length, boards.length);
  assertEquals(hits.filter((hit) => hit.snippet === "").map((hit) => hit.board), boards.slice(8));
  const many = Array.from({ length: 50 }, (_, at) => ({ board: "b0", id: `n${at}` }));
  assertEquals((await page.describe(many, [], "main")).length, 20);
});

Deno.test("page search: a describe keeps where each board's time went, and the worker's own figures are split from the transfer", async () => {
  const { page } = pageSearchOver(["b1", "b2"], { timed: { import: 10, read: 2 } });
  assertEquals(page.lastTimings, [], "none before a describe");
  await page.describe([{ board: "b1", id: "x" }, { board: "b2", id: "y" }], ["words"], "main");
  assertEquals(page.lastTimings.length, 2);
  for (const timing of page.lastTimings) {
    assertEquals([timing.importMs, timing.readMs, timing.stateBytes], [10, 2, 1]);
    assertEquals(timing.transferMs, Math.max(0, timing.callMs - 12), "the rest of the call");
    assertEquals(timing.historyMs >= 0 && timing.callMs >= 0, true);
  }
});

Deno.test("page search: a worker that does not report its time leaves the whole call as transfer, and a board that fails leaves no timing", async () => {
  const { page } = pageSearchOver(["b1", "b2"], { broken: "b2" });
  await page.describe([{ board: "b1", id: "x" }, { board: "b2", id: "y" }], [], "main");
  assertEquals(page.lastTimings.map((timing) => [timing.importMs, timing.readMs]), [[0, 0]]);
  const [only] = page.lastTimings;
  assertEquals(only?.transferMs, only?.callMs);
});

Deno.test("page search: blocks the worker still holds are answered without reading or sending the board's history", async () => {
  const { page, histories, read, cacheCalls } = pageSearchOver(["b1", "b2"], { held: ["x", "y"] });
  const hits = await page.describe(
    [{ board: "b1", id: "x" }, { board: "b2", id: "y" }],
    ["held"],
    "main",
  );
  assertEquals(hits.map((hit) => hit.title), ["Held x", "Held y"]);
  assertEquals([histories, read], [[], []], "no history read, none sent");
  assertEquals(cacheCalls.sort(), ["b1", "b2"]);
  assertEquals(page.lastTimings.map((timing) => [timing.stateBytes, timing.cachedBlocks]), [
    [0, 1],
    [0, 1],
  ]);
});

Deno.test("page search: only the blocks the worker lacks are read from the history, and the answers keep the order asked", async () => {
  const { page, histories, read } = pageSearchOver(["b1"], { held: ["x"] });
  const hits = await page.describe(
    [{ board: "b1", id: "w" }, { board: "b1", id: "x" }, { board: "b1", id: "z" }],
    [],
    "main",
  );
  assertEquals(hits.map((hit) => hit.id), ["w", "x", "z"]);
  assertEquals(hits.map((hit) => hit.title), ["Title w", "Held x", "Title z"]);
  assertEquals([histories, read], [["b1"], ["b1"]], "the history once, for the board");
  assertEquals(page.lastTimings[0]?.cachedBlocks, 1);
});

Deno.test("page search: a cache lookup that fails is logged and describe still answers from the history", async () => {
  const { page, histories } = pageSearchOver(["b1", "b2"], { cacheFails: true });
  const hits = await page.describe(
    [{ board: "b1", id: "x" }, { board: "b2", id: "y" }],
    ["words"],
    "main",
  );
  assertEquals(hits.map((hit) => hit.title), ["Title x", "Title y"]);
  assertEquals(histories.sort(), ["b1", "b2"]);
});

Deno.test("page search: hostile ids are asked for like any other and a worker that names more than asked adds nothing", async () => {
  const { page } = pageSearchOver(["b1"], { held: ["__proto__", "constructor", "<script>"] });
  const hits = await page.describe(
    [{ board: "b1", id: "__proto__" }, { board: "b1", id: "constructor" }],
    [],
    "main",
  );
  assertEquals(hits.map((hit) => hit.id), ["__proto__", "constructor"]);
});
