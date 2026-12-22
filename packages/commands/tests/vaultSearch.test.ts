/**
 * @module
 * `vault.search` (#1482), the parts decided apart from the host: the command is a registered read
 * with a tool for agents of any scope, its input holds a query of 1 to 256 characters and at most
 * 16 words, boards, kinds and a limit and refuses everything else by name (the filters that are
 * not in the index yet included), and a hit's title and snippet are cut from the block the board
 * reads back: one line, never more than 160 characters, around the first matched word, on whole
 * characters, with script-shaped text kept as text.
 */
import "./tableStandIn.ts";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { BlocksMessage, TableData } from "@notorious/protocol";
import {
  createRegistry,
  describeHit,
  HIT_TITLE_LENGTH,
  InputError,
  matchedWords,
  MAX_VAULT_SEARCH_BOARDS,
  MAX_VAULT_SEARCH_LIMIT,
  queryWordCount,
  SNIPPET_LENGTH,
  SNIPPET_SCAN,
  snippetOf,
  titleOf,
  toolName,
  unreadHit,
  VAULT_SEARCH,
  VAULT_SEARCH_FOUND,
  VAULT_SEARCH_INPUT,
  type VaultSearchFoundHit,
  type VaultSearchInput,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A block as a read answers it.
 */
function block(
  id: string,
  more: { title?: string; text?: string; href?: string; table?: TableData } = {},
): BlocksMessage["blocks"][number] {
  return {
    id,
    kind: more.table === undefined ? "note" : "table",
    x: 0,
    y: 0,
    w: 300,
    h: 200,
    title: more.title ?? "",
    text: more.text ?? "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
    ...(more.href === undefined ? {} : { href: more.href }),
    ...(more.table === undefined ? {} : { table: more.table }),
  };
}

/**
 * What a board answers for a read of some blocks and connectors.
 */
function reply(
  blocks: BlocksMessage["blocks"],
  connectors: BlocksMessage["connectors"] = [],
): BlocksMessage {
  return { type: "blocks", id: 1, board: BOARD, seq: 3, blocks, connectors };
}

/**
 * What the index found: a block of the board, with a score.
 */
function found(id: string, kind = "note"): VaultSearchFoundHit {
  return { board: BOARD, boardName: "Plan", id, kind, score: 2.5 };
}

Deno.test("vault.search: a registered read for agents of any scope, with the tool vault_search", () => {
  const command = createRegistry().get("vault.search");
  assert(command !== undefined, "vault.search is registered");
  assertEquals(command.kind, "vault");
  assertEquals(command.effect, "read");
  assertEquals(toolName(command.name), "vault_search");
  assertEquals(command, VAULT_SEARCH);
  assert(VAULT_SEARCH.anyScope === true && VAULT_SEARCH.searches === true);
  const tool = createRegistry().tools((each) => each.name === "vault.search")[0];
  assertEquals(tool?.annotations.readOnlyHint, true);
});

Deno.test("vault.search: the description says which filters and boosts are not in the index yet", () => {
  const words = VAULT_SEARCH.description.replace(/\s+/g, " ");
  for (const missing of ["project", "author", "date", "recent edits"]) {
    assert(words.includes(missing), `the description names ${missing}`);
  }
  assert(words.includes("not in the index yet"), "the description says they are not in the index");
  for (const field of ["total", "reading", "snippet", "score", "boardName", "title"]) {
    assert(words.includes(field), `the description names ${field}`);
  }
});

Deno.test("vault.search: input: a query alone is enough, and every field is read as given", () => {
  assertEquals(VAULT_SEARCH_INPUT.read({ query: "budget" }, "input"), { query: "budget" });
  const all: VaultSearchInput = {
    query: "tent stove",
    boards: [BOARD],
    kinds: ["note", "textBlock", "connector"],
    limit: 100,
  };
  assertEquals(VAULT_SEARCH_INPUT.read(all, "input"), all);
  assertEquals(VAULT_SEARCH_INPUT.read({ query: "a", limit: 1 }, "input").limit, 1);
});

Deno.test("vault.search: input: the query is 1 to 256 characters and 1 to 16 words", () => {
  const read = (query: unknown) => VAULT_SEARCH_INPUT.read({ query }, "input");
  assertEquals(read("a".repeat(256)).query.length, 256);
  assertThrows(() => read("a".repeat(257)), InputError, "query");
  assertThrows(() => read(""), InputError, "query");
  assertThrows(() => read("   "), InputError, "at least one word");
  assertThrows(() => read("!?-.,"), InputError, "at least one word");
  const sixteen = "w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12 w13 w14 w15 w16";
  assertEquals(queryWordCount(sixteen), 16);
  assertEquals(read(sixteen).query, sixteen);
  assertThrows(
    () => read("w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12 w13 w14 w15 w16 w17"),
    InputError,
    "at most 16 words",
  );
  for (const wrong of [null, undefined, 7, true, [], {}, ["budget"]]) {
    assertThrows(() => read(wrong), InputError, "query");
  }
});

Deno.test("vault.search: hostile: a query of only invisible characters holds no word", () => {
  // Zero-width space, joiner, direction override, byte order mark and soft hyphen are dropped by
  // the index, so a query of them alone would search for nothing.
  for (const invisible of ["​", "‍‍", "‮", "﻿", "­­­"]) {
    assertEquals(queryWordCount(invisible), 0, JSON.stringify(invisible));
    assertThrows(() => VAULT_SEARCH_INPUT.read({ query: invisible }, "input"), InputError);
  }
  // Invisible characters inside a word do not split it, as the index does not.
  assertEquals(queryWordCount("bud​get"), 1);
  assertEquals(queryWordCount("budget plan"), 2);
});

Deno.test("vault.search: hostile: look-alike, script-shaped and prototype words are plain text", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "аdmin", "<script>alert(1)</script>", "${x}"]) {
      const read = VAULT_SEARCH_INPUT.read({ query: word }, "input");
      assertEquals(read.query, word);
    }
    // A broken character (a lone surrogate) is refused, never searched.
    assertThrows(() => VAULT_SEARCH_INPUT.read({ query: "ab\uD800" }, "input"), InputError);
  });
});

