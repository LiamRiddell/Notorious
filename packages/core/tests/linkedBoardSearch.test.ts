/**
 * @module
 * Finding a board link by the name of its board (#1745): which boards a query's words match by
 * name, how the cards found by name join the answer, and a real search worker finding a card
 * through its board's name, through a rename at once, and never through a board out of the
 * query's scope. Hostile names and queries are only text.
 */
import "#sticky-core";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { SearchHitView } from "@notorious/protocol";
import { startThread } from "../src/threads.ts";
import { boardsNamed, MAX_NAMED_BOARDS, namesOfBoards, withNamedLinks } from "@notorious/search";
import { SearchService, searchThread } from "../src/searchService.ts";

const HOME = "01JB8Q00000000000000000HAM";
const PLAN = "01JB8Q00000000000000000PAN";
const OTHER = "01JB8Q00000000000000000XTH";
const VAULT = "01JB8Q00000000000000000VAT";

/**
 * A search hit.
 */
function hit(board: string, id: string, score = 1): SearchHitView {
  return { id, board, kind: "boardLink", score };
}

Deno.test("linked board search: boards whose name holds every word, the last as a prefix while typing", () => {
  const names = new Map([[PLAN, "Q3 planning"], [OTHER, "Planets and moons"], [HOME, "Home"]]);
  assertEquals(boardsNamed(names, "planning"), [PLAN]);
  assertEquals(boardsNamed(names, "plan"), [PLAN, OTHER], "the word being typed is a prefix");
  assertEquals(boardsNamed(names, "plan "), [], "a finished word is whole");
  assertEquals(boardsNamed(names, "Q3 PLAN"), [PLAN], "every word, in any case");
  assertEquals(boardsNamed(names, "q3 moons"), [], "every word must match one name");
  assertEquals(boardsNamed(names, ""), []);
  assertEquals(boardsNamed(names, "   "), []);
  assertEquals(boardsNamed(new Map(), "plan"), []);
});

Deno.test("linked board search: accents fold and look-alike names match only their own letters", () => {
  const names = new Map([[PLAN, "Café plans"], [OTHER, "Café"], [HOME, "Саfe"]]);
  // The Cyrillic C of the third name is not a Latin c.
  assertEquals(boardsNamed(names, "cafe"), [PLAN, OTHER]);
});

