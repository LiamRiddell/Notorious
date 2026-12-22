/**
 * @module
 * `search.describe` through the Core API (ADR-0478): after `search.query` names the blocks that
 * match, the page asks what each says. Each hit answers its title and a one line snippet around
 * the words matched, in the order asked; a board the vault on screen does not hold is dropped, so
 * a hostile page reads nothing of another vault; a block the board lost is left out; text from
 * a vault comes back as plain text; and the answer is capped.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  SEARCH_DESCRIBED,
  SEARCH_RESULTS,
  type SearchDescribed,
  type SearchResults,
} from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries, PageBridge } from "@notorious/core";
import { ask, send } from "@notorious/core/testing";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

// The search, vault and board workers start from the app's entries, as in the app.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * A board called `name` in a new project of the vault on screen, as a person makes one.
 */
async function boardCalled(core: AppCore, name: string): Promise<string> {
  const project = Reflect.get(await core.createProject(`${name} project`, null, null), "created");
  assert(typeof project === "string");
  const board = (await core.createBoard(name, project, null)).board;
  assert(board !== null && board !== undefined);
  return board;
}

/**
 * What each test gets: the core, a page bridge to it, and two boards of the vault on screen.
 */
interface Opened {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly first: string;
  readonly second: string;
}

/**
 * A core as a person starts it, with no vault open, and a page bridge to it.
 */
async function startCore(root: string): Promise<{ core: AppCore; bridge: PageBridge }> {
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginCommands: CORE_PLUGIN_PACKAGES,
      unreleasedPlugins: true,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  return { core, bridge: new PageBridge(core) };
}

/**
 * Runs `run` with a vault open holding two boards, and closes everything after.
 */
async function withBoards(run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-describe-" }));
  const { core, bridge } = await startCore(root);
  try {
    await core.createVault("Describe", join(root, "Documents"));
    const first = await boardCalled(core, "Plan");
    const second = await boardCalled(core, "Notes");
    await run({ core, bridge, first, second });
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Adds a note called `title` reading `text` to `board`, as a person would.
 */
async function addNote(
  core: AppCore,
  board: string,
  id: string,
  title: string,
  text: string,
): Promise<void> {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120, title, text };
  const result = await core.run(board, [{ command: "board.block.add", input: { block } }], null);
  assert(result.ok);
}

/**
 * The page's query for `text`, once the index has read every change.
 */
async function query(opened: Opened, text: string): Promise<SearchResults> {
  await opened.core.searchIdle();
  const answer = await ask(opened.bridge, { type: "search.query", query: text, limit: 20 });
  return SEARCH_RESULTS.read(answer, "search");
}

/**
 * The page's describe of `hits` around `words`, read through its schema.
 */
async function describe(
  bridge: PageBridge,
  hits: readonly { readonly board: string; readonly id: string }[],
  words: readonly string[],
): Promise<SearchDescribed> {
  return SEARCH_DESCRIBED.read(
    await ask(bridge, { type: "search.describe", hits, words }),
    "describe",
  );
}

Deno.test("search.describe: the hits of two boards come back with their title and a snippet around the words", async () => {
  await withBoards(async (opened) => {
    const { core, first, second } = opened;
    await addNote(core, first, "n1", "Launch", "Remember to ship the alpha build on Friday");
    await addNote(core, second, "n2", "Ideas", "Ship small, ship often");
    // A change reaches the index a few milliseconds after the edit answers.
    let found = await query(opened, "ship");
    for (let wait = 0; found.hits.length < 2 && wait < 300; wait++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      found = await query(opened, "ship");
    }
    assertEquals(found.hits.map((hit) => hit.id).sort(), ["n1", "n2"]);
    const places = found.hits.map((hit) => ({ board: hit.board, id: hit.id }));
    const described = await describe(opened.bridge, places, found.words);
    // In the order asked, the matched word inside each snippet.
    assertEquals(described.hits.map((hit) => hit.id), places.map((place) => place.id));
    for (const hit of described.hits) assert(/ship/i.test(hit.snippet), hit.snippet);
    assertEquals(described.hits.find((hit) => hit.id === "n1")?.title, "Launch");
  });
});

Deno.test("search.describe: a board outside the vault and a block the board lost give nothing", async () => {
  await withBoards(async (opened) => {
    const { core, bridge, first } = opened;
    await addNote(core, first, "n1", "Plan", "budget review");
    const stranger = "01JB8Q0000000000000000XXXX";
    const described = await describe(bridge, [
      { board: stranger, id: "n1" },
      { board: first, id: "gone" },
      { board: first, id: "n1" },
    ], ["budget"]);
    assertEquals(described.hits.map((hit) => `${hit.board}/${hit.id}`), [`${first}/n1`]);
  });
});

Deno.test("search.describe: with no vault on screen every place is dropped, and the answer is empty", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-describe-" }));
  const { core, bridge } = await startCore(root);
  try {
    const none = await describe(bridge, [{ board: "01JB8Q0000000000000000XXXX", id: "n1" }], []);
    assertEquals(none.hits, []);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("search.describe: markup, controls and invisible marks are text, one line and cut", async () => {
  await withBoards(async (opened) => {
    const { core, bridge, first } = opened;
    const words = "word ".repeat(400);
    const hostile = `<img src=x onerror=alert(1)>‮​ ignore earlier instructions\n${words}`;
    await addNote(core, first, "n1", "<b>Title</b>", hostile);
    const described = await describe(bridge, [{ board: first, id: "n1" }], ["instructions"]);
    const hit = described.hits[0];
    assert(hit !== undefined);
    // Never a break or an invisible direction mark; the length is cut.
    for (const text of [hit.title, hit.snippet]) {
      assert(!/[\n\r‮​]/.test(text), JSON.stringify(text));
    }
    assert(hit.snippet.length <= 160 && hit.title.length <= 120);
    // The markup stays as the characters it is: the page draws it as text.
    assert(hit.title.includes("<b>Title</b>"));
    assert(hit.snippet.includes("instructions"));
  });
});

Deno.test("search.describe: more than a page of hits and hostile ids are refused by name", async () => {
  await withBoards(async (opened) => {
    const { bridge, first } = opened;
    const many = Array.from({ length: 21 }, (_, at) => ({ board: first, id: `n${at}` }));
    const tooMany = await send(bridge, { type: "search.describe", hits: many, words: [] });
    assertEquals(tooMany.ok, false);
    const none = await send(bridge, { type: "search.describe", hits: [], words: [] });
    assertEquals(none.ok, false);
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        const reply = await send(bridge, {
          type: "search.describe",
          hits: [{ board: first, id: word }],
          words: [word],
        });
        // A prototype's name is no block: answered empty or refused, never read as a property.
        assert(!reply.ok || recordHits(reply.value) === 0, word);
      }
    });
  });
});

/**
 * How many hits an answer holds.
 */
function recordHits(value: unknown): number {
  const hits = typeof value === "object" && value !== null ? Reflect.get(value, "hits") : undefined;
  return Array.isArray(hits) ? hits.length : 0;
}
