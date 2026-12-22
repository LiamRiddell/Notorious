/**
 * @module
 * Mermaid source pasted from another app (#1905): a fence, or text whose first meaningful line
 * opens a diagram, makes a diagram centered on the point, in the frame there; prose, a lone
 * address, text pasted as it is or laid out as lines stays what it was; `as` diagram makes one of
 * any text. Hostile: 50,001 characters, prototype names, script-shaped text, a million lines, a
 * diagram kind that is off.
 */
import "./diagramStandIn.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  clipboardOperations,
  type ClipboardPasteInput,
  type ClipboardPlace,
  CommandError,
} from "@notorious/commands";

/**
 * A place with one frame under (0, 0) and ids counted up.
 */
function place(): ClipboardPlace {
  let next = 0;
  return {
    frameAt: (x, y) => Math.abs(x) < 1000 && Math.abs(y) < 1000 ? "f1" : null,
    newId: () => `b${++next}`,
  };
}

/**
 * The blocks a paste adds, as kind, frame and text.
 */
function added(input: Omit<ClipboardPasteInput, "at">) {
  return clipboardOperations({ ...input, at: { x: 0, y: 0 } }, place()).operations.flatMap(
    (operation) =>
      operation.action === "add"
        ? [[operation.block.kind, operation.block.parent ?? null, operation.block.text ?? ""]]
        : [],
  );
}

const FLOW = "flowchart LR\n  idea[Idea] --> plan[Plan]";

Deno.test("pasted diagram: plain Mermaid and a fence make a diagram, prose a note", () => {
  assertEquals(added({ text: FLOW }), [["mermaid", "f1", FLOW]]);
  assertEquals(added({ text: `\`\`\`mermaid\n${FLOW}\n\`\`\`\n` }), [["mermaid", "f1", FLOW]]);
  assertEquals(added({ text: "sequenceDiagram\r\n  A->>B: hi" }), [
    ["mermaid", "f1", "sequenceDiagram\n  A->>B: hi"],
  ]);
  // Prose, a lone keyword and a paragraph stay what they were.
  assertEquals(added({ text: "Timeline for the launch\nwe ship on Friday" })[0]?.[0], "note");
  assertEquals(added({ text: "flowchart LR" })[0]?.[0], "textBlock");
});

Deno.test("pasted diagram: as it is, as lines or from HTML is never a diagram", () => {
  assertEquals(added({ text: FLOW, asIs: true })[0]?.[0], "note");
  // Without the stickies plugin each line is a note in its slot, and none is a diagram.
  assertEquals(added({ text: FLOW, as: "lines" }).map((block) => block[0]), ["note", "note"]);
  assertEquals(added({ html: `<p>${FLOW}</p>` })[0]?.[0], "note");
});

Deno.test("pasted diagram: as diagram takes any text as the source, trimmed", () => {
  assertEquals(added({ text: "  just words \n", as: "diagram" }), [[
    "mermaid",
    "f1",
    "just words",
  ]]);
  assertEquals(added({ text: "   ", as: "diagram" }), []);
  // Away from the frame it lands on the board; a frame named wins.
  const far = clipboardOperations({ text: FLOW, at: { x: 5000, y: 0 } }, place());
  const [add] = far.operations;
  assertEquals(add?.action === "add" ? add.block.parent ?? null : "none", null);
  assertEquals(far.created, ["b1"]);
});

Deno.test("hostile: a source of 50,001 characters, a table or an html paste as a diagram is refused by name", () => {
  const head = "flowchart LR\n";
  const exact = head + "a".repeat(50_000 - head.length);
  assertEquals(added({ text: exact })[0]?.[0], "mermaid");
  assertEquals(added({ text: `${exact}x` })[0]?.[0], "note", "past the limit it is a note");
  const refusal = assertThrows(() => added({ text: `${exact}x`, as: "diagram" }), CommandError);
  assert(refusal.message.includes("50,000"), refusal.message);
  assertThrows(() => added({ table: [["a"]], as: "diagram" }), CommandError);
  assertThrows(() => added({ html: "<p>x</p>", as: "diagram" }), CommandError);
  assertThrows(() => added({ text: "a", url: "https://example.com", as: "diagram" }), CommandError);
});

Deno.test("hostile: prototype names, script-shaped text and a million blank lines", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(added({ text: `${word}\nmore` })[0]?.[0] === "mermaid", false, word);
  }
  // Script-shaped text stays text inside the source; the diagram interface draws it safely.
  const script = "flowchart LR\n  a[<script>alert(1)</script>] --> b";
  assertEquals(added({ text: script }), [["mermaid", "f1", script]]);
  assertEquals(added({ text: `${"\n".repeat(1_000_000)}${FLOW}` }), [["mermaid", "f1", FLOW]]);
});
