/**
 * @module
 * A message cut for a toast (boardMessage.ts, #4002): the first sentence is the title and the hint
 * after it the description, so the hint that says what to do is not cut off.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { toastParts } from "../src/boardMessage.ts";

Deno.test("toastParts: a hint after the first sentence becomes the description", () => {
  assertEquals(toastParts("Deleted frame and 2 items. Ctrl+Backspace removes only the frame"), {
    title: "Deleted frame and 2 items.",
    description: "Ctrl+Backspace removes only the frame",
  });
});

Deno.test("toastParts: one sentence, a trailing stop, no text and odd stops stay whole", () => {
  for (
    const text of ["Link copied", "Link copied. ", ". Hint", "", "3.5 items", ...PROTOTYPE_WORDS]
  ) {
    assertEquals(toastParts(text), { title: text, description: null }, text);
  }
});

Deno.test("toastParts: a stop inside quotation marks is part of a name, not the end of a sentence", () => {
  assertEquals(
    toastParts('Deleted "Q1. Plan" and 2 items. Ctrl+Backspace removes only the frame'),
    {
      title: 'Deleted "Q1. Plan" and 2 items.',
      description: "Ctrl+Backspace removes only the frame",
    },
  );
  assertEquals(toastParts("Deleted \u201cQ1. Plan\u201d. Undo is next to it"), {
    title: "Deleted \u201cQ1. Plan\u201d.",
    description: "Undo is next to it",
  });
  // Only a stop inside the quote: the message is one sentence. An unclosed quote holds the rest.
  assertEquals(toastParts('Deleted "Q1. Plan"').description, null);
  assertEquals(toastParts('Deleted "Q1. Plan and more. Hints').description, null);
  // A different closing mark does not close it.
  assertEquals(toastParts("Deleted \u00abQ1. Plan\u201d and 2 items").description, null);
});
