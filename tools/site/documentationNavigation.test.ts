import { assertEquals, assertStringIncludes } from "@std/assert";
import { reachableCode, wrapDocumentationPage } from "./documentationNavigation.ts";

Deno.test("reachableCode gives a plain code block focus and a name", () => {
  assertEquals(
    reachableCode("<pre><code>a</code></pre>"),
    '<pre tabindex="0" role="group" aria-label="Code example"><code>a</code></pre>',
  );
});

Deno.test("reachableCode keeps what a block already sets and does not double it", () => {
  const own = '<pre class="x" tabindex="-1" aria-label="Own"><code>a</code></pre>';
  assertEquals(reachableCode(own), own);
  assertEquals(
    reachableCode(reachableCode("<pre><code>a</code></pre>")).match(/tabindex/g)?.length,
    1,
  );
});

Deno.test("reachableCode leaves text that only starts with pre, and pages without code, alone", () => {
  const text = "<p>a <prefix>b</prefix> <preview>c</preview></p>";
  assertEquals(reachableCode(text), text);
  assertEquals(reachableCode(""), "");
});

Deno.test("reachableCode handles many blocks and hostile attributes", () => {
  const out = reachableCode('<pre data-x=">"><code>1</code></pre><pre><code>2</code></pre>');
  assertEquals(out.match(/tabindex="0"/g)?.length, 2);
});

Deno.test("a docs page wrapped in the shell has reachable code blocks", () => {
  const page = wrapDocumentationPage("mcp", "<h1>T</h1><pre><code>x</code></pre>");
  assertStringIncludes(page, '<pre tabindex="0" role="group" aria-label="Code example">');
});
