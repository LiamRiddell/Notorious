/**
 * The comment pins' sheet (#1804): every value is a kit token, the pin's four states each have
 * their rule, the card enters from its pin and leaves, a message rises, and reduced motion fades.
 */
import { assert, assertStringIncludes } from "@std/assert";
import { COMMENT_PIN_CSS } from "../src/kitAmendments.ts";

Deno.test("comment pins: no color, length, duration or curve literal in the sheet", () => {
  // Only 1 px hairlines, 0 and the halves and negatives of tokens are written as numbers.
  const literals = COMMENT_PIN_CSS.match(
    /#[0-9a-f]{3,8}\b|\b\d+(\.\d+)?(ms|s|rem|em)\b|cubic-bezier/gi,
  );
  assert(literals === null, String(literals));
  const lengths = COMMENT_PIN_CSS.match(/\b(?!1px)\d+px\b/g);
  assert(lengths === null, String(lengths));
});

Deno.test("comment pins: each state, the card's motion and reduced motion have their rules", () => {
  for (const state of ["unread", "resolved", "draft"]) {
    assertStringIncludes(COMMENT_PIN_CSS, `[data-comment-state="${state}"]`);
  }
  assertStringIncludes(
    COMMENT_PIN_CSS,
    "background: var(--selection); color: var(--selection-foreground)",
  );
  assertStringIncludes(COMMENT_PIN_CSS, "border-end-start-radius: 0");
  assertStringIncludes(COMMENT_PIN_CSS, "var(--duration-base) var(--ease-out-strong)");
  assertStringIncludes(
    COMMENT_PIN_CSS,
    "[data-leaving] { animation: nui-comment-card-leave var(--duration-swap) var(--ease-exit)",
  );
  assertStringIncludes(COMMENT_PIN_CSS, "[data-new]");
  assertStringIncludes(COMMENT_PIN_CSS, "prefers-reduced-motion: reduce");
});

Deno.test("comment pins: the note for grouped pins takes no pointer, centers in any direction and moves by the app's motion policy (#2926)", () => {
  assertStringIncludes(
    COMMENT_PIN_CSS,
    ".nui-comment-thinned { position: absolute; inset-inline: var(--chrome-gap)",
  );
  assertStringIncludes(COMMENT_PIN_CSS, "margin-inline: auto; width: fit-content");
  assertStringIncludes(COMMENT_PIN_CSS, "pointer-events: none; }");
  // No physical offset: a translate of minus half would put it off center in a right to left page.
  assert(!COMMENT_PIN_CSS.includes("translate: -50%"));
  assertStringIncludes(
    COMMENT_PIN_CSS,
    ":root:not([data-reduced-motion]) .nui-comment-thinned { animation: nui-comment-note-enter var(--duration-base) var(--ease-out-strong) both; }",
  );
  assertStringIncludes(
    COMMENT_PIN_CSS,
    ":root:not([data-reduced-motion]) .nui-comment-thinned[data-leaving] { animation: nui-comment-note-leave var(--duration-swap) var(--ease-exit) both; }",
  );
  assertStringIncludes(
    COMMENT_PIN_CSS,
    ":root[data-reduced-motion] .nui-comment-thinned { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  );
});

Deno.test("comment pins: a pin that stands for others carries their count in a chip and nothing else changes (#2926)", () => {
  assertStringIncludes(
    COMMENT_PIN_CSS,
    ".nui-comment-pin[data-comment-stands]::after { content: attr(data-comment-stands);",
  );
  assertStringIncludes(
    COMMENT_PIN_CSS,
    "min-width: var(--block-chip-height); height: var(--block-chip-height)",
  );
  assertStringIncludes(
    COMMENT_PIN_CSS,
    "font-size: var(--text-mono-small-size); line-height: var(--text-mono-small-line)",
  );
  // Outside the corner, so the initials stay whole: it ends where the pin's start edge begins.
  assertStringIncludes(COMMENT_PIN_CSS, "inset-inline-end: calc(100% - var(--space-2))");
});
