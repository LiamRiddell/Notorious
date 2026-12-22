/**
 * @module
 * Why a source cannot be checked for an agent (`mermaidSourceProblem`, #1905, ADR-0466): empty,
 * past 50,000 characters, or holding a script tag, a `javascript:` address or an event attribute,
 * each named; any other source, whether it reads as Mermaid or not, has no problem here, since
 * reading it is the window's. Look-alike and invisible characters do not hide a script shape, and
 * a hostile source of megabytes costs a length check.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_MERMAID_PASTE, mermaidSourceProblem } from "../blocks.ts";

Deno.test("mermaid source problem: a source of any ordinary text has none", () => {
  const ordinary = [
    "flowchart LR\n  a --> b",
    "not mermaid at all",
    'pie title Pets\n  "Dogs" : 2',
    "flowchart LR\n  a[Turn on = yes] --> b[Condition=1]",
    "x".repeat(MAX_MERMAID_PASTE),
    ...PROTOTYPE_WORDS,
  ];
  for (const source of ordinary) {
    assertEquals(mermaidSourceProblem(source), null, source.slice(0, 40));
  }
});

Deno.test("mermaid source problem: empty and oversized sources are named", () => {
  for (const blank of ["", " ", "\n\t\r\n", "\u00A0"]) {
    assertEquals(mermaidSourceProblem(blank), "the source is empty", JSON.stringify(blank));
  }
  assertStringIncludes(
    mermaidSourceProblem("x".repeat(MAX_MERMAID_PASTE + 1)) ?? "",
    "longer than 50,000 characters",
  );
  assertStringIncludes(mermaidSourceProblem("x".repeat(20_000_000)) ?? "", "longer than");
});

Deno.test("mermaid source problem: script shapes are named, in any spelling", () => {
  const named: ReadonlyArray<readonly [string, string]> = [
    ["a[<script>x</script>]", "a script tag"],
    ["a[<  SCRIPT src=x>]", "a script tag"],
    ["a[<\uFF53cript>]", "a script tag"],
    ["a[<scr\u200Bipt>]", "a script tag"],
    ['click a href "javascript:alert(1)"', "a javascript: address"],
    ["a[JAVASCRIPT :x]", "a javascript: address"],
    ["a[java\u200Dscript:x]", "a javascript: address"],
    ["a[<img onerror=x>]", "an event attribute"],
    ["a[<b onclick = 1>]", "an event attribute"],
    ["onload=1", "an event attribute"],
  ];
  for (const [source, name] of named) {
    const problem = mermaidSourceProblem(`flowchart LR\n  ${source}`);
    assertStringIncludes(problem ?? "no problem", name, JSON.stringify(source));
  }
});

Deno.test("hostile: text edges never throw, and only blank ones have a problem", () => {
  for (const text of TEXT_EDGES) {
    const problem = mermaidSourceProblem(text);
    if (text.trim() === "") assertEquals(problem, "the source is empty");
    else if (problem !== null) assert(/refused|longer/.test(problem), problem);
  }
});
