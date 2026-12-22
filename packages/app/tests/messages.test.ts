/**
 * @module
 * The message catalogs hold together (ADR-0272): every English message is a valid id and a
 * readable message, and every other language's catalog file agrees with English: no id English
 * lacks, the same arguments in every message, no entry the schema would leave out. There is no
 * other language yet, so the loop over `catalogs/` is empty today; the checks themselves are
 * proved on a test language in `packages/i18n/tests`, and again here on one made to disagree.
 */
import { assert, assertEquals } from "@std/assert";
import {
  catalogOf,
  compareCatalogs,
  MAX_MESSAGES,
  parseCatalogText,
  problemsInSource,
  SHIPPED_LANGUAGES,
  SOURCE_LANGUAGE,
} from "@notorious/i18n";
import { ENGLISH } from "../src/messages/english.ts";

const CATALOGS = new URL("../catalogs/", import.meta.url);

Deno.test("English: every id is a valid id and every message reads, with room to grow", () => {
  const english = catalogOf(SOURCE_LANGUAGE, ENGLISH);
  assertEquals(problemsInSource(english), []);
  assert(english.size < MAX_MESSAGES);
  assertEquals(english.size, Object.keys(ENGLISH).length, "no id is written twice");
});

Deno.test("each shipped language has a catalog file that agrees with English", async () => {
  const english = catalogOf(SOURCE_LANGUAGE, ENGLISH);
  for (const entry of SHIPPED_LANGUAGES) {
    if (entry.code === SOURCE_LANGUAGE) continue;
    const text = await Deno.readTextFile(new URL(`${entry.code}.json`, CATALOGS));
    const read = parseCatalogText(text, entry.code);
    assert(read.ok, `${entry.code}: ${read.ok ? "" : read.problem}`);
    assertEquals(read.rejected, [], `${entry.code} has entries the loader would drop`);
    assertEquals(compareCatalogs(english, read.catalog), [], entry.code);
  }
});

Deno.test("each file in catalogs/ is for a shipped language, and none is left over", async () => {
  const shipped = new Set(SHIPPED_LANGUAGES.map((entry) => `${entry.code}.json`));
  for await (const file of Deno.readDir(CATALOGS)) {
    if (file.name === "README.md") continue;
    assert(shipped.has(file.name), `${file.name} is not a shipped language's catalog`);
  }
});

Deno.test("the comparison would catch a translation that disagrees with English", () => {
  const english = catalogOf(SOURCE_LANGUAGE, ENGLISH);
  const broken = catalogOf("xx", {
    "settings.language.title": "{extra}",
    "settings.language.removedLongAgo": "Gone",
  });
  assertEquals(compareCatalogs(english, broken), [
    { id: "settings.language.title", problem: "arguments differ" },
    { id: "settings.language.removedLongAgo", problem: "not in English" },
  ]);
});