Deno.test("vault.search: hostile: every text edge is read or refused by name, never thrown raw", () => {
  for (const edge of TEXT_EDGES) {
    try {
      const read = VAULT_SEARCH_INPUT.read({ query: edge }, "input");
      assertEquals(read.query, edge);
    } catch (error) {
      assert(error instanceof InputError, JSON.stringify(edge.slice(0, 20)));
    }
  }
});

Deno.test("vault.search: input: boards, kinds and limit are bounded, and nothing else is taken", () => {
  const read = (extra: Record<string, unknown>) =>
    VAULT_SEARCH_INPUT.read({ query: "budget", ...extra }, "input");
  // Boards are ids, none twice, at most MAX_VAULT_SEARCH_BOARDS.
  for (
    const boards of [["../outside"], ["a/b"], [""], [7], "board", [BOARD, BOARD], ["x".repeat(27)]]
  ) {
    assertThrows(() => read({ boards }), InputError, "boards");
  }
  const many = Array.from(
    { length: MAX_VAULT_SEARCH_BOARDS + 1 },
    (_, at) => `B${String(at).padStart(3, "0")}`.padEnd(26, "0"),
  );
  assertThrows(() => read({ boards: many }), InputError, "boards");
  assertEquals(read({ boards: many.slice(0, MAX_VAULT_SEARCH_BOARDS) }).boards?.length, 100);
  // Kinds are the block kinds or connector.
  for (const kinds of [["nope"], ["__proto__"], ["note", "note"], "note", [1]]) {
    assertThrows(() => read({ kinds }), InputError, "kinds");
  }
  // The limit is a whole number from 1 to 100.
  for (const limit of [0, -1, 101, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5", null]) {
    assertThrows(() => read({ limit }), InputError, "limit");
  }
  assertEquals(MAX_VAULT_SEARCH_LIMIT, 100);
});

Deno.test("vault.search: input: the filters that are not in the index yet are refused, not ignored", () => {
  for (
    const field of ["project", "projects", "author", "from", "since", "until", "date", "recent"]
  ) {
    assertThrows(
      () => VAULT_SEARCH_INPUT.read({ query: "budget", [field]: "x" }, "input"),
      InputError,
      field,
    );
  }
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(
      () => VAULT_SEARCH_INPUT.read(Object.fromEntries([["query", "a"], [word, 1]]), "input"),
      InputError,
    );
  }
  assertThrows(
    () => VAULT_SEARCH_INPUT.read(JSON.parse('{"query":"a","__proto__":{"x":1}}'), "input"),
    InputError,
  );
  for (const wrong of [null, undefined, "budget", 7, [], [{ query: "a" }]]) {
    assertThrows(() => VAULT_SEARCH_INPUT.read(wrong, "input"), InputError);
  }
});

