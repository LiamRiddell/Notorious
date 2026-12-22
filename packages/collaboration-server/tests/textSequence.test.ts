/**
 * @module
 * The text with its deleted characters kept in place (#813, ADR-0171), called directly: typing
 * and deleting read in, an entry's deletion found wherever its text now sits, its insertion put
 * back between the same neighbors or, with nothing to put back, straight after the character
 * before, runs mapped by their ends, the budget, and hostile writers and lengths.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { SequenceBudgetError, TextSequence, type Undoes, Work } from "../src/textSequence.ts";

/**
 * A sequence with a generous budget.
 */
function sequence(budget = 1_000_000): TextSequence {
  return new TextSequence(new Work(budget));
}

/**
 * What `writer` undid: their changes `from` to `to`.
 */
function undoes(writer: string, from: number, to = from): Undoes {
  return { from, to, writer };
}

Deno.test("text sequence: an entry's deletion is found wherever its text now sits", () => {
  // Base "hello world"; someone types "NOTE: " in front; the entry deletes " world" (6 at 5).
  const text = sequence();
  text.reachedBase();
  text.inserted(0, 6, null);
  assertEquals(text.remove(5, 6), [{ at: 11, length: 6 }]);
});

Deno.test("text sequence: text typed inside a deletion stays, and the later stretch goes first", () => {
  const text = sequence();
  text.reachedBase();
  text.inserted(9, 1, null);
  assertEquals(text.remove(5, 10), [{ at: 10, length: 6 }, { at: 5, length: 4 }]);
  // Text someone already deleted is passed over, and nothing left deletes nothing.
  const gone = sequence();
  gone.reachedBase();
  gone.deleted(4, 10, 2, "cy");
  assertEquals(gone.remove(5, 3), []);
  assertEquals(gone.remove(0, 0), []);
});

Deno.test("text sequence: an insertion with nothing to put back goes ahead of typing at its place", () => {
  const text = sequence();
  text.reachedBase();
  text.inserted(5, 3, null);
  assertEquals(text.restore(5, "x", null), [{ at: 5, text: "x" }]);
  assertEquals(text.restore(0, "", null), []);
});

Deno.test("text sequence: an entry's own deleted text goes back between its neighbors", () => {
  // Ada deletes 3 at 1 (change 1) before the base; Bo types 1 there since.
  const text = sequence();
  text.deleted(1, 3, 1, "ada");
  text.reachedBase();
  text.inserted(1, 1, null);
  // Bo typed after the deletion, so Ada's text sits behind Bo's.
  assertEquals(text.restore(1, "bcd", undoes("ada", 1)), [{ at: 2, text: "bcd" }]);
});

Deno.test("text sequence: only the writer's own deletion in the changes undone, of the length, fits", () => {
  const build = () => {
    const text = sequence();
    text.deleted(2, 2, 1, "ada");
    text.reachedBase();
    text.inserted(2, 1, null);
    return text;
  };
  assertEquals(build().restore(2, "xy", undoes("ada", 1)), [{ at: 3, text: "xy" }]);
  assertEquals(build().restore(2, "xy", undoes("cy", 1)), [{ at: 2, text: "xy" }]);
  assertEquals(build().restore(2, "xy", undoes("ada", 2, 9)), [{ at: 2, text: "xy" }]);
  assertEquals(build().restore(2, "xyz", undoes("ada", 1)), [{ at: 2, text: "xyz" }]);
});

Deno.test("text sequence: text put back since splits a deletion, which goes back in stretches", () => {
  // Cy deletes 1 at 1 (change 1); Ada deletes 3 at 0 (change 2), around Cy's gap; Cy undoes.
  const text = sequence();
  text.deleted(1, 1, 1, "cy");
  text.deleted(0, 3, 2, "ada");
  text.reachedBase();
  text.inserted(0, 1, undoes("cy", 1));
  // Ada's three characters sit either side of Cy's one, which is back.
  assertEquals(text.restore(0, "abc", undoes("ada", 2)), [
    { at: 0, text: "a" },
    { at: 2, text: "bc" },
  ]);
});

Deno.test("text sequence: a run keeps typing at its edges outside and widens with typing inside", () => {
  const typed = (at: number) => {
    const text = sequence();
    text.reachedBase();
    text.inserted(at, 2, null);
    return text.span(4, 8);
  };
  assertEquals(typed(0), { from: 6, to: 10 });
  assertEquals(typed(4), { from: 6, to: 10 });
  assertEquals(typed(6), { from: 4, to: 10 });
  assertEquals(typed(8), { from: 4, to: 8 });
  const deleted = sequence();
  deleted.reachedBase();
  deleted.deleted(3, 6, 1, "cy");
  assertEquals(deleted.span(4, 8), { from: 3, to: 3 });
  assertEquals(sequence().span(0, 0), { from: 0, to: 0 });
});

Deno.test("text sequence: a text cut into many pieces spends the budget and is refused", () => {
  const text = sequence(50_000);
  assertThrows(() => {
    for (let index = 0; index < 1_000; index++) text.deleted(index, 1, index, "cy");
  }, SequenceBudgetError);
  // A long run of typing stays one piece and costs little.
  const typing = sequence(50_000);
  for (let index = 0; index < 20_000; index++) typing.inserted(index, 1, null);
  typing.reachedBase();
  assertEquals(typing.remove(0, 20_000), [{ at: 0, length: 20_000 }]);
});

Deno.test("text sequence: edge: positions at the start, past the end and lengths of zero", () => {
  const text = sequence();
  text.inserted(0, 0, null);
  text.deleted(0, 0, 1, "ada");
  text.reachedBase();
  assertEquals(text.restore(0, "a", null), [{ at: 0, text: "a" }]);
  // The text before the first change is not known, so any position is inside it.
  assertEquals(text.remove(1_000_000, 2), [{ at: 1_000_000, length: 2 }]);
  assertEquals(text.restore(2 ** 31, "z", undoes("ada", 1)), [{ at: 2 ** 31, text: "z" }]);
});

Deno.test("text sequence: hostile: writers named for inherited properties are only names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const text = sequence();
      text.deleted(0, 2, 1, word);
      text.reachedBase();
      assertEquals(text.restore(0, "ab", undoes(word, 1)), [{ at: 0, text: "ab" }]);
      const other = sequence();
      other.deleted(0, 2, 1, word);
      other.reachedBase();
      other.inserted(0, 1, null);
      assertEquals(other.restore(0, "ab", undoes("constructor", 1)).length, 1);
    }
  });
});

Deno.test("text sequence: hostile: an undo naming no number puts nothing back", () => {
  const text = sequence();
  text.deleted(0, 2, 1, "ada");
  text.reachedBase();
  text.inserted(0, 1, null);
  const nothing = { from: Number.NaN, to: Number.NaN, writer: "ada" };
  assertEquals(text.restore(0, "ab", nothing), [{ at: 0, text: "ab" }]);
});
