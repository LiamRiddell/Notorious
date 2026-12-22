/**
 * @module
 * The text helpers: the five markup characters escaped and nothing else, script-shaped,
 * look-alike, invisible, prototype-named and huge text, and every way a character can be broken.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { escapeMarkup, hasLoneSurrogate } from "../module.ts";

Deno.test("escapeMarkup: the five characters that end text or an attribute are escaped", () => {
  assertEquals(
    escapeMarkup(`<a href="x" title='y'>&</a>`),
    "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
  );
  assertEquals(
    escapeMarkup(`<a href="x">'&'</a>`),
    "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
  );
  // An entity already written is escaped again, so the text shows as it was typed.
  assertEquals(escapeMarkup("&amp;"), "&amp;amp;");
});

Deno.test("escapeMarkup: text holding none of the five is the same string", () => {
  // A Cyrillic look-alike of a Latin letter and a zero-width space are text like any other.
  const lookAlike = `${String.fromCharCode(0x430)}dmin`;
  const invisible = `a${String.fromCharCode(0x200b)}b`;
  for (const text of ["", "Café \u{1F600}", "plain words", lookAlike, invisible]) {
    assertEquals(escapeMarkup(text), text);
  }
});

Deno.test("escapeMarkup: hostile text never leaves a tag, an attribute or an entity open", () => {
  for (const text of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    const written = escapeMarkup(text);
    assertFalse(/[<>"']/.test(written), JSON.stringify(text.slice(0, 20)));
    // Every ampersand left starts one of the entities written here.
    assertFalse(/&(?!amp;|lt;|gt;|quot;|#39;)/.test(written), JSON.stringify(text.slice(0, 20)));
  }
});

Deno.test("escapeMarkup: a long text of markup is escaped whole, and the same twice", () => {
  const text = "<b>".repeat(100_000);
  const written = escapeMarkup(text);
  assertEquals(written.length, 100_000 * "&lt;b&gt;".length);
  assertEquals(escapeMarkup(text), written);
});

Deno.test("hasLoneSurrogate: whole characters are not broken, wherever they sit", () => {
  const pair = String.fromCharCode(0xd83d, 0xde00);
  for (const text of ["", "plain", "Pack \u{1F600} ٣ Ρ <script>", "\u{1F600}\u{1F600}", pair]) {
    assertFalse(hasLoneSurrogate(text), JSON.stringify(text));
  }
});

Deno.test("hasLoneSurrogate: half a pair at the start, the middle or the end is broken", () => {
  for (
    const broken of ["\uD800", "a\uDC00", "\uDC00\uD800", "x\uD83D", "\uDE00\uD83D", "a\uD83Db"]
  ) {
    assert(hasLoneSurrogate(broken), JSON.stringify(broken));
  }
});

Deno.test("hasLoneSurrogate: the text edges and a huge text", () => {
  for (const text of TEXT_EDGES) {
    assertEquals(hasLoneSurrogate(text), text === "\uD800", JSON.stringify(text.slice(0, 20)));
  }
  assertFalse(hasLoneSurrogate("\u{1F600}".repeat(500_000)));
  assert(hasLoneSurrogate(`${"\u{1F600}".repeat(500_000)}\uD800`));
});
