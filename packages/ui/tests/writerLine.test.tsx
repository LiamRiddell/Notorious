/**
 * @module
 * The writer line part (#4328): who, how many and one action, and what it does with an action that
 * cannot be used and with names no one planned for. `writerLine.stories.tsx` plays it in a page.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WriterLine, type WriterLineProps } from "../src/parts/writerLine.tsx";

/**
 * A line drawn with the ordinary words, and what a test changes.
 */
function drawn(props: Partial<WriterLineProps> = {}): string {
  return renderToStaticMarkup(createElement(WriterLine, {
    writer: { name: "Research", tone: "violet", icon: "bot" },
    count: "23 changes",
    undoAll: { label: "Undo all", onClick: () => {} },
    ...props,
  }));
}

/**
 * The buttons in `html`, each with what it holds.
 */
function buttonsIn(html: string): string[] {
  return html.match(/<button.*?<\/button>/gs) ?? [];
}

Deno.test("writer line: the writer, the count and one button", () => {
  const html = drawn();
  assertStringIncludes(html, ">Research</bdi>");
  assertStringIncludes(html, "23 changes");
  const buttons = buttonsIn(html);
  assertEquals(buttons.length, 1, "the line itself is not a button");
  assertStringIncludes(buttons[0] ?? "", "Undo all");
  assert(!html.includes("nui-reveal"), "the action does not wait for the pointer");
});

Deno.test("writer line: with no action it is words alone", () => {
  assertEquals(buttonsIn(drawn({ undoAll: undefined })), []);
});

Deno.test("writer line: the action is described by the writer, and by why it cannot be used", () => {
  const ids = (html: string) =>
    (html.match(/<button[^>]*aria-describedby="([^"]*)"/)?.[1] ?? "").split(" ");
  const usable = drawn();
  assertEquals(ids(usable).length, 1);
  assertStringIncludes(usable, `id="${ids(usable)[0]}" class="nui-writer-line__name"`);
  const undoAll = { label: "Undo all", onClick: () => {}, unavailable: "Nothing left to undo" };
  const html = drawn({ undoAll });
  assertStringIncludes(html, 'aria-disabled="true"');
  assertStringIncludes(html, `<span id="${ids(html)[1]}">Nothing left to undo</span>`);
});

Deno.test("writer line: undoing them all says it is busy", () => {
  const html = drawn({ undoAll: { label: "Undo all", onClick: () => {}, busy: true } });
  assertStringIncludes(html, 'aria-busy="true"');
});

Deno.test("writer line: hostile names are text", () => {
  const hostile = "<img src=x onerror=alert(1)>\u202e";
  assert(!drawn({ writer: { name: hostile }, count: hostile }).includes("<img"));
  for (const word of ["__proto__", "constructor", "", "x".repeat(10_000)]) {
    assertStringIncludes(drawn({ writer: { name: word } }), `>${word}</bdi>`);
  }
});
