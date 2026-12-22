/**
 * The input of `board.mermaid.check` (renderCommands.ts, #1905, ADR-0466): one Mermaid source of
 * 1 to 50,000 characters and nothing else. A source that is empty, past the limit, or shaped like a
 * script (a script tag, a `javascript:` address, an event attribute, also spelled with look-alike
 * or invisible characters) is refused by name before any window is asked, and nothing is left on
 * the prototype.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import { CHECK_DIAGRAM_INPUT } from "../module.ts";

/**
 * A short source that reads.
 */
const FLOWCHART = "flowchart LR\n  a --> b";

Deno.test("check diagram: a source of 1 to 50,000 characters reads", () => {
  const reads = [
    FLOWCHART,
    "sequenceDiagram\n  A->>B: on = off",
    "flowchart LR\n  Condition=x --> b",
    "x",
    "x".repeat(50_000),
  ];
  for (const source of reads) {
    assertEquals(check(CHECK_DIAGRAM_INPUT, { source }), { ok: true, value: { source } });
  }
});

Deno.test("check diagram: script-shaped text is refused by name, whatever its spelling", () => {
  const scripts = [
    "flowchart LR\n  a[<script>alert(1)</script>] --> b",
    "flowchart LR\n  a[<SCRIPT src=x>] --> b",
    "flowchart LR\n  a[< script>] --> b",
    'flowchart LR\n  click a href "javascript:alert(1)"',
    "flowchart LR\n  a[JavaScript :alert(1)] --> b",
    "flowchart LR\n  a[<img src=x onerror=alert(1)>] --> b",
    "flowchart LR\n  a[<b onclick = 1>] --> b",
    // Look-alikes: a full-width letter, and invisible characters inside the word.
    "flowchart LR\n  a[<\uFF53cript>] --> b",
    "flowchart LR\n  a[java\u200Bscript:alert(1)] --> b",
    "flowchart LR\n  a[<scr\u00ADipt>] --> b",
  ];
  for (const source of scripts) {
    const read = check(CHECK_DIAGRAM_INPUT, { source });
    assert(!read.ok, JSON.stringify(source));
    if (!read.ok) assert(read.problem.message.includes("script"), read.problem.message);
  }
});

Deno.test("hostile: an empty, oversized or misshapen input is refused and leaves the prototype alone", async () => {
  await expectPrototypeUntouched(() => {
    const refused: unknown[] = [
      { source: "" },
      { source: "   \n\t " },
      { source: "x".repeat(50_001) },
      { source: "x".repeat(5_000_000) },
      {},
      { source: 1 },
      { source: null },
      { source: FLOWCHART, block: "d1" },
      ...TEXT_EDGES.filter((text) => text.trim() === "").map((source) => ({ source })),
      ...PROTOTYPE_WORDS.map((word) => ({ [word]: FLOWCHART })),
      JSON.parse('{"__proto__":{"polluted":true},"source":"flowchart LR\\n a --> b"}'),
      null,
      [],
    ];
    for (const input of refused) {
      assert(!check(CHECK_DIAGRAM_INPUT, input).ok, JSON.stringify(input)?.slice(0, 80));
    }
  });
});
