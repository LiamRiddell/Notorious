/**
 * What the find bar's Replace and Replace all ask of the board, and how the answer is said
 * (boardReplace.ts, #1252): the command input for each button, the order Replace tries the matches
 * in, the families a replace does not change, and the sentences for what changed and what was left
 * alone, with hostile names and counts.
 */
import "#sticky-page";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type FindFilter, MAX_REPLACEMENT } from "@notorious/commands";
import type { FindView, FoundBlock } from "../src/boardFind.ts";
import {
  canReplaceIn,
  NAMED_SKIPPED,
  replaceInput,
  replaceMessage,
  replaceOrder,
  skippedPhrase,
} from "../src/boardReplace.ts";

/**
 * Matches a, b and c, all notes.
 */
const MATCHES: readonly FoundBlock[] = ["a", "b", "c"].map((id) => ({
  id,
  kind: "note",
  hidden: false,
}));

const VIEW: FindView = {
  query: "team",
  filter: "all",
  replacing: true,
  replacement: "crew",
  matchCase: false,
  wholeWord: false,
  outcome: null,
  replacingNow: false,
  matches: MATCHES,
  total: 3,
  current: null,
  searching: false,
  indexing: false,
  savedIndexOff: false,
  opened: 1,
};

Deno.test("replace families: all content and the families that hold typed words, not links or images", () => {
  const replaceable: readonly FindFilter[] = [
    "all",
    "notes",
    "stickies",
    "frames",
    "shapes",
    "tables",
    "connectors",
  ];
  for (const filter of replaceable) assertEquals(canReplaceIn(filter), true, filter);
  assertEquals(canReplaceIn("links"), false);
  assertEquals(canReplaceIn("images"), false);
});

Deno.test("replace order: from the current match to the last, then round from the first", () => {
  assertEquals(replaceOrder(MATCHES, null).map((match) => match.id), ["a", "b", "c"]);
  assertEquals(replaceOrder(MATCHES, 0).map((match) => match.id), ["a", "b", "c"]);
  assertEquals(replaceOrder(MATCHES, 1).map((match) => match.id), ["b", "c", "a"]);
  assertEquals(replaceOrder(MATCHES, 2).map((match) => match.id), ["c", "a", "b"]);
  assertEquals(replaceOrder(MATCHES, 9).map((match) => match.id), ["a", "b", "c"], "out of range");
  assertEquals(replaceOrder([], 0), []);
});

Deno.test("replace input: Replace all asks for the words alone, narrowed by the options and the family", () => {
  assertEquals(replaceInput(VIEW, true), { find: "team", replace: "crew" });
  assertEquals(
    replaceInput({ ...VIEW, matchCase: true, wholeWord: true, filter: "stickies" }, true),
    { find: "team", replace: "crew", matchCase: true, wholeWord: true, types: ["stickies"] },
  );
  assertEquals(replaceInput({ ...VIEW, replacement: "" }, true), { find: "team", replace: "" });
});

Deno.test("replace input: Replace asks for the first occurrence among the matches in the order tried", () => {
  assertEquals(replaceInput(VIEW, false), {
    find: "team",
    replace: "crew",
    first: true,
    ids: ["a", "b", "c"],
  });
  assertEquals(replaceInput({ ...VIEW, current: 1 }, false)?.ids, ["b", "c", "a"]);
  assertEquals(replaceInput({ ...VIEW, matches: [], total: 0 }, false), null);
  // With no matches Replace all still asks: the index may not list a word inside a longer one.
  assertEquals(replaceInput({ ...VIEW, matches: [], total: 0 }, true) !== null, true);
});

Deno.test("replace input: no words, spaces alone, and a family a replace does not change ask nothing", () => {
  assertEquals(replaceInput({ ...VIEW, query: "" }, true), null);
  assertEquals(replaceInput({ ...VIEW, query: "   " }, true), null);
  assertEquals(replaceInput({ ...VIEW, filter: "links" }, true), null);
  assertEquals(replaceInput({ ...VIEW, filter: "images" }, false), null);
});

Deno.test("replace input: a replacement is held to what a replace takes", () => {
  const long = "x".repeat(MAX_REPLACEMENT + 50);
  assertEquals(replaceInput({ ...VIEW, replacement: long }, true)?.replace.length, MAX_REPLACEMENT);
});

Deno.test("replace words: nothing replaced, then counts with plurals", () => {
  const none = { occurrences: 0, items: 0, skipped: 0 };
  assertEquals(replaceMessage({ replaced: none, skipped: [] }), "Nothing to replace.");
  assertEquals(
    replaceMessage({ replaced: { occurrences: 1, items: 1, skipped: 0 }, skipped: [] }),
    "Replaced once in 1 item.",
  );
  assertEquals(
    replaceMessage({ replaced: { occurrences: 12, items: 5, skipped: 0 }, skipped: [] }),
    "Replaced 12 times in 5 items.",
  );
});

Deno.test("replace words: each block left alone by what stops it, the first few by name", () => {
  assertEquals(
    skippedPhrase({
      id: "a",
      kind: "sticky",
      reason: "held",
      by: { kind: "agent", name: "Research" },
    }),
    "a sticky held by Research",
  );
  assertEquals(skippedPhrase({ id: "a", kind: "frame", reason: "locked" }), "a frame locked");
  // A kind this page holds no definition of is named as a block.
  assertEquals(skippedPhrase({ id: "a", kind: "hologram", reason: "locked" }), "a block locked");
  assertEquals(
    skippedPhrase({ id: "a", kind: "note", reason: "too_long" }),
    "a note (the replacement would make it too long)",
  );
  assertEquals(
    skippedPhrase({ id: "a", kind: "connector", reason: "locked" }),
    "a connector locked",
  );
  assertEquals(
    skippedPhrase({ id: "a", kind: "somethingNew", reason: "locked" }),
    "a block locked",
  );
  const skipped = ["a", "b", "c", "d", "e"].map((id) => ({
    id,
    kind: "note",
    reason: "locked" as const,
  }));
  assertEquals(NAMED_SKIPPED, 3);
  assertEquals(
    replaceMessage({ replaced: { occurrences: 2, items: 1, skipped: 5 }, skipped }),
    "Replaced 2 times in 1 item. Left alone: a note locked, a note locked, a note locked and 2 more.",
  );
  // More were left alone than the answer lists: the rest are counted.
  assertEquals(
    replaceMessage({
      replaced: { occurrences: 0, items: 0, skipped: 1500 },
      skipped: skipped.slice(0, 1),
    }),
    "Nothing to replace. Left alone: a note locked and 1,499 more.",
  );
});

Deno.test("replace words: names that look like inherited properties or markup are only words", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const text = skippedPhrase({
        id: "a",
        kind: word,
        reason: "held",
        by: { kind: "person", name: `<b>${word}</b> {name}` },
      });
      assertEquals(text, `a block held by <b>${word}</b> {name}`);
    }
    return Promise.resolve();
  });
});
