/**
 * @module
 * The Mermaid diagram tool's starters (#1905, ADR-0466): the flyout lists eight, each a few lines
 * of source that opens with its own type's keyword and fits the paste rule, the flowchart is the
 * one a click with no choice places, and a choice that is no starter (a prototype word, a name
 * from a newer build, oversized text) places no starter of its own.
 */
import "#plugin-words";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  MAX_MERMAID_PASTE,
  MERMAID_STARTER,
  mermaidKeyword,
  mermaidType,
  pastedMermaid,
} from "@notorious/model/blocks";
import { MAX_MERMAID_SOURCE } from "../src/diagramDefinition.ts";
import { DIAGRAM_STARTERS, STARTER_CHOICES, starterSource } from "../src/diagramStarters.ts";
import { MERMAID_VIEW } from "../src/diagramView.ts";

/**
 * The type each starter's source draws, by the starter's id.
 */
const TYPES: Readonly<Record<string, string>> = Object.freeze({
  flowchart: "Flowchart",
  sequence: "Sequence diagram",
  class: "Class diagram",
  state: "State diagram",
  er: "Entity relationship diagram",
  gantt: "Gantt chart",
  mindmap: "Mind map",
  timeline: "Timeline",
});

Deno.test("diagram starters: eight, in the flyout's order, each of its own type", () => {
  assertEquals(DIAGRAM_STARTERS.map((starter) => starter.id), Object.keys(TYPES));
  for (const starter of DIAGRAM_STARTERS) {
    assertEquals(mermaidType(starter.source), TYPES[starter.id], starter.id);
    assert(starter.source.split("\n").length >= 2, `${starter.id} has more than a keyword`);
    assert(starter.source.length < MAX_MERMAID_SOURCE, `${starter.id} is far below the limit`);
  }
});

Deno.test("diagram starters: each is text a paste would make a diagram of", () => {
  for (const starter of DIAGRAM_STARTERS) {
    assertEquals(pastedMermaid(starter.source), starter.source, starter.id);
    assert(starter.source.length < MAX_MERMAID_PASTE);
    assertNotEquals(mermaidKeyword(starter.source), undefined, starter.id);
  }
});

Deno.test("diagram starters: the flowchart is the one a click with no choice places", () => {
  assertEquals(starterSource("flowchart"), MERMAID_STARTER);
  assertEquals(starterSource(undefined), undefined);
});

Deno.test("diagram starters: every choice names its starter, with a label and a glyph", () => {
  assertEquals(
    STARTER_CHOICES.map((choice) => choice.id),
    DIAGRAM_STARTERS.map((starter) => starter.id),
  );
  for (const choice of STARTER_CHOICES) {
    assert(choice.label.length > 0, choice.id);
    assert(choice.icon.length > 0, choice.id);
    assertEquals(choice.tile, undefined, "a row, so the slot shows the last one used");
    const starter = DIAGRAM_STARTERS.find((entry) => entry.id === choice.id);
    assertEquals(starterSource(choice.id), starter?.source);
  }
  assertEquals(MERMAID_VIEW.tool?.variants, STARTER_CHOICES);
  assertEquals(MERMAID_VIEW.tool?.addText, starterSource);
});

Deno.test("diagram starters: a choice that is no starter places none of its own", async () => {
  const lookalikes = [" flowchart", "FLOWCHART", "flowchart\n", "pie"];
  const names = [...PROTOTYPE_WORDS, ...TEXT_EDGES, ...lookalikes];
  await expectPrototypeUntouched(() => {
    for (const name of [...names, "x".repeat(100_000)]) {
      assertEquals(starterSource(name), undefined, JSON.stringify(name.slice(0, 20)));
    }
  });
});