Deno.test("linked board search: a name that holds script or a prototype word is only text", () => {
  const names = new Map<string, string>([[PLAN, "<script>alert(1)</script>"]]);
  for (const word of PROTOTYPE_WORDS) names.set(`b-${word}`, word);
  assertEquals(boardsNamed(names, "script"), [PLAN]);
  assertEquals(boardsNamed(names, "__proto__"), ["b-__proto__"]);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("linked board search: no more than a handful of boards are asked for", () => {
  const names = new Map(Array.from({ length: 100 }, (_, index) => [`b${index}`, "Plan"]));
  assertEquals(boardsNamed(names, "plan").length, MAX_NAMED_BOARDS);
  assertEquals(boardsNamed(names, "x".repeat(10_000)), []);
});

Deno.test("linked board search: the cards found by name follow the query's own hits, once each", () => {
  const own = [hit(HOME, "a"), hit(HOME, "b")];
  const merged = withNamedLinks(own, 2, [[hit(HOME, "b"), hit(HOME, "c")], [hit(HOME, "c")]], 20);
  assertEquals(merged.hits.map((each) => each.id), ["a", "b", "c"]);
  assertEquals(merged.total, 3, "a card counted already is not counted again");
  const cut = withNamedLinks(own, 2, [[hit(HOME, "c"), hit(HOME, "d")]], 3);
  assertEquals(cut.hits.map((each) => each.id), ["a", "b", "c"], "held to the limit");
  assertEquals(cut.total, 4, "the total still counts the card that did not fit");
  assertEquals(withNamedLinks([], 0, [], 5), { hits: [], total: 0 });
});

Deno.test("linked board search: names come only from the boards asked about", () => {
  const trees = [
    [
      { kind: "board", name: "Q3 planning", documentId: PLAN },
      { kind: "project", name: "Work", documentId: null },
      { kind: "board", name: "Secret", documentId: OTHER },
    ],
    [{ kind: "board", name: "Home", documentId: HOME }],
  ];
  assertEquals(
    namesOfBoards(trees, [PLAN, HOME]),
    new Map([[PLAN, "Q3 planning"], [HOME, "Home"]]),
  );
  assertEquals(namesOfBoards(trees, []), new Map());
  assertEquals(namesOfBoards([], [PLAN]), new Map());
});

/**
 * A board holding a note and a board link to each of `targets`, as `link0` upwards.
 */
function linking(...targets: string[]): Board {
  const board = Board.create();
  board.addBlock({ id: "n", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Roadmap" });
  targets.forEach((target, index) => {
    board.addBlock({
      id: `link${index}`,
      kind: "boardLink",
      x: 300 * (index + 1),
      y: 0,
      w: 320,
      h: 240,
      target,
    });
  });
  board.commit("links");
  return board;
}

/**
 * A search service over HOME holding links to PLAN and OTHER, with the tree's names as `names`
 * holds them now.
 */
function serviceOver(names: Map<string, string>): SearchService {
  const boards = new Map([[HOME, linking(PLAN, OTHER)], [PLAN, Board.create()]]);
  return new SearchService({
    history: (_vault, board) => {
      const found = boards.get(board);
      return found === undefined
        ? Promise.reject(new Error("no such board"))
        : Promise.resolve(found.document.exportSnapshot());
    },
    pauseMs: 5,
    startWorker: async () =>
      (await startThread(searchThread(null), { vault: ".", searchIndex: "." })).channel,
    boardNames: (asked) =>
      namesOfBoards([[...names].map(([documentId, name]) => ({
        kind: "board",
        name,
        documentId,
      }))], asked),
  });
}

Deno.test("linked board search: the worker finds a card by its board's name, and a rename at once", async () => {
  const names = new Map([[PLAN, "Q3 planning"], [OTHER, "Archive"], [HOME, "Home"]]);
  const service = serviceOver(names);
  try {
    service.watchVault(VAULT, [HOME, PLAN]);
    await service.idle();
    const ask = (query: string, kinds: string[] | null = null) =>
      service.query({ query, limit: 20, boards: [HOME, PLAN, OTHER], kinds });
    assertEquals((await ask("planning")).hits.map((each) => each.id), ["link0"]);
    assertEquals((await ask("archive")).hits.map((each) => each.id), ["link1"]);
    assertEquals((await ask("Roadmap")).hits.map((each) => each.id), ["n"], "its own words still");
    assertEquals((await ask("planning", ["sticky"])).hits, [], "only the kinds asked for");
    // The board is renamed in the tree: the card is found by the new name with nothing indexed.
    names.set(PLAN, "Budget");
    assertEquals((await ask("planning")).hits, []);
    assertEquals((await ask("budget")).hits.map((each) => each.id), ["link0"]);
    // A board outside the query's scope has no name to match: its card is not found by it.
    const scoped = await service.query({
      query: "archive",
      limit: 20,
      boards: [PLAN],
      kinds: null,
    });
    assertEquals(scoped.hits, []);
    // Typing "plan" finds it as a prefix of a name, not of the id behind it.
    names.set(PLAN, "Planning");
    const typed = await ask("plan");
    assert(typed.hits.some((each) => each.id === "link0"));
  } finally {
    await service.close();
  }
});

Deno.test("linked board search: typing an id's start does not find cards by the id behind them", async () => {
  const names = new Map([[PLAN, "Budget"]]);
  const service = serviceOver(names);
  try {
    service.watchVault(VAULT, [HOME, PLAN]);
    await service.idle();
    const results = await service.query({
      query: PLAN.slice(0, 8),
      limit: 20,
      boards: [HOME, PLAN],
      kinds: null,
    });
    assertEquals(results.hits.filter((each) => each.kind === "boardLink").length, 0);
  } finally {
    await service.close();
  }
});
