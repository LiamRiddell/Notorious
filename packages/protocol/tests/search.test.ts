import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  BLOCK_KINDS,
  isSearchRequestType,
  MAX_SEARCH_BLOCKS,
  MAX_SEARCH_HITS,
  MAX_SEARCH_QUERY,
  parseSearchReply,
  parseSearchRequest,
  SEARCH_KIND_PATTERN,
  type SearchReply,
  type SearchRequest,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BEN";
const VAULT = "01JB8Q00000000000000000VAT";

const REQUESTS: SearchRequest[] = [
  {
    type: "search.board",
    id: 1,
    board: BOARD,
    vault: VAULT,
    state: new Uint8Array([1, 2, 3]),
    only: null,
  },
  {
    type: "search.blocks",
    id: 2,
    board: BOARD,
    set: [{ id: "n1", kind: "note", title: "", text: "Quarterly plan" }],
    removed: ["n2"],
  },
  { type: "search.blocks", id: 3, board: BOARD, set: [], removed: [] },
  {
    type: "search.blocks",
    id: 4,
    board: BOARD,
    set: [{ id: "c_1-x", kind: "connector", title: "depends on", text: "" }],
    removed: [],
  },
  { type: "search.forget", id: 5, board: BOARD, discard: false },
  { type: "search.forget", id: 8, board: BOARD, discard: true },
  { type: "search.start", id: 9, folder: "C:\\Users\\Sam\\AppData\\Notorious\\search" },
  { type: "search.load", id: 10, vault: VAULT, boards: [BOARD] },
  { type: "search.load", id: 11, vault: VAULT, boards: [] },
  { type: "search.save", id: 12 },
  { type: "search.measure", id: 13 },
  { type: "search.seal", id: 14, vault: VAULT, encrypted: false, key: null },
  { type: "search.seal", id: 15, vault: VAULT, encrypted: true, key: null },
  { type: "search.query", id: 6, query: "plan", limit: 20, boards: null, kinds: null },
  {
    type: "search.query",
    id: 7,
    query: "",
    limit: MAX_SEARCH_HITS,
    boards: [BOARD],
    kinds: ["note", "frame", "connector"],
  },
];

const REPLIES: SearchReply[] = [
  { type: "search.started", id: 9 },
  { type: "search.loaded", id: 10, boards: [BOARD] },
  { type: "search.sealed", id: 14, vault: VAULT, state: "plain" },
  { type: "search.sealed", id: 15, vault: VAULT, state: "sealed" },
  { type: "search.sealed", id: 16, vault: VAULT, state: "off" },
  { type: "search.saved", id: 12, boards: 3 },
  {
    type: "search.measured",
    id: 13,
    heapBytes: 130_000_000,
    externalBytes: 2_000_000,
    collected: true,
    blocks: 100_000,
  },
  { type: "search.indexed", id: 1, board: BOARD, blocks: 0 },
  { type: "search.indexed", id: 2, board: BOARD, blocks: 10_000 },
  { type: "search.answer", id: 3, total: 0, hits: [], words: [], pointedTotal: 0, pointed: [] },
  {
    type: "search.answer",
    id: 4,
    total: 12,
    hits: [{ id: "n1", board: BOARD, kind: "note", score: 3.25 }],
    words: ["plan", "planning"],
    pointedTotal: 1,
    pointed: [{
      asset: BOARD,
      entry: "row1",
      score: 2,
      blocks: [{ board: BOARD, id: "t1", kind: "table" }],
    }],
  },
];

const QUERY = {
  type: "search.query" as const,
  id: 1,
  query: "plan",
  limit: 20,
  boards: null,
  kinds: null,
};
const BLOCKS = { type: "search.blocks", id: 1, board: BOARD, set: [], removed: [] };
const BLOCK = { id: "n1", kind: "note", title: "", text: "" };

Deno.test("search protocol: every request and reply reads back as it was sent", () => {
  for (const request of REQUESTS) {
    assertEquals(parseSearchRequest(request), { ok: true, value: request });
    assert(isSearchRequestType(request));
  }
  for (const reply of REPLIES) assertEquals(parseSearchReply(reply), { ok: true, value: reply });
});

