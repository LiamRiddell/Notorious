import { assertEquals, assertThrows } from "@std/assert";
import { readAttributes, readText } from "./tagText.ts";

Deno.test("readText: reads each reference once, by name, by number and in either case", () => {
  assertEquals(readText("a &amp;&amp; b"), "a && b");
  assertEquals(readText("&lt;key&gt; &quot;x&quot; &apos;y&apos;"), "<key> \"x\" 'y'");
  assertEquals(readText("&#38; &#x26; &AMP; &#x1F5D2;"), "& & & \u{1F5D2}");
  assertEquals(readText("one&nbsp;two"), "one two");
  // Read once and no more, so a command about HTML keeps the reference its author escaped.
  assertEquals(readText("&amp;amp; &amp;lt;"), "&amp; &lt;");
});

Deno.test("readText: text with no reference is left as it is", () => {
  for (const text of ["", "plain", "a && b", "?a=1&copy=2", "{{linuxDebFile}}", "&;", "& amp;"]) {
    assertEquals(readText(text), text);
  }
});

Deno.test("readText: refuses a reference it cannot read, and a brace that would read as a placeholder", () => {
  const refused = [
    "&rarr;",
    "&constructor;",
    "&toString;",
    "&#0;",
    "&#xD800;",
    "&#x110000;",
    "&#99999999999;",
    "&#123;",
    "&#x7d;",
  ];
  for (const reference of refused) {
    assertThrows(() => readText(`a ${reference} b`), Error, `cannot hold "${reference}"`);
  }
});

Deno.test("readText: a very long text of ampersands is read at once", () => {
  const long = "&a".repeat(500_000);
  assertEquals(readText(long), long);
});

Deno.test("readAttributes: reads names and values as text, and refuses a name set twice", () => {
  assertEquals(
    [...readAttributes(' variant="outline" dot href="a b" value="a &amp;&amp; &quot;b&quot;"')],
    [["variant", "outline"], ["dot", ""], ["href", "a b"], ["value", 'a && "b"']],
  );
  assertEquals([...readAttributes("")], []);
  assertThrows(() => readAttributes(' size="sm" size="lg"'), Error, "set twice");
  assertThrows(() => readAttributes(' label="&rarr;"'), Error, 'cannot hold "&rarr;"');
});
