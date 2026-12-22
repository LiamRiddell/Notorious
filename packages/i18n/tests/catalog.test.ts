/**
 * @module
 * Catalog files are data: read through a schema, checked entry by entry and never evaluated. A
 * file that is huge, truncated, repeats a key, names a prototype word, or is for another language
 * is refused whole; an entry with a bad id, a control or direction-overriding character, or a
 * message that does not parse is left out with its reason; English is checked the same way.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  catalogOf,
  compareCatalogs,
  entryProblem,
  findDuplicateKey,
  hasForbiddenCharacter,
  MAX_CATALOG_CHARS,
  MAX_ID,
  parseCatalogText,
  problemsInSource,
} from "../module.ts";

const FIXTURE = new URL("./fixtures/qaa.json", import.meta.url);

function file(messages: Record<string, unknown>, language = "qaa"): string {
  return JSON.stringify({ format: 1, language, messages });
}

Deno.test("the test language's file is read, every entry kept", async () => {
  const read = parseCatalogText(await Deno.readTextFile(FIXTURE), "qaa");
  assert(read.ok);
  assertEquals(read.rejected, []);
  assertEquals(read.catalog.size, 3);
  assertEquals(read.catalog.source("titleBar.home"), "Hoome");
  assertEquals(read.catalog.message("nothing.here"), undefined);
});

Deno.test("a file that is not what it should be is refused whole, with a reason", () => {
  const refused: [string, string | undefined][] = [
    ["", "is not valid JSON"],
    ["{", "is not valid JSON"],
    ['{"format":1,"language":"qaa","messages":{"a.b":"x"', "is not valid JSON"],
    ["[]", undefined],
    ["null", undefined],
    ['{"format":2,"language":"qaa","messages":{}}', undefined],
    ['{"format":1,"language":"qaa"}', undefined],
    ['{"format":1,"language":"qaa","messages":[]}', undefined],
    ['{"format":1,"language":"qaa","messages":{},"extra":1}', undefined],
    ['{"format":1,"language":"not a tag","messages":{}}', "names no valid language"],
    [file({}, "fr"), "is for another language"],
  ];
  for (const [text, problem] of refused) {
    const read = parseCatalogText(text, "qaa");
    assert(!read.ok, text);
    assert(read.problem !== "", text);
    if (problem !== undefined) assertEquals(read.problem, problem, text);
  }
});

Deno.test("a repeated key is refused, even though JSON would keep the last one silently", () => {
  const twice = '{"format":1,"language":"qaa","messages":{"a.b":"one","a.b":"two"}}';
  const read = parseCatalogText(twice, "qaa");
  assert(!read.ok);
  assertEquals(read.problem, 'repeats the key "a.b"');
  assertEquals(findDuplicateKey('{"a":{"x":1},"b":{"x":2}}'), undefined);
  assertEquals(findDuplicateKey('{"a":[{"x":1},{"x":2}],"b":"a\\"x"}'), undefined);
  assertEquals(findDuplicateKey('{"a":1,"\\u0061":2}'), "a");
  assertEquals(findDuplicateKey('{"a":"{\\",\\"a\\":"}'), undefined);
});

Deno.test("hostile: prototype words as keys refuse the file; none reaches a lookup", async () => {
  await expectPrototypeUntouched(() => {
    const inherited = '{"format":1,"language":"qaa","messages":{"__proto__":{"a.b":"x"}}}';
    assert(!parseCatalogText(inherited, "qaa").ok);
    for (const word of PROTOTYPE_WORDS) {
      const read = parseCatalogText(file({ [word]: "x", "ok.id": "fine" }), "qaa");
      if (!read.ok) continue;
      assertEquals(read.catalog.source(word), undefined, word);
      assertEquals(read.catalog.source("ok.id"), "fine");
      assertEquals(read.rejected.map((entry) => entry.id), [word]);
    }
  });
});

Deno.test("hostile: a file too large is refused before it is read", () => {
  const huge = file({ "a.b": "x".repeat(MAX_CATALOG_CHARS) });
  const read = parseCatalogText(huge, "qaa");
  assert(!read.ok);
  assertEquals(read.problem, "is too large");
  assert(!parseCatalogText(undefined).ok);
});

Deno.test("hostile: too many messages are refused", () => {
  const many: Record<string, string> = {};
  for (let index = 0; index < 20_001; index += 1) many[`a.n${index}`] = "x";
  assert(!parseCatalogText(file(many), "qaa").ok);
});

/**
 * The characters a test names by code point, so no invisible or direction-changing character is
 * written into this file itself.
 */
function chars(...codePoints: number[]): string[] {
  return codePoints.map((codePoint) => String.fromCodePoint(codePoint));
}

