/**
 * @module
 * The chip a paste of text offers (#225, #1905): Mermaid source made a diagram offers Paste as a
 * note, which runs the same text as it is; a block link offers to go to its blocks; prose, text
 * pasted as it is or laid out another way offers neither; with the diagrams plugin off, or no chip
 * port, nothing is offered. Hostile: prototype names, script-shaped text, a paste that is not text.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { EditAction } from "../src/editing/editController/editTypes.ts";
import { offerForText } from "../src/pasteOffers.ts";
import "./diagramStandIn.ts";

const FLOW = "flowchart LR\n  a --> b";

/**
 * Ports that keep the chips offered.
 */
function recorder() {
  const chips: { message: string; action: EditAction }[] = [];
  const asNote: unknown[] = [];
  return {
    chips,
    asNote,
    ports: { offer: (message: string, action: EditAction) => chips.push({ message, action }) },
    again: (content: unknown) => asNote.push(content),
  };
}

Deno.test("paste offers: Mermaid made a diagram offers Paste as a note, which pastes it as it is", () => {
  const { chips, asNote, ports, again } = recorder();
  assertEquals(offerForText(ports, { text: FLOW }, again), true);
  assertEquals(chips.map((chip) => [chip.message, chip.action.label]), [
    ["Pasted as a diagram", "Paste as a note"],
  ]);
  chips[0]?.action.run();
  assertEquals(asNote, [{ text: FLOW, asIs: true }]);
});

Deno.test("paste offers: prose, text as it is and text as lines offer nothing", () => {
  const { chips, ports, again } = recorder();
  for (
    const content of [
      { text: "Timeline for the launch\nwe ship on Friday" },
      { text: FLOW, asIs: true },
      { text: FLOW, as: "lines" },
      { text: FLOW, as: "diagram" },
      { html: "<p>x</p>" },
      { url: "https://example.com" },
      { table: [["a"]] },
    ]
  ) assertEquals(offerForText(ports, content, again), false, JSON.stringify(content));
  assertEquals(offerForText({}, { text: FLOW }, again), false, "no chip port, no chip");
  assertEquals(chips, []);
});

Deno.test("hostile: prototype names and script-shaped text offer nothing or a safe chip", () => {
  const { chips, ports, again } = recorder();
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(offerForText(ports, { text: `${word}\nmore` }, again), false, word);
  }
  assertEquals(offerForText(ports, { text: 5 }, again), false, "a text that is no string");
  assertEquals(chips, []);
  const script = "flowchart LR\n  a[<script>alert(1)</script>] --> b";
  assertEquals(offerForText(ports, { text: script }, again), true);
  assertEquals(chips.length, 1);
});

Deno.test("paste offers: a nested list offers nothing while the shapes a map is made of are not there", () => {
  const { chips, ports, again } = recorder();
  const list = ["- Topic", "  - A", "  - B"].join(String.fromCharCode(10));
  assertEquals(offerForText(ports, { text: list }, again, () => {}), false);
  assertEquals(chips, []);
});
