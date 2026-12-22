/**
 * @module
 * Rich text as it travels (#170, ADR-0121): the link rule every writer shares, and the schemas a
 * mark and a line format are read through.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import { LINE_FORMAT, LINK_REFUSAL, MAX_LINK, readLink, TEXT_MARK } from "../module.ts";

Deno.test("links: web and mail addresses are stored as the URL standard writes them", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["example.com", "https://example.com"],
    ["  example.com/a  ", "https://example.com/a"],
    ["https://example.com/", "https://example.com/"],
    ["HTTP://EXAMPLE.com/Path?q=1#top", "http://example.com/Path?q=1#top"],
    ["mailto:ana@example.com", "mailto:ana@example.com"],
    ["example.com:8080/x", "https://example.com:8080/x"],
    ["https://x.y/a b", "https://x.y/a%20b"],
  ];
  for (const [typed, stored] of cases) {
    assertEquals(readLink(typed), { ok: true, url: stored }, typed);
    // Reading what is stored gives it back unchanged, so every replica stores one value.
    assertEquals(readLink(stored), { ok: true, url: stored }, stored);
  }
});

Deno.test("links: every scheme but the web's and mail's is refused, in any case", () => {
  for (
    const typed of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,x",
      "file:///c:/x",
      "vbscript:x",
      "ftp://x.y",
    ]
  ) {
    assertEquals(readLink(typed), { ok: false, message: LINK_REFUSAL }, typed);
  }
});

Deno.test("links: a path or a file share with no scheme is refused, not read as a web address", () => {
  for (
    const typed of ["\\\\server\\share\\run.exe", "//server/share", "/etc/passwd", "\\Windows"]
  ) {
    assertEquals(readLink(typed), { ok: false, message: LINK_REFUSAL }, typed);
  }
  // A web address written with backslashes is still the web address.
  assertEquals(readLink("https:\\\\example.com"), { ok: true, url: "https://example.com" });
});

Deno.test("links: a look-alike host is written as punycode, so the hover shows it", () => {
  const read = readLink("https://ex\u0430mple.com/login");
  assert(read.ok);
  assertEquals(read.url, "https://xn--exmple-4nf.com/login");
});

Deno.test("links: empty, too long, hidden characters and no address are refused by name", () => {
  for (
    const typed of [
      "",
      "   ",
      "https://",
      "mailto:",
      "hello world",
      "a\u202Eb.com",
      "a\u200Bb.com",
      "x.y\nz.com",
    ]
  ) {
    assertEquals(readLink(typed).ok, false, JSON.stringify(typed));
  }
  const long = readLink(`https://x.y/${"a".repeat(MAX_LINK)}`);
  assertEquals(long, { ok: false, message: "A link is at most 2,048 characters" });
  assertEquals(readLink("x".repeat(10_000)).ok, false);
  for (const typed of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    const read = readLink(typed);
    if (read.ok) assert(/^(?:https?:\/\/|mailto:)/.test(read.url), typed);
  }
});

Deno.test("links: security: invisible characters that hide part of an address are refused (#831)", () => {
  const refusal = {
    ok: false,
    message: "A link cannot hold control or direction characters",
  } as const;
  for (
    const hidden of ["\u00AD", "\u0085", "\u009B", "\u061C", "\u180E", "\u2060", "\uFFF9"]
  ) {
    assertEquals(readLink(`pay${hidden}pal.com`), refusal, JSON.stringify(hidden));
  }
  // A tag character is two UTF-16 units and is read as one character, whole.
  assertEquals(readLink("https://example.com/\u{E0041}\u{E0042}"), refusal);
  assertEquals(readLink("example\u2028.com"), refusal, "a line separator is refused as before");
  // The characters beside those ranges are ordinary text in a path.
  assertEquals(readLink("https://example.com/\u00AE").ok, true);
});

Deno.test("marks: a run reads forwards with a known mark; a line format with a known list", () => {
  assert(check(TEXT_MARK, { from: 0, to: 1, mark: "bold" }).ok);
  assert(check(TEXT_MARK, { from: 0, to: 1, mark: "link", value: "https://x.y" }).ok);
  for (
    const value of [
      { from: 1, to: 1, mark: "bold" },
      { from: 2, to: 1, mark: "bold" },
      { from: 0, to: 1, mark: "__proto__" },
      { from: 0, to: 1, mark: "bold", extra: true },
      { from: -1, to: 1, mark: "bold" },
      { from: 0, to: 1, mark: "link", value: "x".repeat(MAX_LINK + 1) },
    ]
  ) {
    assertEquals(check(TEXT_MARK, value).ok, false, JSON.stringify(value).slice(0, 80));
  }
  assert(check(LINE_FORMAT, { line: 0, list: "bullet", indent: 4 }).ok);
  for (
    const value of [{ line: 0, list: "dash" }, { line: 0, list: "bullet", indent: 5 }, {
      line: -1,
      list: "bullet",
    }]
  ) {
    assertEquals(check(LINE_FORMAT, value).ok, false, JSON.stringify(value));
  }
});
