/**
 * @module
 * The title a Mermaid diagram's source gives itself (`mermaidTitle`, #1904): the `title:` of the
 * front matter, else the first `%% title:` line, cleaned for a header. Hostile: controls and
 * bidirectional overrides, quotes, a title of megabytes, a source of a million blank lines, a
 * front matter that never closes, prototype words, and a title that is only blank.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_MERMAID_TITLE, mermaidTitle } from "../blocks.ts";

/**
 * A character by its code point, written so no invisible character sits in this file.
 */
const char = (code: number): string => String.fromCodePoint(code);

Deno.test("mermaid title: front matter first, then a %% title line", () => {
  assertEquals(
    mermaidTitle("---\ntitle: Checkout flow\n---\nflowchart LR\n  a --> b"),
    "Checkout flow",
  );
  assertEquals(mermaidTitle("%% title: Login\nflowchart LR\n  a --> b"), "Login");
  assertEquals(
    mermaidTitle("flowchart LR\n  a --> b\n  %%title:After the chart"),
    "After the chart",
  );
  // The front matter's wins over a comment.
  assertEquals(mermaidTitle("---\ntitle: One\n---\n%% title: Two\nflowchart LR"), "One");
  // A front matter with no title, then the comment.
  assertEquals(mermaidTitle("---\nconfig:\n  theme: dark\n---\n%% title: Two\npie"), "Two");
  assertEquals(
    mermaidTitle("flowchart LR\r\n%% TITLE: Windows lines\r\n a --> b"),
    "Windows lines",
  );
});

Deno.test("mermaid title: none for a source that names none", () => {
  for (const source of ["", "flowchart LR\n  a --> b", "%% a comment\npie", "pie title Pets"]) {
    assertEquals(mermaidTitle(source), undefined, JSON.stringify(source));
  }
  // A title in a node's text, or nested in the front matter's config, is not the diagram's.
  assertEquals(mermaidTitle("flowchart LR\n  a[title: x] --> b"), undefined);
  assertEquals(mermaidTitle("---\nconfig:\n  title: Nested\n---\npie"), undefined);
  assertEquals(mermaidTitle("---\ntitle:\n---\npie"), undefined);
  assertEquals(mermaidTitle("%% title:   \npie"), undefined);
});

Deno.test("mermaid title: quotes are taken off, blanks are one space, controls and overrides go", () => {
  assertEquals(mermaidTitle('%% title: "Quoted  name"\npie'), "Quoted name");
  assertEquals(mermaidTitle("%% title: 'Single'\npie"), "Single");
  assertEquals(mermaidTitle('%% title: "unclosed\npie'), '"unclosed');
  assertEquals(
    mermaidTitle(`%% title: a${char(0x202e)}b${char(0x200b)}c${char(7)}d\npie`),
    "a b c d",
  );
  assertEquals(mermaidTitle(`%% title: ${char(0x202e)}${char(0xfeff)}\npie`), undefined);
});

Deno.test("hostile: a long title is cut, a huge source costs a short read, and nothing throws", () => {
  const long = mermaidTitle(`%% title: ${"x".repeat(5_000_000)}\npie`) ?? "";
  assertEquals([...long].length, MAX_MERMAID_TITLE);
  const blank = "\n".repeat(1_000_000);
  assertEquals(mermaidTitle(`${blank}%% title: Too late\npie`), undefined);
  assertEquals(mermaidTitle("---\ntitle: Never closed\nflowchart LR"), undefined);
  assertEquals(mermaidTitle("---\n---\n%% title: After\npie"), "After");
  for (const word of PROTOTYPE_WORDS) assertEquals(mermaidTitle(`%% title: ${word}\npie`), word);
  for (const edge of TEXT_EDGES) assertEquals(typeof (mermaidTitle(edge) ?? ""), "string");
  assertEquals(mermaidTitle(`%% title: ${char(0xd800)}\npie`) !== "", true);
});
