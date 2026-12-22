/**
 * @module
 * The rules added to the i18n gate (ADR-0309, #1057): a literal joined to a value with plus is read
 * as words, and `Intl` or `toLocaleString` called directly in the app is refused, since dates,
 * numbers and lists are written by the formatting module of `@notorious/i18n` alone.
 */
import { assertEquals } from "@std/assert";
import { findFormatting, findStrings } from "../i18nGate.ts";

const FILE = "packages/app/src/boardHelpers.ts";

function found(source: string, file = FILE): string[] {
  return findStrings(file, source).map((finding) => finding.text);
}

function direct(source: string, file = FILE): string[] {
  return findFormatting(file, source).map((finding) => finding.text);
}

Deno.test("the string rule reads a literal joined to a value with plus, on either side", () => {
  assertEquals(found('notify("Held by " + holder);'), ["Held by"]);
  assertEquals(found('const row = { label: name + " options here" };'), ["options here"]);
  assertEquals(found('const row = { label: "a" + "b" + count };'), []);
  assertEquals(found("const key = prefix + 12;"), []);
  assertEquals(found('const row = { label: count - "Held by " };'), []);
});

Deno.test("the formatting rule reports Intl and the toLocale methods", () => {
  assertEquals(direct("const n = count.toLocaleString('en-US');"), ["toLocaleString"]);
  assertEquals(direct("const d = date.toLocaleDateString();"), ["toLocaleDateString"]);
  assertEquals(direct("const t = date.toLocaleTimeString('de');"), ["toLocaleTimeString"]);
  assertEquals(direct("const f = new Intl.DateTimeFormat('en');"), ["Intl"]);
  assertEquals(direct("const c = Intl.getCanonicalLocales('en');"), ["Intl"]);
});

Deno.test("the formatting rule leaves case mapping and look-alikes alone", () => {
  assertEquals(direct("const lower = name.toLocaleLowerCase();"), []);
  assertEquals(direct("const upper = name.toLocaleUpperCase('tr');"), []);
  assertEquals(direct("const own = { Intl: 1 }; own.Intl;"), []);
  assertEquals(direct("const f = formats.number(3);"), []);
  assertEquals(direct("count['toLocaleString']();"), []);
  assertEquals(direct("const text = 'use toLocaleString and Intl';"), []);
});

Deno.test("the formatting rule reads only the app's code, and the string rule ignores its findings", () => {
  assertEquals(direct("count.toLocaleString()", "packages/i18n/src/formats.ts"), []);
  assertEquals(direct("count.toLocaleString()", "packages/app/src/messages/core.ts"), []);
  assertEquals(direct("count.toLocaleString()", "packages/app/src/notes.css"), []);
  assertEquals(found("const n = count.toLocaleString('en-US');"), []);
});

Deno.test("the formatting rule survives hostile source", () => {
  assertEquals(direct(""), []);
  assertEquals(direct("a".repeat(200_000)), []);
  assertEquals(direct("const __proto__ = constructor.toLocaleString();"), ["toLocaleString"]);
});
