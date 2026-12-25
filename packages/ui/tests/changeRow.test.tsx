/**
 * @module
 * The change row part (#4328): the facts inside the row's one button, an Undo that says why it
 * cannot be used, a change that was put back, and names no one planned for. `changeRow.stories.tsx`
 * plays it with a pointer and a keyboard.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChangeRow, type ChangeRowProps, cutWordsTip, wordsIn } from "../src/parts/changeRow.tsx";

/**
 * A row drawn with the ordinary words, and what a test changes.
 */
function drawn(props: Partial<ChangeRowProps> = {}): string {
  return renderToStaticMarkup(createElement(ChangeRow, {
    name: "Book flights",
    writer: { name: "Research", tone: "violet", icon: "bot" },
    did: "Changed",
    time: "02:14",
    onClick: () => {},
    ...props,
  }));
}

/**
 * The words in `html`, without its tags.
 */
function wordsOf(html: string): string {
  return html.replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

/**
 * What the row's own button holds.
 */
function rowButton(html: string): string {
  return html.match(/<button[^>]*nui-list-row__hit[^>]*>.*?<\/button>/s)?.[0] ?? "";
}

/**
 * The tag of the Undo button.
 */
function undoTag(html: string): string {
  return html.match(/<button(?![^>]*nui-list-row__hit)[^>]*>/)?.[0] ?? "";
}

const undo = { label: "Undo", onClick: () => {} };

Deno.test("change row: name, writer, what and when are one button's words", () => {
  const html = drawn({ undo });
  assertEquals(wordsOf(rowButton(html)), "Book flights Research Changed 02:14");
  assert(!rowButton(html).includes(" title="), "no second, native tooltip");
  assertStringIncludes(html, 'aria-hidden="true" class="nui-change-row__avatar"');
});

Deno.test("change row: Undo is a button of its own, described by the row's name", () => {
  const html = drawn({ undo });
  const tag = undoTag(html);
  const id = tag.match(/aria-describedby="([^"]*)"/)?.[1] ?? "";
  assertStringIncludes(html, `id="${id}" class="nui-change-row__name"`);
  assert(!tag.includes("aria-disabled"), "it can be used");
  assertEquals(undoTag(drawn()), "", "no undo given, none drawn");
});

Deno.test("change row: an Undo that cannot be used is described by the written reason", () => {
  const reason = "Sam changed this block since";
  const html = drawn({ undo: { ...undo, unavailable: reason } });
  const tag = undoTag(html);
  assertStringIncludes(tag, 'aria-disabled="true"');
  assert(!/ disabled(=|>| )/.test(tag), "it stays in the keyboard's order");
  const [, why = ""] = (tag.match(/aria-describedby="([^"]*)"/)?.[1] ?? "").split(" ");
  assertStringIncludes(html, `<span id="${why}">${reason}</span>`);
  for (const blank of ["", "  ", "\n\t"]) {
    const usable = drawn({ undo: { ...undo, unavailable: blank } });
    assert(!undoTag(usable).includes("aria-disabled"), "a blank reason is no reason");
  }
});

Deno.test("change row: an undo under way says it is busy", () => {
  const tag = undoTag(drawn({ undo: { ...undo, busy: true } }));
  assertStringIncludes(tag, 'aria-busy="true"');
  assert(!/ disabled(=|>| )/.test(tag), "it keeps the keyboard");
});

Deno.test("change row: a change put back says so inside its button, and has no Undo", () => {
  const html = drawn({ undo: { ...undo, unavailable: "Too old" }, putBack: "Put back" });
  assertEquals(wordsOf(rowButton(html)), "Book flights Research Changed 02:14 Put back");
  assertEquals(undoTag(html), "", "no Undo");
  assert(!html.includes("Too old"), "no reason for an Undo that is not there");
  assertStringIncludes(rowButton(html), "<svg");
  assertEquals(undoTag(drawn({ undo, putBack: "  " })) === "", false, "blank words are none");
});

Deno.test("change row: the selected row is the current one", () => {
  assertStringIncludes(rowButton(drawn({ selected: true })), 'aria-current="true"');
  assert(!drawn().includes("aria-current"), "only when selected");
});

Deno.test("change row: hostile names and writers are text", () => {
  const hostile = "<img src=x onerror=alert(1)>\u202e";
  const html = drawn({
    name: hostile,
    writer: { name: hostile },
    putBack: hostile,
  });
  assert(!html.includes("<img"), "markup is escaped");
  for (const word of ["__proto__", "constructor", "", "x".repeat(10_000)]) {
    assertStringIncludes(drawn({ name: word, writer: { name: word } }), `>${word}</bdi>`);
  }
});

Deno.test("change row: only words their box cuts get a tip, whole up to 1,000 characters", () => {
  const cut = (text: string) => ({ text, cut: true });
  const whole = (text: string) => ({ text, cut: false });
  assertEquals(cutWordsTip([]), undefined);
  assertEquals(cutWordsTip([whole("Book flights"), whole("Research")]), undefined);
  assertEquals(cutWordsTip([cut("Book flights"), whole("Research")]), "Book flights");
  assertEquals(cutWordsTip([whole("Book flights"), cut("Research")]), "Research");
  assertEquals(cutWordsTip([cut("Book flights"), cut("Research")]), "Book flights, Research");
  const row = [whole("Book flights"), whole("Research"), whole("Changed")];
  assertEquals(cutWordsTip(row), undefined, "none of the three is cut");
  assertEquals(cutWordsTip([...row.slice(0, 2), cut("Changed")]), "Changed", "what they did alone");
  assertEquals(
    cutWordsTip([cut("Book flights"), cut("Research"), cut("Changed")]),
    "Book flights, Research, Changed",
  );
  const full = "x".repeat(1_000);
  assertEquals(cutWordsTip([cut(full)]), full);
  assertEquals(cutWordsTip([cut(`${full}x`)]), `${"x".repeat(999)}…`);
  const pair = cutWordsTip([cut(`${"x".repeat(998)}😀${"x".repeat(9)}`)]) ?? "";
  assertEquals(pair, `${"x".repeat(998)}…`, "no half character");
});

Deno.test("change row: words are what holds more than space", () => {
  assertEquals(wordsIn("Put back"), "Put back");
  for (const none of [undefined, "", " \n"]) assertEquals(wordsIn(none), undefined);
});
