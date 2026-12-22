/**
 * @module
 * The pieces of the relationship text (ADR-0320): labels on one line and cut at 120 characters,
 * quoted text that hostile labels cannot break out of, aliases that are never a Mermaid keyword
 * or an edge end mark, and the line each kind of block and each look of connector is written as.
 */
import "#sticky-kind";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import {
  edgeLine,
  type EdgeLook,
  geometryLine,
  isAlias,
  MAX_LABEL_CHARACTERS,
  mermaidText,
  nextAlias,
  nodeLine,
  oneLine,
  subgraphLine,
} from "../src/relationships/relationshipText.ts";

Deno.test("relationship text: a label is one line, folded and cut at 120 characters", () => {
  assertEquals(oneLine("  Plan\n\tthe   launch \r\n"), "Plan the launch");
  assertEquals(oneLine(""), "");
  assertEquals(oneLine("x".repeat(MAX_LABEL_CHARACTERS)), "x".repeat(MAX_LABEL_CHARACTERS));
  const cut = oneLine("y".repeat(MAX_LABEL_CHARACTERS + 1));
  assertEquals([...cut].length, MAX_LABEL_CHARACTERS);
  assert(cut.endsWith("…"));
  // A cut never splits a character made of two halves.
  const letters = oneLine("\u{1D538}".repeat(200));
  assertEquals([...letters].length, MAX_LABEL_CHARACTERS);
  assert(letters.toWellFormed() === letters);
});

Deno.test("hostile: marks that turn text around are dropped, broken halves are mended", () => {
  assertEquals(oneLine("‮evil.txt"), "evil.txt");
  assertEquals(oneLine("a⁦b⁩c"), "abc");
  assertEquals(oneLine("\uD800"), "�");
  assertEquals(oneLine("\u0000nul"), "nul");
});

Deno.test("hostile: quoted text never holds a quote, a pipe, an entity start or markup", () => {
  for (const edge of [...TEXT_EDGES, 'end"]) --> x["', "a|b", "`md`", "#35;", "\\", "<b>"]) {
    const written = mermaidText(oneLine(edge));
    assert(!/["|`\\<>]/.test(written), written.slice(0, 80));
    // Every # left starts one of the entity codes written for the characters above.
    assert(!/#(?!\d+;)/.test(written), written.slice(0, 80));
  }
  assertEquals(mermaidText(""), " ");
  assertEquals(mermaidText('say "hi" | <b>'), "say #34;hi#34; #124; #60;b#62;");
});

Deno.test("relationship text: aliases come in order, never twice, never a keyword or o or x", () => {
  const seen = new Set<string>();
  let next = 0;
  for (let i = 0; i < 20_000; i++) {
    const given = nextAlias(next);
    assert(given.next > next);
    next = given.next;
    assert(isAlias(given.alias), given.alias);
    assert(!seen.has(given.alias), given.alias);
    seen.add(given.alias);
  }
  assertEquals(nextAlias(0).alias, "a");
  for (const word of ["end", "graph", "lr", "td", "subgraph", "style", "click"]) {
    assert(!seen.has(word), word);
    assertEquals(isAlias(word), false);
  }
  for (const value of ["", "o1", "x", "A", "a-b", "__proto__", "a".repeat(13)]) {
    assertEquals(isAlias(value), false, value);
  }
});

Deno.test("relationship text: each kind reads from its shape, a frame is a subgraph", () => {
  assertEquals(nodeLine("a", "sticky", "Plan", "labels"), 'a["Plan"]');
  assertEquals(nodeLine("a", "note", "Plan", "labels"), 'a[["Plan"]]');
  assertEquals(nodeLine("a", "image", "Plan", "labels"), 'a["image: Plan"]');
  assertEquals(nodeLine("a", "stroke", "", "labels"), 'a["stroke"]');
  assertEquals(nodeLine("a", "note", "Plan", "topology"), 'a[["note"]]');
  assertEquals(subgraphLine("f", "frame", "Partners", "labels"), 'subgraph f["Partners"]');
  assertEquals(subgraphLine("g", "group", "", "labels"), 'subgraph g["group"]');
  assertEquals(subgraphLine("f", "frame", "Partners", "topology"), 'subgraph f["frame"]');
  assertEquals(
    geometryLine("a", { x: 1.234, y: -5, w: 300, h: 200.5 }),
    "%% a at 1.23 -5 size 300 200.5",
  );
});

Deno.test("relationship text: each connector look is its own link, named by its alias", () => {
  const edge = (direction: "forward" | "backward" | "both" | "none", dashed = false, label = "") =>
    edgeLine({ alias: "k", fromAlias: "a", toAlias: "b", direction, dashed, label }, "labels");
  assertEquals(edge("forward"), "a k@--> b");
  assertEquals(edge("backward"), "b k@--> a");
  assertEquals(edge("both"), "a k@<--> b");
  assertEquals(edge("none"), "a k@--- b");
  assertEquals(edge("forward", true), "a k@-.-> b");
  assertEquals(edge("both", true), "a k@<-.-> b");
  assertEquals(edge("none", true), "a k@-.- b");
  assertEquals(edge("forward", false, 'if "no"'), 'a k@-->|"if #34;no#34;"| b');
  const look: EdgeLook = {
    alias: "k",
    fromAlias: "a",
    toAlias: "b",
    direction: "forward",
    dashed: false,
    label: "yes",
  };
  assertEquals(edgeLine(look, "topology"), "a k@--> b");
  assertNotEquals(edgeLine(look, "labels"), "a k@--> b");
});
