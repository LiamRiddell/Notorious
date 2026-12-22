/**
 * @module
 * The count of nodes a flowchart's source names (`mermaidNodeCount`, #1904): distinct ids across
 * arrows, chains, `&` groups, labels and styling, and nothing for any other type. Hostile: labels
 * that look like links, prototype words as ids, a million lines, a front matter that never closes
 * and sources that are no diagram at all.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { mermaidNodeCount, MOST_COUNTED_NODES } from "../blocks.ts";

Deno.test("mermaid nodes: the starter's two steps and a chain count each id once", () => {
  assertEquals(mermaidNodeCount("flowchart LR\n  idea[Idea] --> plan[Plan]"), 2);
  assertEquals(mermaidNodeCount("graph TD\n  a --> b\n  b --> c\n  c --> a\n  c --> d"), 4);
  assertEquals(mermaidNodeCount("flowchart TD\n  a --> b --> c --> d"), 4);
});

Deno.test("mermaid nodes: groups, link kinds, spoken links and labels on links", () => {
  assertEquals(mermaidNodeCount("flowchart LR\n  a & b --> c & d"), 4);
  assertEquals(mermaidNodeCount("flowchart LR\n  a -.-> b ==> c --- d ~~~ e"), 5);
  assertEquals(mermaidNodeCount("flowchart LR\n  a -- yes --> b\n  b -->|no| c"), 3);
  assertEquals(mermaidNodeCount("flowchart LR\n  a <--> b\n  b --o c\n  c --x d\n  d x--x e"), 5);
  assertEquals(mermaidNodeCount("flowchart LR;a-->b;b-->c"), 3);
  assertEquals(mermaidNodeCount("flowchart LR\n  solo"), 1);
});

Deno.test("mermaid nodes: labels, shapes, quotes and styling add no nodes", () => {
  assertEquals(mermaidNodeCount('flowchart LR\n  a["x --> y"] --> b{{"p --> q"}}'), 2);
  assertEquals(mermaidNodeCount("flowchart LR\n  a[(db)] --> b((hub)) --> c>flag]"), 3);
  const source = [
    "flowchart LR",
    "  %% a --> z",
    "  subgraph one [Group]",
    "    a --> b",
    "  end",
    "  style a fill:#f9f",
    "  classDef hot fill:#f00",
    "  class b hot",
    "  click a callback",
    "  linkStyle 0 stroke:red",
    "  direction TB",
    "  classify --> style1",
  ].join("\n");
  assertEquals(mermaidNodeCount(source), 4);
});

Deno.test("mermaid nodes: front matter, comments and line ends are skipped, as the type reader does", () => {
  assertEquals(
    mermaidNodeCount("---\ntitle: One --> two\n---\n%% note\nflowchart LR\r\n  a --> b\r\n"),
    2,
  );
  assertEquals(mermaidNodeCount("---\ntitle: never closes\nflowchart LR\n  a --> b"), undefined);
});

Deno.test("mermaid nodes: another type, an empty source or no nodes say nothing", () => {
  assertEquals(mermaidNodeCount("sequenceDiagram\n  a ->> b: hi"), undefined);
  assertEquals(mermaidNodeCount('pie\n  "a" : 1'), undefined);
  assertEquals(mermaidNodeCount(""), undefined);
  assertEquals(mermaidNodeCount("flowchart LR"), undefined);
  assertEquals(mermaidNodeCount("not a diagram at all"), undefined);
});

Deno.test("mermaid nodes: hostile text counts nothing wrong and never throws (adversarial)", () => {
  // A prototype word as an id is one node, not a property read.
  for (const word of PROTOTYPE_WORDS) {
    if (!/^[\p{L}\p{N}_]+$/u.test(word)) continue;
    assertEquals(mermaidNodeCount(`flowchart LR\n  ${word} --> ${word}x`), 2, word);
  }
  for (const edge of TEXT_EDGES) {
    const count = mermaidNodeCount(`flowchart LR\n  ${edge}`);
    assertEquals(count === undefined || count >= 1, true, JSON.stringify(edge));
  }
  // A million blank lines cost a short scan, and a count stops at its most.
  assertEquals(mermaidNodeCount("flowchart LR\n" + "\n".repeat(1_000_000) + "a --> b"), undefined);
  const wide = "flowchart LR\n" + Array.from({ length: 1_900 }, (_, at) => `n${at} --> m${at}`)
    .join("\n");
  assertEquals(mermaidNodeCount(wide), 3_800);
  const huge = "flowchart LR\n" +
    Array.from({ length: 1_900 }, (_, at) => `a${at} & b${at} & c${at}`)
      .join("\n");
  assertEquals((mermaidNodeCount(huge) ?? 0) <= MOST_COUNTED_NODES, true);
  // One enormous line of arrows, and unbalanced labels, finish.
  assertEquals(mermaidNodeCount("flowchart LR\n" + "a --> ".repeat(50_000) + "b"), 2);
  assertEquals(mermaidNodeCount("flowchart LR\n  a[[[[[ --> b(((( --> c{{{{"), 3);
});