Deno.test("search protocol: every message but the board's bytes survives JSON", () => {
  for (const message of [...REQUESTS.slice(1), ...REPLIES]) {
    const copy: unknown = JSON.parse(JSON.stringify(message));
    assertEquals(copy, message);
  }
});

Deno.test("search protocol: tells its requests from pings and from other threads'", () => {
  assertEquals(isSearchRequestType({ type: "ping", id: 1 }), false);
  assertEquals(isSearchRequestType({ type: "replay.open", id: 1 }), false);
  assertEquals(isSearchRequestType(null), false);
  assertEquals(isSearchRequestType("search.query"), false);
  assertEquals(isSearchRequestType({ type: 5 }), false);
  // A type of its own family it does not know is still its to refuse by name.
  assert(isSearchRequestType({ type: "search.nothing", id: 1 }));
  assertEquals(parseSearchRequest({ type: "search.nothing", id: 1 }).ok, false);
});

Deno.test("search protocol: hostile requests are refused by name, never thrown", () => {
  const refused: unknown[] = [
    null,
    [],
    "search.query",
    { ...QUERY, extra: 1 },
    { ...QUERY, id: -1 },
    { ...QUERY, query: "q".repeat(MAX_SEARCH_QUERY + 1) },
    { ...QUERY, query: 5 },
    { ...QUERY, limit: 0 },
    { ...QUERY, limit: MAX_SEARCH_HITS + 1 },
    { ...QUERY, limit: 1.5 },
    { ...QUERY, boards: [BOARD.toLowerCase()] },
    { ...QUERY, boards: ["../vault"] },
    { ...QUERY, kinds: ["Note"] },
    { ...QUERY, kinds: [""] },
    { ...QUERY, kinds: ["<script>"] },
    { ...QUERY, kinds: Array.from({ length: 65 }, () => "note") },
    { ...QUERY, boards: undefined },
    { ...BLOCKS, set: [{ ...BLOCK, id: "n 1" }] },
    { ...BLOCKS, set: [{ ...BLOCK, id: "" }] },
    { ...BLOCKS, set: [{ ...BLOCK, kind: "x".repeat(33) }] },
    { ...BLOCKS, set: [{ ...BLOCK, title: "t".repeat(501) }] },
    { ...BLOCKS, set: [{ ...BLOCK, text: "t".repeat(1_000_001) }] },
    { ...BLOCKS, set: [{ ...BLOCK, extra: true }] },
    { ...BLOCKS, removed: Array.from({ length: MAX_SEARCH_BLOCKS + 1 }, () => "n1") },
    { ...BLOCKS, removed: ["n​1"] },
    {
      type: "search.board",
      id: 1,
      board: BOARD,
      vault: VAULT,
      state: new Uint8Array(0),
      only: null,
    },
    { type: "search.board", id: 1, board: BOARD, vault: VAULT, state: [1, 2], only: null },
    { type: "search.board", id: 1, board: BOARD, state: new Uint8Array([1]), only: null },
    {
      type: "search.board",
      id: 1,
      board: BOARD,
      vault: "..",
      state: new Uint8Array([1]),
      only: null,
    },
    { type: "search.forget", id: 1 },
    { type: "search.forget", id: 1, board: BOARD },
    { type: "search.forget", id: 1, board: BOARD, discard: "yes" },
    { type: "search.start", id: 1 },
    { type: "search.start", id: 1, folder: "" },
    { type: "search.start", id: 1, folder: "f".repeat(4_097) },
    { type: "search.load", id: 1, vault: "../other", boards: [] },
    { type: "search.load", id: 1, vault: VAULT, boards: ["../../escape"] },
    { type: "search.load", id: 1, vault: VAULT, boards: [`${BOARD}/..`] },
    {
      type: "search.load",
      id: 1,
      vault: VAULT,
      boards: Array.from({ length: 10_001 }, () => BOARD),
    },
    { type: "search.save", id: 1, now: true },
    { type: "search.measure", id: 1, extra: true },
    { type: "search.measure" },
    Object.assign(Object.create({ polluted: true }), QUERY),
  ];
  // A field named after an inherited property is an extra field, refused like any other.
  for (const word of PROTOTYPE_WORDS) refused.push({ ...QUERY, [word]: 1 });
  for (const value of refused) {
    assertEquals(parseSearchRequest(value).ok, false, JSON.stringify(value)?.slice(0, 80));
  }
  for (const edge of NUMERIC_EDGES) {
    const whole = Number.isInteger(edge) && edge >= 1 && edge <= MAX_SEARCH_HITS;
    assertEquals(parseSearchRequest({ ...QUERY, limit: edge }).ok, whole, String(edge));
  }
});