Deno.test("an entry with a bad id, text or message is left out with its reason", () => {
  // Every entry but the first breaks one rule: id grammar, type, syntax, characters or size.
  const [cyrillicA, bidiOverride, nul, lone] = chars(0x0430, 0x202e, 0, 0xd800);
  const read = parseCatalogText(
    file({
      "good.one": "Fine",
      "Bad.Case": "x",
      "single": "x",
      "a.b-c": "x",
      [`${chars(0xfc)}ni.code`]: "x",
      [`a.${cyrillicA}b`]: "look-alike letter",
      "a.b.": "x",
      [`a.${"b".repeat(MAX_ID)}`]: "too long an id",
      "bad.type": 5,
      "bad.syntax": "Open {name",
      "bad.bidi": `evil ${bidiOverride}exe.txt`,
      "bad.null": `a${nul}b`,
      "bad.lone": `a${lone}b`,
      "bad.long": "x".repeat(5_000),
    }),
    "qaa",
  );
  assert(read.ok);
  assertEquals([...read.catalog.ids()], ["good.one"]);
  assertEquals(read.rejected.length, 13);
  for (const entry of read.rejected) assert(!entry.reason.includes("evil"), entry.reason);
});

Deno.test("hostile: direction-changing and invisible characters are refused, marks and joiners kept", () => {
  const refused = chars(
    0x202a,
    0x202b,
    0x202c,
    0x202d,
    0x202e,
    0x2066,
    0x2067,
    0x2068,
    0x2069,
    0x200b,
    0x2060,
    0xfeff,
    0x2028,
    0x07,
    0x85,
  );
  for (const char of refused) {
    assert(hasForbiddenCharacter(`a${char}b`), JSON.stringify(char));
  }
  // Direction marks and joiners are what right-to-left and Indic writing needs.
  const allowed = [0x200e, 0x200f, 0x061c, 0x200c, 0x200d].map((point) =>
    `a${String.fromCodePoint(point)}b`
  );
  for (const text of [...allowed, "tab\there", "two\nlines", "emoji \u{1F600}"]) {
    assertEquals(hasForbiddenCharacter(text), false, JSON.stringify(text));
  }
});

Deno.test("hostile: script-shaped text in a message stays text and is kept as written", () => {
  const text = "<script>alert(1)</script> <img src=x onerror=alert(1)> ${constructor}";
  // Template syntax from other systems is not message syntax, so it is refused, not run.
  assert(entryProblem("a.b", "{{7*7}}") !== undefined);
  assertEquals(entryProblem("a.b", text), undefined);
  assertEquals(entryProblem("a.b", "<b>{name}</b>"), undefined);
  const read = parseCatalogText(file({ "a.script": "<script>alert(1)</script>" }), "qaa");
  assert(read.ok);
  assertEquals(read.catalog.source("a.script"), "<script>alert(1)</script>");
});

Deno.test("English is checked the same way: its entries are valid ids and readable messages", () => {
  const english = catalogOf("en", {
    "a.b": "Fine {n, plural, one {#} other {#s}}",
    "bad": "x",
    "c.d": "{",
  });
  assertEquals(problemsInSource(english).map((entry) => entry.id), ["bad", "c.d"]);
});

Deno.test("a translation must have an English message for each id and the same arguments", () => {
  // A translation may add plural categories and leave messages out, but not change arguments.
  const english = catalogOf("en", {
    "a.one": "Open {name}",
    "a.count": "{n, plural, one {# note} other {# notes}}",
    "a.plain": "Home",
    "a.untranslated": "Back",
  });
  const good = catalogOf("fr", {
    "a.one": "Ouvrir {name}",
    "a.count": "{n, plural, one {# note} many {# notes} other {# notes}}",
    "a.plain": "Accueil",
  });
  assertEquals(compareCatalogs(english, good), []);
  const bad = catalogOf("fr", {
    "a.one": "Ouvrir {nom}",
    "a.count": "{n} notes",
    "a.plain": "Accueil {extra}",
    "a.stale": "Plus là",
  });
  assertEquals(compareCatalogs(english, bad), [
    { id: "a.one", problem: "arguments differ" },
    { id: "a.count", problem: "arguments differ" },
    { id: "a.plain", problem: "arguments differ" },
    { id: "a.stale", problem: "not in English" },
  ]);
});

Deno.test("the shipped test language agrees with its English", async () => {
  const english = catalogOf("en", {
    "titleBar.home": "Home",
    "titleBar.boards": "{count, plural, one {# board} other {# boards}}",
    "titleBar.openNamed": "Open {name}",
  });
  const read = parseCatalogText(await Deno.readTextFile(FIXTURE), "qaa");
  assert(read.ok);
  assertEquals(compareCatalogs(english, read.catalog), []);
});
