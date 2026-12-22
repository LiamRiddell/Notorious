import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { clipboardOperations } from "../src/clipboardPlans.ts";
import { CommandError } from "../src/registry.ts";
import { MOST_PASTED_PARAGRAPH, pastedParagraph } from "../src/pastedText.ts";

/**
 * Where a paste lands: no frame, and ids in order.
 */
function place() {
  let next = 0;
  return { frameAt: () => null, newId: () => `b${++next}` };
}

/**
 * The kind of each block a paste of `text` adds.
 */
function kinds(text: string): string[] {
  const plan = clipboardOperations({ text, at: { x: 0, y: 0 } }, place());
  return plan.operations.flatMap((operation) =>
    operation.action === "add" ? [operation.block.kind] : []
  );
}

Deno.test("pasted paragraph: one plain paragraph is a text block, as the reference whiteboard's paste (ADR-0417 C4)", () => {
  assertEquals(kinds("Ship the alpha on Friday"), ["textBlock"]);
  assertEquals(kinds("  padded words  "), ["textBlock"]);
  assertEquals(pastedParagraph("  padded words  "), "padded words");
  // Several paragraphs, or Markdown, are a note; a lone address a link card.
  assertEquals(kinds("One\n\nTwo"), ["note"]);
  assertEquals(kinds("One\nTwo"), ["note"]);
  for (
    const markdown of ["# Plan", "- item", "* item", "1. step", "> quote", "```js", "| a | b |"]
  ) {
    assertEquals(kinds(markdown), ["note"], markdown);
  }
  assertEquals(kinds("https://example.com"), ["linkCard"]);
});

Deno.test("pasted paragraph: boundary and hostile text never makes a text block it should not", () => {
  assertEquals(pastedParagraph(""), null);
  assertEquals(pastedParagraph("   "), null);
  assertEquals(
    pastedParagraph("a".repeat(MOST_PASTED_PARAGRAPH)),
    "a".repeat(MOST_PASTED_PARAGRAPH),
  );
  assertEquals(
    pastedParagraph("a".repeat(MOST_PASTED_PARAGRAPH + 1)),
    null,
    "a long one is a note",
  );
  // Script shaped text and prototype words stay plain text in a text block, never markup.
  for (const text of ["<script>alert(1)</script>", ...PROTOTYPE_WORDS]) {
    assertEquals(kinds(text), ["textBlock"], text);
  }
  // An edge of text is a text block, a note or a refusal by name (a broken character), never a
  // link card.
  for (const edge of TEXT_EDGES) {
    try {
      assertEquals(kinds(edge).includes("linkCard"), false, edge.slice(0, 20));
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
    }
  }
});
