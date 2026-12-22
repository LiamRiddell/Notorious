/**
 * @module
 * Search through the Core API end to end (ADR-0149): the core reads every board of a vault into
 * the search worker when the vault opens, reads again only what each change touched, forgets a
 * board removed and reads it again when it comes back, and answers `search.query` from the vault
 * on screen only. A hostile page cannot reach another vault's boards or Object.prototype.
 */
import { STICKY_CORE } from "#sticky-core";
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { SEARCH_RESULTS, type SearchResults } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, send } from "../testing.ts";

/**
 * What each test gets: the core, a page bridge to it, the folder vaults go in, the open vault
 * and its first board.
 */
interface Opened {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly folder: string;
  readonly vault: string;
  readonly board: string;
}

/**
 * A core with a vault open holding one board, and a page bridge to it.
 */
async function withBoard(run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-" }));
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
    await run({ core, bridge, folder, vault, board });
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Adds a note reading `text` to `board`, as a person would.
 */
async function addNote(core: AppCore, board: string, id: string, text: string): Promise<void> {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text };
  const result = await core.run(board, [{ command: "board.block.add", input: { block } }], null);
  assert(result.ok);
}

/**
 * Asks the bridge for `query` once the index has read every change, read through its schema.
 */
async function search(
  opened: Pick<Opened, "core" | "bridge">,
  query: string,
  narrow: Record<string, unknown> = {},
): Promise<SearchResults> {
  await opened.core.searchIdle();
  const answer = await ask(opened.bridge, { type: "search.query", query, limit: 20, ...narrow });
  return SEARCH_RESULTS.read(answer, "search");
}

/**
 * The ids a search found, best first.
 */
async function found(
  opened: Pick<Opened, "core" | "bridge">,
  query: string,
  narrow: Record<string, unknown> = {},
): Promise<string[]> {
  return (await search(opened, query, narrow)).hits.map((hit) => hit.id);
}

/**
 * Asserts a search comes to find exactly `expected`, sorted, within a few seconds: a change
 * reaches the core only when its board sends its batch, a few milliseconds after the edit
 * answers, so a search right after an edit may still answer from before it.
 */
