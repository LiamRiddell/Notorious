/**
 * @module
 * The words a note's editor offers as a word is typed (ADR-0161, `suggestList.ts`): the word at
 * the caret, the list narrowing as more is typed and closing once the caret leaves the word, the
 * choice moving round the ends, and a word put in place of the one typed. Boundary: a caret at
 * the start of a line, after no word, a list of one. Hostile: prototype words as words, markup,
 * look-alike characters, a list of thousands narrowed inside a keystroke's budget.
 */
import { assert, assertEquals } from "@std/assert";
import { EditorState } from "@codemirror/state";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  acceptance,
  chooseWord,
  narrowed,
  type OpenList,
  showList,
  suggestionList,
  wordAt,
} from "../src/blocks/note/suggestList.ts";
import type { Suggestion } from "../src/blocks/note/suggestWords.ts";

/**
 * Words as the core offers them, all units.
 */
function words(...labels: string[]): Suggestion[] {
  return labels.map((label) => ({ label, kind: "unit" }));
}

/**
 * A note reading `text` with the caret at its end, its list open on `list`.
 */
function opened(text: string, list: OpenList): EditorState {
  const state = EditorState.create({ doc: text, extensions: suggestionList });
  const atEnd = state.update({ selection: { anchor: text.length } }).state;
  return atEnd.update({ effects: showList(list) }).state;
}

/**
 * The open list of `state`, or null.
 */
function listOf(state: EditorState): OpenList | null {
  return state.field(suggestionList);
}

Deno.test("note suggestions: the word at the caret, from where it starts", () => {
  assertEquals(wordAt("fl", 0, 2), { from: 0, word: "fl" });
  assertEquals(wordAt("5 kilo", 10, 16), { from: 12, word: "kilo" });
  assertEquals(wordAt("hotel_cost", 0, 5), { from: 0, word: "hotel" });
  assertEquals(wordAt("café", 0, 4), { from: 0, word: "café" });
  // Boundary: after no word, at the line's start, a caret before the line.
  assertEquals(wordAt("2 * ", 0, 4), null);
  assertEquals(wordAt("fl", 0, 0), null);
  assertEquals(wordAt("fl", 10, 3), null);
  assertEquals(wordAt("", 0, 0), null);
});

Deno.test("note suggestions: the list narrows as more is typed, keeping the choice", () => {
  const list = { from: 0, words: words("flights", "floor", "fL", "flx"), chosen: 1 };
  assertEquals(narrowed(list, 0, "flo"), { from: 0, words: words("floor"), chosen: 0 });
  assertEquals(narrowed(list, 0, "fl")?.chosen, 1, "floor stays chosen");
  assertEquals(narrowed(list, 0, "FL")?.words.length, 4, "case does not narrow, the word does");
  assertEquals(narrowed(list, 0, "flights"), null, "the whole word typed closes it");
  assertEquals(narrowed(list, 0, "z"), null);
});

Deno.test("note suggestions: typing in the word narrows the open list; leaving it closes it", () => {
  const state = opened("x = fl", { from: 4, words: words("flights", "floor"), chosen: 0 });
  assertEquals(listOf(state)?.words.length, 2);
  const more = state.update({ changes: { from: 6, insert: "i" }, selection: { anchor: 7 } }).state;
  assertEquals(listOf(more)?.words, words("flights"));
  // A space ends the word; the caret moved away, or a range selected, closes it too.
  assertEquals(
    listOf(more.update({ changes: { from: 7, insert: " " }, selection: { anchor: 8 } }).state),
    null,
  );
  assertEquals(listOf(state.update({ selection: { anchor: 1 } }).state), null);
  assertEquals(listOf(state.update({ selection: { anchor: 4, head: 6 } }).state), null);
  // A line typed above moves the list with its word.
  const above = state.update({
    changes: { from: 0, insert: "a = 1\n" },
    selection: { anchor: 12 },
  });
  assertEquals(listOf(above.state)?.from, 10);
});

Deno.test("note suggestions: the choice moves round the ends; an empty answer closes", () => {
  const state = opened("fl", { from: 0, words: words("a1", "a2", "a3"), chosen: 0 });
  assertEquals(listOf(state.update({ effects: chooseWord(-1) }).state)?.chosen, 2);
  assertEquals(listOf(state.update({ effects: chooseWord(3) }).state)?.chosen, 0);
  assertEquals(listOf(state.update({ effects: chooseWord(-7) }).state)?.chosen, 2);
  assertEquals(
    listOf(state.update({ effects: showList({ from: 0, words: [], chosen: 0 }) }).state),
    null,
  );
});

Deno.test("note suggestions: the chosen word takes the place of the word typed", () => {
  const state = opened("x = fl * 2", { from: 4, words: words("flights", "floor"), chosen: 0 });
  const caret = state.update({ selection: { anchor: 6 } }).state;
  const change = acceptance(caret);
  assert(change !== null);
  const done = change.state;
  assertEquals(done.doc.toString(), "x = flights * 2");
  assertEquals(done.selection.main.head, 11);
  assertEquals(listOf(done), null);
  // A word by its place, as a click picks it.
  assertEquals(acceptance(caret, 1)?.state.doc.toString(), "x = floor * 2");
  // Boundary: no list, or a place past the list, puts nothing in.
  const closed = EditorState.create({ doc: "fl", extensions: suggestionList });
  assertEquals(acceptance(closed), null);
  assertEquals(acceptance(caret, 9), null);
});

Deno.test("note suggestions: hostile: prototype words, markup and look-alikes are words", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES.filter((edge) => edge.length < 100)]) {
      const state = opened("x", { from: 0, words: words(word), chosen: 0 });
      const change = acceptance(state);
      if (change === null) continue;
      // The note holds a line break as one character, as it holds any typed.
      const held = word.replace(/\r\n?/g, "\n");
      assertEquals(change.state.doc.toString(), held, JSON.stringify(word));
    }
  });
  // A Cyrillic "а" is another letter, so a Latin word is no longer offered for it.
  const list = { from: 0, words: words("acos"), chosen: 0 };
  assertEquals(narrowed(list, 0, "а"), null);
});

Deno.test("note suggestions: hostile: 5,000 words narrow inside a keystroke", () => {
  const many = {
    from: 0,
    words: words(...Array.from({ length: 5_000 }, (_, at) => `a${at}`)),
    chosen: 0,
  };
  const started = performance.now();
  for (let typed = 0; typed < 10; typed++) narrowed(many, 0, "a4");
  const took = (performance.now() - started) / 10;
  assertEquals(narrowed(many, 0, "a49")?.words.length, 110, "a490 to a499, a4900 to a4999");
  assertFasterThan(took, 16, `narrowing took ${took} ms`);
});
