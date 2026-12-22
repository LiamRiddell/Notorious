/**
 * @module
 * The context an Ask an agent request carries (#107): the first 100 selected ids, each once,
 * with the number left out, and the words that say so. Hostile ids are text, and 10,000 selected
 * blocks are capped. The inputs of the chat commands are the AI agent plugin's (ADR-0382),
 * tested there.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { askContext, askContextSummary, MAX_ASK_CONTEXT } from "../module.ts";

/**
 * `count` block ids.
 */
function ids(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `b${index}`);
}

Deno.test("askContext: a short selection is kept whole, in order, with nothing left out", () => {
  assertEquals(askContext(["b", "a", "c"]), { ids: ["b", "a", "c"], omitted: 0 });
  assertEquals(askContext([]), { ids: [], omitted: 0 });
});

Deno.test("askContext: exactly the cap is kept, one past it leaves one out", () => {
  assertEquals(askContext(ids(MAX_ASK_CONTEXT)).omitted, 0);
  const over = askContext(ids(MAX_ASK_CONTEXT + 1));
  assertEquals(over.ids.length, MAX_ASK_CONTEXT);
  assertEquals(over.omitted, 1);
  assertEquals(over.ids.at(-1), `b${MAX_ASK_CONTEXT - 1}`, "the first ids are the ones kept");
});

Deno.test("askContext: 10,000 selected blocks keep the cap and say how many were left out", () => {
  const context = askContext(ids(10_000));
  assertEquals(context.ids.length, MAX_ASK_CONTEXT);
  assertEquals(context.omitted, 10_000 - MAX_ASK_CONTEXT);
});

Deno.test("askContext: an id named twice is one block, and the answer cannot be changed", () => {
  const context = askContext(["a", "a", "b", "a"]);
  assertEquals(context, { ids: ["a", "b"], omitted: 0 });
  assertThrows(() => Reflect.apply(Array.prototype.push, context.ids, ["c"]), TypeError);
});

Deno.test("askContext: ids named like inherited properties are ordinary ids", async () => {
  await expectPrototypeUntouched(() => {
    const context = askContext([...PROTOTYPE_WORDS, ...PROTOTYPE_WORDS]);
    assertEquals(context.ids, [...new Set(PROTOTYPE_WORDS)]);
    assertEquals(context.omitted, 0);
  });
});

Deno.test("askContextSummary: says how many were selected and how many were left out", () => {
  assertEquals(askContextSummary(askContext([])), "");
  assertEquals(askContextSummary(askContext(["a"])), "1 block selected");
  assertEquals(askContextSummary(askContext(ids(3))), "3 blocks selected");
  assertEquals(
    askContextSummary(askContext(ids(10_000))),
    "100 blocks selected, 9,900 left out",
  );
});
