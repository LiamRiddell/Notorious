/**
 * @module
 * What the search worker remembers of the blocks it described (ADR-0501): a block's words are served
 * again only while the index holds its board at the version they were read at, the cache holds at
 * most 160 blocks and lets the one used least go, a board forgotten, a board that changed and a
 * worker that restarted serve nothing, a cache that fails is answered around, and ids named like
 * inherited properties, text of any size and a request with no history are handled as any other.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { documentFromRoots, type GoldenJson } from "@notorious/model";
import { type ErrorReply, MAX_SEARCH_DESCRIBED_TEXT, type SearchReply } from "@notorious/protocol";
import { SearchHost } from "../module.ts";
import { DescribeCache, MAX_DESCRIBE_CACHED } from "../src/describeCache.ts";
import { describeReply } from "../src/describeBlocks.ts";

const BOARD = "01JB8Q00000000000000000BEN";
const VAULT = "01JB8Q00000000000000000VAB";

/**
 * A history of a board with a sticky `s1` saying `words`, and `extra` more stickies.
 */
function history(words: string, extra = 0): Uint8Array {
  const blocks: Record<string, GoldenJson> = {
    s1: {
      kind: "sticky",
      x: 0,
      y: 0,
      w: 220,
      h: 220,
      z: "a0",
      text: { $text: words },
    },
  };
  for (let at = 0; at < extra; at++) {
    blocks[`e${at}`] = {
      kind: "sticky",
      x: at * 300,
      y: 400,
      w: 220,
      h: 220,
      z: `b${at.toString().padStart(4, "0")}`,
      text: { $text: `extra ${at}` },
    };
  }
  return documentFromRoots({ meta: { kind: "board", schema: 1 }, blocks }).exportSnapshot();
}

/**
 * A host and a way to ask it, answering the reply to each request.
 */
function host() {
  const replies: (SearchReply | ErrorReply)[] = [];
  const search = new SearchHost((reply) => replies.push(reply));
  let id = 0;
  const ask = async (request: Record<string, unknown>) => {
    const next = ++id;
    search.receive({ ...request, id: next }, next);
    await search.settled();
    return present(replies.find((reply) => reply.id === next), "reply");
  };
  return { ask };
}

type Ask = ReturnType<typeof host>["ask"];

/**
 * Feeds the index the board's history, as the core does after each change.
 */
function index(ask: Ask, state: Uint8Array) {
  return ask({ type: "search.board", board: BOARD, vault: VAULT, state, only: null });
}

/**
 * What a describe of `blocks` answered: their text and the ids it could not answer.
 */
async function describe(ask: Ask, state: Uint8Array | null, blocks: readonly string[] = ["s1"]) {
  const reply = await ask({
    type: "search.describe",
    board: BOARD,
    ...(state === null ? {} : { state }),
    blocks: [...blocks],
  });
  if (reply.type !== "search.describe.answer") throw new Error(`not an answer: ${reply.type}`);
  return { text: reply.blocks.map((block) => block.text), missing: reply.missing };
}

Deno.test("describe cache: a block described from the history is answered with none, while the index holds that version", async () => {
  const { ask } = host();
  const state = history("first words");
  await index(ask, state);
  assertEquals(await describe(ask, null), { text: [], missing: ["s1"] }, "nothing held yet");
  assertEquals((await describe(ask, state)).text, ["first words"]);
  assertEquals(await describe(ask, null), { text: ["first words"], missing: [] });
  const both = await describe(ask, null, ["s1", "nope"]);
  assertEquals([both.text, both.missing], [["first words"], ["nope"]]);
});

Deno.test("describe cache: a board the index holds at another version, or not at all, serves nothing, and never stale text", async () => {
  const { ask } = host();
  const first = history("first words");
  await index(ask, first);
  await describe(ask, first);
  // The board changed and the index read it: the words held are of the version before.
  const second = history("second words");
  await index(ask, second);
  assertEquals(await describe(ask, null), { text: [], missing: ["s1"] }, "stale: not served");
  assertEquals((await describe(ask, second)).text, ["second words"]);
  assertEquals((await describe(ask, null)).text, ["second words"]);
  // Forgotten: nothing is served and nothing is kept.
  await ask({ type: "search.forget", board: BOARD, discard: false });
  assertEquals(await describe(ask, null), { text: [], missing: ["s1"] });
  // A board the index never read has no version to serve at.
  const stranger = host();
  assertEquals(await describe(stranger.ask, null), { text: [], missing: ["s1"] });
});

Deno.test("describe cache: a history read at a version the index has not reached is not served until it does", async () => {
  const { ask } = host();
  await index(ask, history("first words"));
  const ahead = history("words from the vault, ahead of the index");
  await describe(ask, ahead);
  assertEquals((await describe(ask, null)).missing, ["s1"], "the index is still at the older one");
  await index(ask, ahead);
  assertEquals((await describe(ask, null)).text, ["words from the vault, ahead of the index"]);
});