Deno.test("vault.search: the core's answer is read through a schema, and a bad hit is refused", () => {
  const good = {
    total: 2,
    reading: 0,
    words: ["budget"],
    hits: [{ board: BOARD, boardName: "Plan", id: "n1", kind: "note", score: 1.5 }],
  };
  assertEquals(VAULT_SEARCH_FOUND.read(good, "answer"), good);
  const bad = (hit: Record<string, unknown>) => ({ ...good, hits: [{ ...good.hits[0], ...hit }] });
  for (const hit of [{ board: "../x" }, { id: "a b" }, { kind: "Bad Kind" }, { score: -1 }]) {
    assertThrows(() => VAULT_SEARCH_FOUND.read(bad(hit), "answer"), InputError);
  }
  assertThrows(() => VAULT_SEARCH_FOUND.read({ ...good, total: -1 }, "answer"), InputError);
  assertThrows(() => VAULT_SEARCH_FOUND.read({ ...good, extra: 1 }, "answer"), InputError);
});

Deno.test("snippet: a short text is the whole snippet, on one line", () => {
  const words = matchedWords(["budget"]);
  assertEquals(snippetOf(["Quarterly budget review"], words), "Quarterly budget review");
  assertEquals(snippetOf(["Line one\r\n\tline two three"], words), "Line one line two three");
  assertEquals(snippetOf([""], words), "");
  assertEquals(snippetOf([], words), "");
  assertEquals(snippetOf(["   \n  "], words), "");
});

Deno.test("snippet: a long text is cut around the first matched word, on whole words", () => {
  const filler = "lorem ipsum dolor sit amet ".repeat(30);
  const text = `${filler}the harbor budget is due ${filler}`;
  const snippet = snippetOf([text], matchedWords(["budget"]));
  assert(snippet.includes("harbor budget is due"), snippet);
  assert(snippet.startsWith("…") && snippet.endsWith("…"), snippet);
  assert(snippet.length <= SNIPPET_LENGTH, String(snippet.length));
  // The cut starts and ends at words, not inside one.
  assert(/^…[a-z]/.test(snippet) && /[a-z\.]…$/.test(snippet), snippet);
});

Deno.test("snippet: a match at the start or the end has an ellipsis on one side only", () => {
  const filler = "lorem ipsum dolor sit amet ".repeat(30);
  const first = snippetOf([`budget ${filler}`], matchedWords(["budget"]));
  assert(first.startsWith("budget") && first.endsWith("…"), first);
  const last = snippetOf([`${filler}budget`], matchedWords(["budget"]));
  assert(last.startsWith("…") && last.endsWith("budget"), last);
  assert(first.length <= SNIPPET_LENGTH && last.length <= SNIPPET_LENGTH);
});