async function expectFound(
  opened: Pick<Opened, "core" | "bridge">,
  query: string,
  expected: readonly string[],
  narrow: Record<string, unknown> = {},
): Promise<void> {
  const deadline = performance.now() + 3_000;
  let ids = (await found(opened, query, narrow)).sort();
  while (JSON.stringify(ids) !== JSON.stringify([...expected].sort())) {
    if (performance.now() > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
    ids = (await found(opened, query, narrow)).sort();
  }
  assertEquals(ids, [...expected].sort(), query);
}

Deno.test("search through the core: an edit is found, and changed again, found as it now reads", async () => {
  await withBoard(async (opened) => {
    const { core, board } = opened;
    await addNote(core, board, "n1", "Quarterly budget review");
    await addNote(core, board, "n2", "Hiring plan");
    await expectFound(opened, "budget", ["n1"]);
    await expectFound(opened, "plan", ["n2"]);
    const results = await search(opened, "plan");
    assertEquals(results.hits, [{
      id: "n2",
      board,
      kind: "note",
      score: results.hits[0]?.score ?? 0,
    }]);
    assertEquals(results.reading, 0);
    const insert = { command: "board.text.insert", input: { id: "n2", at: 0, text: "Orchard " } };
    assert((await core.run(board, [insert], null)).ok);
    await expectFound(opened, "orchard", ["n2"]);
    const remove = { command: "board.block.remove", input: { id: "n1" } };
    assert((await core.run(board, [remove], null)).ok);
    await expectFound(opened, "budget", []);
  });
});

Deno.test("search through the core: an edit is searchable within the budget", async () => {
  await withBoard(async (opened) => {
    const { core, board } = opened;
    await addNote(core, board, "n0", "warm up");
    await core.searchIdle();
    const started = performance.now();
    await addNote(core, board, "n1", "zeppelin");
    let hits: string[] = [];
    // The page asks as a person types; the edit is read within a pause and one board read.
    while (hits.length === 0 && performance.now() - started < 5_000) {
      const answer = await ask(opened.bridge, {
        type: "search.query",
        query: "zeppelin",
        limit: 5,
      });
      hits = SEARCH_RESULTS.read(answer, "search").hits.map((hit) => hit.id);
      if (hits.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const elapsed = performance.now() - started;
    assertEquals(hits, ["n1"]);
    // The budget is 200 ms on a mid-range laptop (`search.edit-searchable`); a loaded test
    // machine gets ten times that before the test calls it a failure.
    assertFasterThan(elapsed, 2_000, `${elapsed.toFixed(0)} ms`);
  });
});

// A tag and its rename are found through a core composed with the tags plugin
// (apps/desktop/tests/tagsThroughCore.test.ts, ADR-0364).
Deno.test("search through the core: a frame's name and a connector's label", async () => {
  await withBoard(async (opened) => {
    const { core, board } = opened;
    const frame = { id: "f1", kind: "frame", x: 0, y: 0, w: 800, h: 600, title: "Roadmap" };
    const sticky = { id: "s1", kind: "sticky", x: 900, y: 0, w: 200, h: 200, text: "Ship" };
    const connector = { id: "c1", from: "f1", to: "s1", label: "unblocks" };
    const commands = [
      { command: "board.block.add", input: { block: frame } },
      { command: "board.block.add", input: { block: sticky } },
      { command: "board.connector.add", input: connector },
    ];
    assert((await core.run(board, commands, null)).ok);
    await expectFound(opened, "roadmap", ["f1"]);
    await expectFound(opened, "unblocks", ["c1"]);
    await expectFound(opened, "roadmap", [], { kinds: ["note"] });
    // A connector removed names no block either: every connector is read again.
    const remove = { command: "board.connector.remove", input: { id: "c1" } };
    assert((await core.run(board, [remove], null)).ok);
    await expectFound(opened, "unblocks", []);
  });
});

Deno.test("search through the core: a board removed is forgotten and found again when restored", async () => {
  await withBoard(async (opened) => {
    const { core, board } = opened;
    await addNote(core, board, "n1", "meadow");
    await expectFound(opened, "meadow", ["n1"]);
    const entry = (await core.snapshot()).entries.find((item) => item.documentId === board)?.id;
    assert(entry !== undefined);
    await core.remove(entry);
    await expectFound(opened, "meadow", []);
    const removal = (await core.snapshot()).removed.at(0)?.id;
    assert(removal !== undefined);
    await core.restore(removal);
    await expectFound(opened, "meadow", ["n1"]);
  });
});

Deno.test("search through the core: a vault opened again is read from its files", async () => {
  await withBoard(async (opened) => {
    const { core, board, folder } = opened;
    await addNote(core, board, "n1", "lighthouse");
    const other = await core.createVault("Other", folder);
    assert(other.vault !== undefined);
    // The vault on screen is another now: the first one's boards are not searched.
    await expectFound(opened, "lighthouse", []);
    const first = (await core.snapshot()).recent.find((vault) => vault.name === "Search");
    assert(first !== undefined);
    await core.openVault(first.path);
    await expectFound(opened, "lighthouse", ["n1"]);
  });
});

Deno.test("search through the core: a query reads only boards of the vault on screen", async () => {
  await withBoard(async (opened) => {
    const { core, board } = opened;
    await addNote(core, board, "n1", "harbor");
    const second = (await boardInProject(core, "Second")).board;
    assert(second !== null);
    await addNote(core, second, "n2", "harbor");
    await expectFound(opened, "harbor", ["n1", "n2"]);
    await expectFound(opened, "harbor", ["n2"], { boards: [second] });
    // A board of no open vault, named by a page, reads as no board at all.
    await expectFound(opened, "harbor", [], { boards: ["01JB8Q00000000000000000XYZ"] });
    await expectFound(opened, "harbor", [], { boards: [] });
  });
});

Deno.test("search through the core: hostile queries are refused or are only text", async () => {
  await withBoard(async (opened) => {
    const { core, board, bridge } = opened;
    await addNote(core, board, "n1", "constructor toString");
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        const results = await search(opened, word);
        assert(results.total <= 1, word);
      }
      await expectFound(opened, "constructor", ["n1"]);
    });
    const refused: Record<string, unknown>[] = [
      { type: "search.query", query: "x".repeat(257), limit: 5 },
      { type: "search.query", query: "x", limit: 0 },
      { type: "search.query", query: "x", limit: 5, boards: ["../vault"] },
      { type: "search.query", query: "x", limit: 5, kinds: ["<script>"] },
      { type: "search.query", query: "x", limit: 5, extra: true },
    ];
    for (const message of refused) {
      const reply = await send(bridge, message);
      assert(!reply.ok, JSON.stringify(message).slice(0, 60));
    }
    await expectFound(opened, "<script>alert(1)</script>", []);
  });
});

