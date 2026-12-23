/**
 * @module
 * `vault.search` through the core and the gateway (#1482, ADR-0149): the command asks the same
 * index the page's `search.query` asks and leaves that path as it was; its hits carry the board's
 * name; a board removed is not found and is found again when restored; the boards an agent
 * names or its scope reaches narrow the search before the index is asked; and an agent over the
 * gateway gets snippets read from the real boards, a read-only agent may search, and an agent of
 * one board never sees a hit of another.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import {
  EVENTUALLY_LIMIT_MS,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  removeWithRetry,
} from "#test-kit";
import { AgentSession, McpGateway, type Scope } from "@notorious/mcp-gateway";
import { SEARCH_RESULTS, type SearchResults } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { TimeoutError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { namedPointed, searchVaultBoards } from "../src/vaultSearch.ts";
import { ask } from "../testing.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * What each test gets: the core, a page bridge to it, the open vault and its first board.
 */
interface Opened {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly vault: string;
  readonly board: string;
}

/**
 * A core with a vault open holding one board called Plan, and a page bridge to it.
 */
async function withBoard(run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-vsearch-" }));
  const folder = join(root, "Documents");
  const core = await AppCore.start(
    { ...STICKY_CORE, appState: new MemoryAppState(), person: "Sam", defaultLocation: folder },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    const vault = (await core.createVault("Search", folder)).vault?.id;
    const board = (await boardInProject(core, "Plan")).board;
    assert(vault !== undefined && board !== null);
    await run({ core, bridge, vault, board });
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Adds a note reading `text` to `board`, as a person would.
 */
async function addNote(core: AppCore, board: string, id: string, text: string): Promise<void> {
  await addBlock(core, board, { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text });
}

/**
 * Adds `block` to `board` and waits until the core has heard of the change. The board's worker
 * reports a committed change to the core after the command has answered, and only that report
 * tells the search index there is something to read, so `searchIdle` called right after the
 * command can find the index with nothing waiting and the block not yet in it.
 */
async function addBlock(
  core: AppCore,
  board: string,
  block: { readonly id: string } & Record<string, unknown>,
): Promise<void> {
  // Listen before the command runs, so a report that comes at once is not missed.
  const reported = Promise.withResolvers<void>();
  const stop = core.listen((event) => {
    if (
      event.type === "activity.added" &&
      event.entries.some((entry) => entry.blocks.includes(block.id))
    ) {
      reported.resolve();
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await core.run(board, [{ command: "board.block.add", input: { block } }], null);
    assert(result.ok);
    // A report that never comes fails the test by name, not by the test's own timeout.
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new TimeoutError({ message: `no report of block ${block.id}` })),
        EVENTUALLY_LIMIT_MS,
      );
    });
    await Promise.race([reported.promise, late]);
  } finally {
    // Both the timer and the listener are let go, whichever way the wait ended.
    clearTimeout(timer);
    stop();
  }
}

/**
 * Makes a second board called `name` in the vault on screen and answers its id.
 */
async function secondBoard(core: AppCore, name: string): Promise<string> {
  const made = (await boardInProject(core, name)).board;
  assert(made !== null);
  return made;
}

/**
 * Runs `vault.search` as the person, once the index has read every change.
 */
async function search(core: AppCore, input: Record<string, unknown>) {
  await core.searchIdle();
  const answer = await core.runCommand("vault.search", input);
  assert("hits" in answer && "total" in answer && "reading" in answer && "words" in answer);
  return answer;
}

/**
 * The ids of the blocks a search found, sorted.
 */
function idsOf(answer: { readonly hits: readonly { readonly id: string }[] }): string[] {
  return answer.hits.map((found) => found.id).sort();
}

Deno.test("vault.search through the core: hits across boards carry the board's name, kind and score", async () => {
  await withBoard(async ({ core, board }) => {
    const second = await secondBoard(core, "Trip");
    await addNote(core, board, "n1", "Quarterly budget review");
    await addNote(core, second, "n2", "Travel budget");
    await addNote(core, second, "n3", "Packing list");
    const answer = await search(core, { query: "budget" });
    assertEquals(idsOf(answer), ["n1", "n2"]);
    assertEquals(answer.total, 2);
    assertEquals(answer.reading, 0);
    assert(answer.words.includes("budget"), "the matched words come back for the snippets");
    const names = new Map(answer.hits.map((found) => [found.id, found.boardName]));
    assertEquals(names.get("n1"), "Plan");
    assertEquals(names.get("n2"), "Trip");
    for (const found of answer.hits) {
      assertEquals(found.kind, "note");
      assert(found.score > 0, found.id);
    }
    // Best first.
    const scores = answer.hits.map((found) => found.score);
    assertEquals(scores, scores.toSorted((left, right) => right - left));
  });
});