Deno.test("snippet: words match as the index matches them: case, accents and a start", () => {
  const text = `${"x ".repeat(200)}A Café near the Straße`;
  assert(snippetOf([text], matchedWords(["cafe"])).includes("Café"));
  assert(snippetOf([text], matchedWords(["CAFE"])).includes("Café"));
  // A word the index expanded from a start (`stra` found `straße`) is among the matched words.
  assert(snippetOf([text], matchedWords(["straße"])).includes("Straße"));
});

Deno.test("snippet: when no word matches, the start of the text is shown", () => {
  const filler = "alpha beta gamma delta ".repeat(40);
  const snippet = snippetOf([filler], matchedWords(["zeta"]));
  assert(snippet.startsWith("alpha beta") && snippet.endsWith("…"), snippet);
  assertEquals(snippetOf([filler], new Set()), snippet);
});

Deno.test("snippet: the first place that holds a matched word is the one shown", () => {
  const text = "nothing here";
  const address = "https://example.com/budget";
  assertEquals(snippetOf([text, address], matchedWords(["budget"])), address);
  assertEquals(snippetOf([text, address], matchedWords(["nothing"])), text);
});

Deno.test("snippet: hostile: markup, script and prototype names stay as plain text", async () => {
  await expectPrototypeUntouched(() => {
    const script = "<script>alert(1)</script> <img src=x onerror=alert(1)> {{7*7}} ${x}";
    assertEquals(snippetOf([script], matchedWords(["alert"])), script);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(snippetOf([`say ${word} twice`], matchedWords([word])), `say ${word} twice`);
    }
  });
});

Deno.test("snippet: hostile: invisible and direction characters are dropped, broken ones replaced", () => {
  const snippet = snippetOf(["bud​get ‮evil.txt‬ ﻿end ab\uD800cd"], new Set());
  assertEquals(snippet, "budget evil.txt end ab�cd");
  assertFalse(/\p{Cf}/u.test(snippet));
  assertEquals(snippetOf(["​​"], new Set()), "");
});

Deno.test("snippet: hostile: a cut never falls inside a character", () => {
  // Every character here is two code units; a cut at any offset must not leave half of one.
  for (let lead = 0; lead < 4; lead++) {
    const text = `${"a".repeat(lead)}${"\u{1F600}".repeat(200)} budget ${"\u{1F600}".repeat(200)}`;
    for (const matched of [["budget"], ["zzz"]]) {
      const snippet = snippetOf([text], matchedWords(matched));
      assert(snippet.isWellFormed(), `lead ${lead}`);
      assert(snippet.length <= SNIPPET_LENGTH, `lead ${lead}: ${snippet.length}`);
    }
  }
  const unbroken = "\u{1F600}".repeat(500);
  assert(snippetOf([unbroken], new Set()).isWellFormed());
});

Deno.test("snippet: a text of a million characters is cut within its length, a late match shows the start", () => {
  const million = "word ".repeat(200_000);
  const early = snippetOf([`budget ${million}`], matchedWords(["budget"]));
  assert(early.length <= SNIPPET_LENGTH && early.startsWith("budget"));
  // A match past the scanned part is still a hit; its snippet is the start of the text.
  const late = snippetOf([`${million}budget`], matchedWords(["budget"]));
  assert(late.length <= SNIPPET_LENGTH && late.startsWith("word word"), late);
  assert(million.length > SNIPPET_SCAN);
  // One unbroken word longer than the snippet is cut to the length too.
  const run = snippetOf(["x".repeat(5_000)], matchedWords(["x"]));
  assert(run.length <= SNIPPET_LENGTH, String(run.length));
});

Deno.test("snippet: a title is one line of at most 120 characters", () => {
  assertEquals(titleOf("Plan\nfor Spring"), "Plan for Spring");
  assertEquals(titleOf(""), "");
  const title = titleOf("t".repeat(1_000));
  assert(title.length <= HIT_TITLE_LENGTH && title.length > HIT_TITLE_LENGTH - 3);
  assert(title.endsWith("…"));
  assertEquals(titleOf("‮frost​"), "frost");
});