Deno.test("search through the core: with no vault open nothing matches", async () => {
  // A core of its own with no vault, started as the app's is with the sticky composed.
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-" }));
  const core = await AppCore.start(
    {
      ...STICKY_CORE,
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    const answer = await ask(bridge, { type: "search.query", query: "anything", limit: 5 });
    assertEquals(SEARCH_RESULTS.read(answer, "search"), {
      total: 0,
      hits: [],
      words: [],
      reading: 0,
      savedIndexOff: false,
    });
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("search through the core: a vault opened by the next start answers from its saved index", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-" }));
  const folder = join(root, "Documents");
  const searchFolder = join(root, "app data", "search");
  const startCore = () =>
    AppCore.start(
      {
        ...STICKY_CORE,
        appState: new MemoryAppState(),
        person: "Sam",
        defaultLocation: folder,
        searchFolder,
      },
      () => newId(),
    );
  try {
    const first = await startCore();
    const firstBridge = new PageBridge(first);
    let path = "";
    let vault = "";
    try {
      vault = (await first.createVault("Search", folder)).vault?.id ?? "";
      const board = (await boardInProject(first, "Plan")).board;
      assert(board !== null);
      await addNote(first, board, "n1", "lighthouse keeper");
      await expectFound({ core: first, bridge: firstBridge }, "lighthouse", ["n1"]);
      path = (await first.snapshot()).recent.find((item) => item.name === "Search")?.path ?? "";
    } finally {
      firstBridge.close();
      await first.close();
    }
    // The board's entries were saved in the app data folder, by vault, never in the vault.
    assertEquals([...Deno.readDirSync(join(searchFolder, vault))].length, 1);
    const second = await startCore();
    const bridge = new PageBridge(second);
    try {
      await second.openVault(path);
      await expectFound({ core: second, bridge }, "lighthouse", ["n1"]);
      // Editing after the start reads only what changed, from the saved version on.
      const board = (await second.snapshot()).entries.find((item) => item.kind === "board");
      assert(board?.documentId !== undefined && board.documentId !== null);
      await addNote(second, board.documentId, "n2", "harbor master");
      await expectFound({ core: second, bridge }, "harbor", ["n2"]);
      await expectFound({ core: second, bridge }, "keeper", ["n1"]);
    } finally {
      bridge.close();
      await second.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("search through the core: every block kind is found, camel-cased kinds too (#823)", async () => {
  await withBoard(async (opened) => {
    const { core, board } = opened;
    const blocks = [
      { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "harbor note" },
      { id: "t1", kind: "textBlock", x: 400, y: 0, w: 320, h: 120, text: "harbor text" },
      { id: "s1", kind: "sticky", x: 800, y: 0, w: 200, h: 200, text: "harbor sticky" },
    ];
    const calls = blocks.map((block) => ({ command: "board.block.add", input: { block } }));
    assert((await core.run(board, calls, null)).ok);
    assertEquals((await found(opened, "harbor")).toSorted(), ["n1", "s1", "t1"]);
    // Narrowed to the text blocks alone.
    assertEquals(await found(opened, "harbor", { kinds: ["textBlock"] }), ["t1"]);
  });
});

Deno.test("search through the core: an agent's find reads one board of its vault, and no other (#210)", async () => {
  await withBoard(async (opened) => {
    const { core, board, vault } = opened;
    await addNote(core, board, "n1", "harbor");
    const second = (await boardInProject(core, "Second")).board;
    assert(second !== null);
    await addNote(core, second, "n2", "harbor");
    await core.searchIdle();
    // The vault on screen (no vault named) and the vault named give the same board's matches only.
    assertEquals((await core.agentFind(board, "harbor", null, null))?.ids, ["n1"]);
    assertEquals((await core.agentFind(second, "harbor", null, vault))?.ids, ["n2"]);
    assertEquals((await core.agentFind(board, "harbor", ["sticky"], null))?.ids, []);
    // A board of no vault the agent may reach is not searched at all.
    assertEquals(await core.agentFind("01JB8Q00000000000000000XYZ", "harbor", null, null), null);
    // A vault this computer does not know is refused by name, never answered with another's.
    await assertRejects(() => core.agentFind(board, "harbor", null, "01JB8Q00000000000000000VLT"));
  });
});

Deno.test("search through the core: an agent's find reads hostile words as text and leaves Object.prototype alone (#210)", async () => {
  await expectPrototypeUntouched(async () => {
    await withBoard(async (opened) => {
      const { core, board } = opened;
      await addNote(core, board, "n1", "harbor");
      await core.searchIdle();
      for (
        const word of [
          ...PROTOTYPE_WORDS,
          ".*",
          "(",
          "[a-",
          "<script>alert(1)</script>",
          "\u0430dmin",
        ]
      ) {
        const found = await core.agentFind(board, word, null, null);
        assert(found === null || Array.isArray(found.ids), word);
        assertEquals(found?.ids.includes("n1") ?? false, false, word);
      }
    });
  });
});
