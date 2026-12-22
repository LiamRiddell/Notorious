/**
 * @module
 * The Comments panel's empty states (design specification §4.12, #1718): a board with no comments
 * draws the kit EmptyState with its words and its one action, Add a comment; a search that matches
 * none says so with no action; a hostile or odd count never throws.
 */
import "#plugin-words";
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NoThreads } from "../src/commentsPanel.tsx";

/**
 * How many buttons a drawn part holds.
 */
function buttons(html: string): number {
  return (html.match(/<button/g) ?? []).length;
}

Deno.test("comments panel: no comments says how to start one and offers one action", () => {
  const html = renderToStaticMarkup(<NoThreads total={0} run={() => {}} />);
  assertStringIncludes(html, "nui-empty-state");
  assertStringIncludes(html, "No comments");
  assertStringIncludes(html, "Press C, then click the board to start a thread.");
  assertStringIncludes(html, "Add a comment");
  assertEquals(buttons(html), 1);
});

Deno.test("comments panel: a search that matches none says so, with no action", () => {
  const html = renderToStaticMarkup(<NoThreads total={4} run={() => {}} />);
  assertStringIncludes(html, "No comments match");
  assertFalse(html.includes("Add a comment"));
  assertEquals(buttons(html), 0);
});

Deno.test("comments panel: an odd count reads as no comments or a miss, never a throw", () => {
  for (const total of [-1, Number.NaN, Number.POSITIVE_INFINITY, 0.5]) {
    const html = renderToStaticMarkup(<NoThreads total={total} run={() => {}} />);
    assertStringIncludes(html, "nui-empty-state");
  }
});