Deno.test("describe: a note hit has the board's block, its snippet and the index's score", () => {
  const text = `${"before ".repeat(40)}the harbor budget${" after".repeat(40)}`;
  const hit = describeHit(found("n1"), reply([block("n1", { text })]), matchedWords(["budget"]));
  assertEquals(hit?.board, BOARD);
  assertEquals(hit?.boardName, "Plan");
  assertEquals(hit?.block, "n1");
  assertEquals(hit?.kind, "note");
  assertEquals(hit?.score, 2.5);
  assertEquals(hit?.title, "");
  assert(hit?.snippet.includes("harbor budget"), hit?.snippet);
});

Deno.test("describe: a frame's name is its title, and found in its name when its text is empty", () => {
  const frame = block("f1", { title: "Budget review" });
  const hit = describeHit(found("f1", "frame"), reply([frame]), matchedWords(["budget"]));
  assertEquals(hit?.title, "Budget review");
  assertEquals(hit?.snippet, "Budget review");
});

Deno.test("describe: a link's address and a table's cells and file names are read for the snippet", () => {
  // A link's address is searched, so it is shown when the address holds the word.
  const link = block("l1", { title: "Docs", href: "https://example.com/budget/2026" });
  assertEquals(
    describeHit(found("l1", "boardLink"), reply([link]), matchedWords(["budget"]))?.snippet,
    "https://example.com/budget/2026",
  );
  const table: TableData = {
    columns: [{ id: "item", name: "Item", type: "text", order: "V1" }],
    rows: [
      { id: "r1", order: "V1", cells: { item: "Tent" } },
      {
        id: "r2",
        order: "V2",
        cells: { item: "Stove" },
        files: [{ asset: `${"a".repeat(64)}.pdf`, name: "route.pdf", bytes: 10 }],
      },
    ],
  };
  const held = reply([block("t1", { title: "Kit", table })]);
  assert(
    describeHit(found("t1", "table"), held, matchedWords(["stove"]))?.snippet.includes("Stove"),
  );
  assert(
    describeHit(found("t1", "table"), held, matchedWords(["route"]))?.snippet.includes("route.pdf"),
  );
});

Deno.test("describe: a connector hit is read from its label, and a block the board lost is dropped", () => {
  const connector = {
    id: "c1",
    from: "a",
    to: "b",
    label: "pays rent",
    z: "",
    fromAnchor: "auto",
    toAnchor: "auto",
  } as const;
  const held = reply([], [connector]);
  const hit = describeHit(found("c1", "connector"), held, matchedWords(["rent"]));
  assertEquals(hit?.title, "pays rent");
  assertEquals(hit?.snippet, "pays rent");
  assertEquals(hit?.kind, "connector");
  // The index found a block that was removed after it was read.
  assertEquals(describeHit(found("gone"), held, matchedWords(["rent"])), null);
  assertEquals(describeHit(found("__proto__"), reply([]), new Set()), null);
});

Deno.test("describe: a hit the board could not be read for keeps its place and has no words", () => {
  assertEquals(unreadHit(found("n1")), {
    board: BOARD,
    boardName: "Plan",
    block: "n1",
    kind: "note",
    title: "",
    snippet: "",
    score: 2.5,
  });
});

Deno.test("describe: a board link card is read from nothing of the board it points at", () => {
  // The card stores only the id of its board, so a search for that board's name finds nothing on
  // the card, and its hit holds no name, no project and no state for an agent to learn them from.
  const card = { ...block("l1"), kind: "boardLink" as const, target: "01JB8Q00000000000000000BGT" };
  const hit = describeHit(
    found("l1", "boardLink"),
    reply([card]),
    matchedWords(["budget", "plans"]),
  );
  assertEquals(hit?.title, "");
  assertEquals(hit?.snippet, "");
  assertFalse(JSON.stringify(hit).includes("targetName"));
  assertFalse(JSON.stringify(hit).includes("targetState"));
});