Deno.test("search protocol: a query's text is only text, whatever it holds", () => {
  for (const query of TEXT_EDGES) {
    // Text that is not well formed (a lone surrogate) is refused, as everywhere in the protocol.
    const fits = query.length <= MAX_SEARCH_QUERY && query.isWellFormed();
    const parsed = parseSearchRequest({ ...QUERY, query });
    assertEquals(parsed.ok, fits, JSON.stringify(query.slice(0, 20)));
  }
  for (const word of PROTOTYPE_WORDS) {
    const parsed = parseSearchRequest({ ...QUERY, query: word });
    assertEquals(parsed, { ok: true, value: { ...QUERY, query: word } });
  }
});

Deno.test("search protocol: a block named after an inherited property is only a name", () => {
  for (const word of PROTOTYPE_WORDS) {
    const parsed = parseSearchRequest({ ...BLOCKS, set: [{ ...BLOCK, id: word }] });
    assertEquals(parsed.ok, /^[A-Za-z0-9_-]{1,64}$/.test(word), word);
  }
});

Deno.test("search protocol: hostile replies are refused", () => {
  // Counts that are negative, fractional or missing, extra fields and other messages' types.
  const answer = {
    type: "search.answer",
    id: 1,
    total: 1,
    hits: [],
    words: [],
    pointedTotal: 0,
    pointed: [],
  };
  const hit = { id: "n1", board: BOARD, kind: "note", score: 1 };
  const refused: unknown[] = [
    { type: "search.indexed", id: 1, board: BOARD, blocks: -1 },
    { type: "search.indexed", id: 1, board: BOARD, blocks: 0.5 },
    { type: "search.indexed", id: 1, blocks: 1 },
    { ...answer, total: Number.NaN },
    { ...answer, hits: [{ ...hit, score: -1 }] },
    { ...answer, hits: [{ ...hit, score: Number.POSITIVE_INFINITY }] },
    { ...answer, hits: [{ ...hit, score: Number.NaN }] },
    { ...answer, hits: [{ ...hit, id: "__proto__ " }] },
    { ...answer, hits: Array.from({ length: MAX_SEARCH_HITS + 1 }, () => hit) },
    { ...answer, words: ["w".repeat(65)] },
    { ...answer, words: Array.from({ length: 1_025 }, () => "w") },
    { type: "search.query", id: 1 },
    { type: "pong", id: 1 },
    { type: "search.loaded", id: 1, boards: ["../escape"] },
    { type: "search.saved", id: 1, boards: -1 },
    { type: "search.started", id: 1, extra: 1 },
    { type: "search.measured", id: 1, heapBytes: -1, externalBytes: 0, collected: true, blocks: 0 },
    {
      type: "search.measured",
      id: 1,
      heapBytes: 1,
      externalBytes: 0.5,
      collected: true,
      blocks: 0,
    },
    { type: "search.measured", id: 1, heapBytes: 1, externalBytes: 0, collected: "yes", blocks: 0 },
    { type: "search.measured", id: 1, heapBytes: 1, externalBytes: 0, blocks: 0 },
  ];
  for (const value of refused) {
    assertEquals(parseSearchReply(value).ok, false, JSON.stringify(value)?.slice(0, 80));
  }
});

Deno.test("search protocol: a refusal names the field at fault by its path", () => {
  assertEquals(parseSearchRequest({ ...QUERY, limit: 0 }), {
    ok: false,
    problem: { code: "invalid_message", message: "search.query.limit: must be from 1 to 1000" },
  });
  const unknown = parseSearchRequest({ type: "search.‮evil", id: 1 });
  assertEquals(unknown.ok, false);
  assert(!unknown.ok && unknown.problem.code === "unknown_type");
});