Deno.test("describe cache: a worker that restarts holds nothing", async () => {
  const state = history("first words");
  const before = host();
  await index(before.ask, state);
  await describe(before.ask, state);
  const after = host();
  await index(after.ask, state);
  assertEquals((await describe(after.ask, null)).missing, ["s1"]);
});

Deno.test("describe cache: the bounded set lets the block used least go, and a hit counts as a use", () => {
  const cache = new DescribeCache(3);
  const version = { "1": 5 };
  for (const id of ["a", "b", "c"]) cache.set(BOARD, id, version, id, `text ${id}`);
  assertEquals(cache.get(BOARD, "a", version)?.text, "text a");
  cache.set(BOARD, "d", version, "d", "text d");
  assertEquals(cache.size, 3);
  assertEquals(cache.get(BOARD, "b", version), undefined, "b was used least and went");
  assertEquals(cache.get(BOARD, "a", version)?.text, "text a");
  assertEquals(MAX_DESCRIBE_CACHED, 160);
  const full = new DescribeCache();
  for (let at = 0; at < MAX_DESCRIBE_CACHED + 40; at++) {
    full.set(BOARD, `b${at}`, version, "t", "x");
  }
  assertEquals(full.size, MAX_DESCRIBE_CACHED);
});

Deno.test("describe cache: a version that is no version, a changed version and a forgotten board serve nothing", () => {
  const cache = new DescribeCache();
  cache.set(BOARD, "a", { "1": 5 }, "a", "text");
  assertEquals(cache.get(BOARD, "a", null), undefined);
  assertEquals(cache.size, 1, "not served, and kept: the index may only be behind it");
  assertEquals(cache.get(BOARD, "a", { "1": 5 })?.text, "text");
  cache.set(BOARD, "a", { "1": 5 }, "a", "text");
  assertEquals(cache.get(BOARD, "a", { "1": 6 }), undefined);
  cache.set(BOARD, "a", { "1": 5 }, "a", "text");
  assertEquals(cache.get(BOARD, "a", { "1": 5, "2": 1 }), undefined);
  cache.set(BOARD, "a", { "1": 5 }, "a", "text");
  cache.set("01JB8Q00000000000000000OTH", "a", { "1": 5 }, "a", "other");
  cache.forget(BOARD);
  assertEquals(cache.size, 1);
  cache.clear();
  assertEquals(cache.size, 0);
  const defaulted = new DescribeCache(0);
  defaulted.set(BOARD, "a", { "1": 5 }, "a", "text");
  assertEquals(defaulted.size, 1, "a limit that is no limit is the default");
});

Deno.test("describe cache: ids named like inherited properties, and text at the cap, are held as any other", () => {
  const cache = new DescribeCache();
  const version = { "7": 1 };
  const words = ["__proto__", "constructor", "toString", "hasOwnProperty", "<script>x</script>"];
  const long = "x".repeat(MAX_SEARCH_DESCRIBED_TEXT);
  for (const id of words) cache.set(BOARD, id, version, id, long);
  for (const id of words) assertEquals(cache.get(BOARD, id, version)?.text.length, long.length);
  assertEquals(cache.get(BOARD, "other", version), undefined);
});

Deno.test("describe cache: fault injection, a lookup that throws leaves every block missing and a store that throws leaves the answer whole", () => {
  const request = {
    type: "search.describe" as const,
    id: 1,
    board: BOARD,
    blocks: ["s1", "s2"],
  };
  const lookup = describeReply(request, {
    get: () => {
      throw new RangeError("the cache broke");
    },
    set: () => {},
  }, { "1": 1 });
  assert(lookup.type === "search.describe.answer");
  assertEquals([lookup.blocks.length, lookup.missing], [0, ["s1", "s2"]]);
  const stored = describeReply({ ...request, state: history("words"), blocks: ["s1"] }, {
    get: () => undefined,
    set: () => {
      throw new RangeError("the cache broke");
    },
  }, null);
  assert(stored.type === "search.describe.answer");
  assertEquals(stored.blocks.map((block) => block.text), ["words"]);
});

Deno.test("describe cache: while the index is reading a board nothing is mixed from before and after", async () => {
  const { ask } = host();
  await index(ask, history("first words", 700));
  const state = history("first words", 700);
  await describe(ask, state);
  // A feed of a large board is read in slices: asked meanwhile, a describe sees an unsettled index.
  const next = history("changed words", 700);
  const feeding = ask({
    type: "search.board",
    board: BOARD,
    vault: VAULT,
    state: next,
    only: null,
  });
  const during = await describe(ask, null);
  await feeding;
  assert(during.text.length === 0 || during.text[0] === "first words", "never a mixture");
  assertEquals((await describe(ask, null)).missing, ["s1"], "after the feed it is another version");
});