Deno.test("vault.search through the core: boards, kinds and limit narrow the answer", async () => {
  await withBoard(async ({ core, board }) => {
    const second = await secondBoard(core, "Trip");
    await addNote(core, board, "n1", "harbor one");
    await addNote(core, second, "n2", "harbor two");
    const sticky = { id: "s1", kind: "sticky", x: 400, y: 0, w: 200, h: 200, text: "harbor three" };
    await addBlock(core, second, sticky);
    assertEquals(idsOf(await search(core, { query: "harbor", boards: [second] })), ["n2", "s1"]);
    assertEquals(idsOf(await search(core, { query: "harbor", kinds: ["sticky"] })), ["s1"]);
    assertEquals(idsOf(await search(core, { query: "harbor", kinds: ["note"], boards: [board] })), [
      "n1",
    ]);
    const limited = await search(core, { query: "harbor", limit: 2 });
    assertEquals(limited.hits.length, 2);
    assertEquals(limited.total, 3);
    // A board no open vault holds is never searched, whatever is named.
    const nowhere = "01JB8Q00000000000000000XYZ";
    assertEquals((await search(core, { query: "harbor", boards: [nowhere] })).hits, []);
  });
});

Deno.test("vault.search through the core: the page's search.query answers as before", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await addNote(core, board, "n1", "meadow gate");
    const agent = await search(core, { query: "meadow" });
    const page = SEARCH_RESULTS.read(
      await ask(bridge, { type: "search.query", query: "meadow", limit: 20 }),
      "search",
    ) satisfies SearchResults;
    // Both read one index: the same blocks, scores and words, and the page's answer has no names.
    assertEquals(page.hits, agent.hits.map(({ boardName: _boardName, ...found }) => found));
    assertEquals(page.words, agent.words);
    assertEquals(page.total, agent.total);
    assertEquals(Object.keys(page.hits[0] ?? {}).sort(), ["board", "id", "kind", "score"]);
  });
});

Deno.test("vault.search through the core: a board removed is not found, and is found again restored", async () => {
  await withBoard(async ({ core, board }) => {
    await addNote(core, board, "n1", "meadow");
    assertEquals(idsOf(await search(core, { query: "meadow" })), ["n1"]);
    const entry = (await core.snapshot()).entries.find((item) => item.documentId === board)?.id;
    assert(entry !== undefined);
    await core.remove(entry);
    assertEquals((await search(core, { query: "meadow" })).hits, []);
    // Naming the removed board finds nothing either.
    assertEquals((await search(core, { query: "meadow", boards: [board] })).hits, []);
    const removal = (await core.snapshot()).removed.at(0)?.id;
    assert(removal !== undefined);
    await core.restore(removal);
    assertEquals(idsOf(await search(core, { query: "meadow" })), ["n1"]);
  });
});

Deno.test("vault.search through the core: hostile queries are plain text and change nothing", async () => {
  await expectPrototypeUntouched(async () => {
    await withBoard(async ({ core, board }) => {
      await addNote(core, board, "n1", "harbor");
      for (const query of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "аdmin", "a.*"]) {
        const answer = await search(core, { query });
        assertFalse(answer.hits.some((found) => found.id === "n1"), query);
      }
      // Input the schema refuses never reaches the index.
      for (
        const bad of [{}, { query: "" }, { query: "a", limit: 0 }, { query: "a", project: "x" }]
      ) {
        const refused = await core.runCommand("vault.search", bad).then(() => false, () => true);
        assert(refused, JSON.stringify(bad));
      }
    });
  });
});

Deno.test("vault.search through the core: an agent's hostile vault argument is refused, not searched", async () => {
  await withBoard(async ({ core }) => {
    const unknown = "01JB8Q00000000000000000VLT";
    const refused = await core.runAgentCommand("vault.search", { query: "a" }, unknown)
      .then(() => false, () => true);
    assert(refused, "a vault this computer does not know is refused by name");
  });
});

