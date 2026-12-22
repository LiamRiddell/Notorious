/**
 * @module
 * The Mermaid diagram's rail slot, composed with the real plugin (#1905, ADR-0466): its flyout is a
 * list of the eight starters in order, a choice picks the tool with it, the slot shows the starter
 * used last, and a choice from outside that the slot does not offer shows the slot's own face.
 */
import "#plugin-words";
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { composePage } from "@notorious/app/page";
import { flyoutSections, railSlots } from "@notorious/app";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

composePage(PAGE_PLUGIN_PACKAGES);

/**
 * The Mermaid diagram's slot on the composed rail.
 */
function diagramSlot() {
  const slot = railSlots().find((entry) => entry.id === "mermaid");
  assert(slot !== undefined, "the Mermaid diagram's slot");
  return slot;
}

Deno.test("diagram rail slot: the flyout lists the eight starters as rows, in order", () => {
  const slot = diagramSlot();
  const sections = flyoutSections(slot);
  assertEquals(sections.length, 1);
  const section = sections[0];
  assert(section !== undefined && section.kind === "list" && Array.isArray(section.items));
  const labels = section.items.map((item) => typeof item === "string" ? item : item.label);
  assertEquals(labels, [
    "Flowchart",
    "Sequence",
    "Class",
    "State",
    "ER",
    "Gantt",
    "Mind map",
    "Timeline",
  ]);
});

Deno.test("diagram rail slot: a choice picks the tool with it, and the slot shows the last used", () => {
  const slot = diagramSlot();
  assertEquals(slot.pick?.("gantt"), {
    command: "app.tool.set",
    input: { tool: "mermaid", variant: "gantt" },
  });
  assertEquals(slot.face("select").label, "Mermaid diagram");
  assertEquals(slot.face("mermaid", "sequence").label, "Sequence");
  assertEquals(slot.face("mermaid", "sequence").key, "Shift+M");
});

Deno.test("diagram rail slot: a choice it does not offer shows its own face", () => {
  const slot = diagramSlot();
  for (const word of [...PROTOTYPE_WORDS, "", "pie", "x".repeat(10_000)]) {
    assertEquals(slot.face("mermaid", word).label, "Mermaid diagram", JSON.stringify(word));
  }
});
