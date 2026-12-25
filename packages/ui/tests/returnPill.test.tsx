/**
 * @module
 * The return pill part (#4328): its words, its one action and its close button, and words no one
 * planned for. Where the keyboard goes when it is put away needs a page, so
 * `returnPill.stories.tsx` plays that.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReturnPill, type ReturnPillProps } from "../src/parts/returnPill.tsx";

/**
 * A pill drawn with the ordinary words, and what a test changes.
 */
function drawn(props: Partial<ReturnPillProps> = {}): string {
  return renderToStaticMarkup(createElement(ReturnPill, {
    text: "23 changes since you last looked",
    openLabel: "Show",
    onOpen: () => {},
    closeLabel: "Close",
    onClose: () => {},
    ...props,
  }));
}

Deno.test("return pill: a group named by what changed, with open and close, and a status that arrives empty", () => {
  const html = drawn();
  assertStringIncludes(html, 'data-shape="pill"');
  assertStringIncludes(html, 'role="group"');
  const named = /aria-labelledby="([^"]+)"/.exec(html)?.[1] ?? "";
  assertStringIncludes(html, `<span id="${named}">23 changes since you last looked</span>`);
  assertStringIncludes(html, '<span role="status" class="nui-sr-only"></span>');
  assertStringIncludes(html, "23 changes since you last looked");
  const buttons = html.match(/<button.*?<\/button>/gs) ?? [];
  assertEquals(buttons.length, 2);
  assertStringIncludes(buttons[0] ?? "", "Show");
  assertStringIncludes(buttons[1] ?? "", 'aria-label="Close"');
});

Deno.test("return pill: hostile words are text", () => {
  const hostile = "<img src=x onerror=alert(1)>\u202e";
  const html = drawn({ text: hostile, openLabel: hostile, closeLabel: hostile });
  assert(!html.includes("<img"), "markup is escaped");
  for (const word of ["__proto__", "constructor", "x".repeat(10_000)]) {
    assertStringIncludes(drawn({ text: word }), word);
  }
});