Deno.test("vault.search over the gateway: snippets are read from the boards, and scope narrows the search", async () => {
  await withBoard(async ({ core, board }) => {
    const second = await secondBoard(core, "Trip");
    const body = `${"earlier words ".repeat(30)}the harbor budget is due${
      " later words".repeat(30)
    }`;
    await addNote(core, board, "n1", body);
    await addNote(core, second, "n2", "Travel budget for the harbor");
    await core.searchIdle();
    const gateway = new McpGateway({
      boards: {
        list: (vault) => core.agentBoards(vault),
        vaultBoards: (vault) => core.agentVaultBoards(vault),
      },
      connect: (target, vault) => core.connectAgent(target, vault),
      vault: (command, input, vault) => core.runAgentCommand(command, input, vault),
    });
    try {
      const whole = await agentSearch(gateway, { readOnly: true, boards: "all" }, "harbor budget");
      assertEquals(whole.map((found) => found["block"]).sort(), ["n1", "n2"]);
      const first = whole.find((found) => found["block"] === "n1");
      assertEquals(first?.["boardName"], "Plan");
      const snippet = String(first?.["snippet"]);
      assert(snippet.includes("harbor budget is due") && snippet.length <= 160, snippet);
      assertEquals(
        whole.find((found) => found["block"] === "n2")?.["snippet"],
        "Travel budget for the harbor",
      );
      // An agent of one board finds that board's blocks only.
      const scoped = await agentSearch(gateway, { readOnly: false, boards: [second] }, "harbor");
      assertEquals(scoped.map((found) => found["block"]), ["n2"]);
      const none = await agentSearch(gateway, { readOnly: true, boards: [] }, "harbor");
      assertEquals(none, []);
    } finally {
      await gateway.closeAll();
    }
  });
});

/**
 * Searches `query` as an agent with `scope` over `gateway`, and answers its hits.
 */
async function agentSearch(
  gateway: McpGateway,
  scope: Scope,
  query: string,
): Promise<Record<string, unknown>[]> {
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id: 2,
      method: "tools/call",
      params: { name: "vault_search", arguments: { query } },
    },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = typeof result === "object" && result !== null
    ? Reflect.get(result, "structuredContent")
    : undefined;
  assertFalse(Reflect.get(Object(result), "isError") === true, JSON.stringify(content));
  const hits = Reflect.get(Object(content), "hits");
  return Array.isArray(hits) ? hits.filter((hit) => typeof hit === "object" && hit !== null) : [];
}

Deno.test("vault.search: the core asks only the boards named that the vault holds, and counts those reading", async () => {
  const asked: unknown[] = [];
  const search = {
    query: (request: { boards: readonly string[] }) => {
      asked.push(request.boards);
      return Promise.resolve({
        total: 9,
        reading: 3,
        savedIndexOff: false,
        words: ["a"],
        hits: [
          { id: "n1", board: "B1", kind: "note", score: 2 },
          { id: "n9", board: "GONE", kind: "note", score: 1 },
        ],
        pointedTotal: 3,
        pointed: [],
      });
    },
  };
  const boards = [{ id: "B1", name: "One" }, { id: "B2", name: "Two" }];
  const all = await searchVaultBoards(search, boards, { query: "a" });
  // The still-reading count and the total are the index's own; a hit of a board that left is gone.
  assertEquals([all.total, all.reading], [9, 3]);
  assertEquals(all.hits, [{ id: "n1", board: "B1", boardName: "One", kind: "note", score: 2 }]);
  await searchVaultBoards(search, boards, { query: "a", boards: ["B2", "OTHER"] });
  await searchVaultBoards(search, [], { query: "a" });
  assertEquals(asked, [["B1", "B2"], ["B2"], []]);
});

Deno.test("vault.search: a content match names each block's board, and one whose boards all left goes", async () => {
  const asset = "01JB8Q0000000000000000DATA";
  const other = "01JB8Q0000000000000000NTES";
  const search = {
    query: () =>
      Promise.resolve({
        total: 0,
        reading: 0,
        savedIndexOff: false,
        words: ["harbor"],
        hits: [],
        pointedTotal: 2,
        pointed: [
          {
            asset,
            entry: "r4",
            score: 3,
            blocks: [
              { board: "B1", id: "t1", kind: "table" },
              { board: "GONE", id: "t9", kind: "table" },
            ],
          },
          {
            asset: other,
            entry: "document",
            score: 1,
            blocks: [{ board: "GONE", id: "d1", kind: "doc" }],
          },
        ],
      }),
  };
  const found = await searchVaultBoards(search, [{ id: "B1", name: "One" }], { query: "harbor" });
  assertEquals(found.pointed, [
    {
      asset,
      entry: "r4",
      score: 3,
      // No plugin in this thread owns a table's content, so the owner is unknown (null).
      blocks: [{ board: "B1", boardName: "One", id: "t1", kind: "table", owner: null }],
    },
  ]);
  assertEquals(found.pointedTotal, 1, "the match no board shows any more is not counted");
  // Prototype names as boards find no name and are dropped like any other.
  assertEquals(
    namedPointed([{
      asset,
      entry: "r1",
      score: 1,
      blocks: [{ board: "__proto__", id: "t", kind: "table" }],
    }], new Map()),
    [],
  );
});