Deno.test("search protocol: a board read again names at most 10,000 blocks, by id", () => {
  const read = {
    type: "search.board",
    id: 1,
    board: BOARD,
    vault: VAULT,
    state: new Uint8Array([1]),
  };
  assert(parseSearchRequest({ ...read, only: [] }).ok);
  assert(parseSearchRequest({ ...read, only: ["n1", "c_2"] }).ok);
  assertEquals(parseSearchRequest(read).ok, false);
  assertEquals(parseSearchRequest({ ...read, only: ["n 1"] }).ok, false);
  assertEquals(parseSearchRequest({ ...read, only: "n1" }).ok, false);
  const many = Array.from({ length: MAX_SEARCH_BLOCKS + 1 }, () => "n1");
  assertEquals(parseSearchRequest({ ...read, only: many }).ok, false);
});

Deno.test("search protocol: every block kind and connector is a kind, camel-cased ones too (#823)", () => {
  for (const kind of [...BLOCK_KINDS, "connector"]) {
    assert(SEARCH_KIND_PATTERN.test(kind), kind);
    const blocks = { ...BLOCKS, set: [{ ...BLOCK, kind }] };
    assertEquals(parseSearchRequest(blocks).ok, true, kind);
    assertEquals(parseSearchRequest({ ...QUERY, kinds: [kind] }).ok, true, kind);
    const hits = [{ id: "n1", board: BOARD, kind, score: 1 }];
    const answer = {
      type: "search.answer",
      id: 4,
      total: 1,
      hits,
      words: [],
      pointedTotal: 0,
      pointed: [],
    };
    assertEquals(parseSearchReply(answer).ok, true, kind);
  }
});

Deno.test("search protocol: boundary and hostile kinds are refused by name (#823)", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const kind of [
        "",
        "TextBlock",
        "text-block",
        "text block",
        "note1",
        "__proto__",
        "_note",
        "n​ote",
        "nоte",
        "<script>",
      ]
    ) {
      assertEquals(SEARCH_KIND_PATTERN.test(kind), false, kind);
      const refused = parseSearchRequest({ ...QUERY, kinds: [kind] });
      assertEquals(refused.ok, false, kind);
    }
    // A kind longer than any is refused by its length, whatever its letters.
    assertEquals(parseSearchRequest({ ...QUERY, kinds: ["a".repeat(33)] }).ok, false);
    // A word an object inherits is only a kind's name, read as text.
    assertEquals(parseSearchRequest({ ...QUERY, kinds: ["constructor", "toString"] }).ok, true);
  });
});

Deno.test("search protocol: a vault's key is exactly 32 bytes, and only an encrypted vault has one", () => {
  const key = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
  const seal = { type: "search.seal", id: 1, vault: VAULT, encrypted: true, key };
  const read = parseSearchRequest(seal);
  assert(read.ok && read.value.type === "search.seal" && read.value.key?.length === 32);
  const refused: unknown[] = [
    { ...seal, key: new Uint8Array(31) },
    { ...seal, key: new Uint8Array(33) },
    { ...seal, key: new Uint8Array(0) },
    { ...seal, key: Array.from(key) },
    { ...seal, key: "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA" },
    { ...seal, key: undefined },
    { ...seal, encrypted: false },
    { ...seal, encrypted: "true" },
    { ...seal, vault: "../escape" },
    { ...seal, vault: "" },
    { ...seal, vault: "x".repeat(27) },
    { ...seal, extra: true },
  ];
  for (const value of refused) {
    assertEquals(parseSearchRequest(value).ok, false, JSON.stringify(value)?.slice(0, 80));
  }
});

Deno.test("search protocol: a sealing reply names one of three states and holds nothing else", () => {
  const sealed = { type: "search.sealed", id: 1, vault: VAULT, state: "sealed" };
  for (const state of ["constructor", "__proto__", "SEALED", "", "encrypted", 1, null]) {
    assertEquals(parseSearchReply({ ...sealed, state }).ok, false, String(state));
  }
  assertEquals(parseSearchReply({ ...sealed, key: new Uint8Array(32) }).ok, false);
  assertEquals(parseSearchReply({ ...sealed, vault: "../x" }).ok, false);
});

Deno.test("search protocol: a hostile vault name is only a refused name", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const request = { type: "search.seal", id: 1, vault: word, encrypted: false, key: null };
      assertEquals(parseSearchRequest(request).ok, false, word);
    }
  });
});
