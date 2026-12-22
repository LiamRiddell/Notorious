/**
 * @module
 * The name of a diagram's type said from the plugin's catalog (#1838): one message for every id the
 * model reads from a source's first keyword, each reading as the model's English, and a source that
 * opens with no keyword this build knows reading as "Mermaid diagram", whatever it holds.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  MERMAID_STARTER,
  MERMAID_TYPE_IDS,
  mermaidType,
  mermaidTypeEnglish,
  UNKNOWN_DIAGRAM,
} from "@notorious/model/blocks";
import { DIAGRAMS_WORDS } from "../words.ts";
import { diagramTypeName } from "../src/diagramTypes.ts";
import { translate } from "../src/diagramsWords.ts";

Deno.test("diagram types: every id the model reads has a message that says the model's English", () => {
  for (const id of MERMAID_TYPE_IDS) {
    const key = `mermaid.type.${id}`;
    assert(key in DIAGRAMS_WORDS.english, `the catalog has ${key}`);
    assertEquals(Reflect.get(DIAGRAMS_WORDS.english, key), mermaidTypeEnglish(id), key);
  }
  assertEquals(DIAGRAMS_WORDS.english["mermaid.type.unknown"], UNKNOWN_DIAGRAM);
  const typeKeys = Object.keys(DIAGRAMS_WORDS.english).filter((key) =>
    key.startsWith("mermaid.type.") && key !== "mermaid.type.unknown"
  );
  assertEquals(typeKeys.length, MERMAID_TYPE_IDS.length, "no message for an id the model lacks");
});

Deno.test("diagram types: the name drawn is the catalog's, and the same as the model's English for a source", () => {
  assertEquals(diagramTypeName(MERMAID_STARTER), "Flowchart");
  assertEquals(diagramTypeName(MERMAID_STARTER), mermaidType(MERMAID_STARTER));
  assertEquals(diagramTypeName("sequenceDiagram\n  A->>B: hi"), "Sequence diagram");
  assertEquals(
    diagramTypeName("erDiagram\n  A ||--o{ B : has"),
    translate("mermaid.type.entityRelationship"),
  );
  assertEquals(diagramTypeName(""), "Mermaid diagram");
  assertEquals(diagramTypeName("not a diagram"), UNKNOWN_DIAGRAM);
});

Deno.test("diagram types: hostile sources read as a name, never throw and never read a message by a typed id", () => {
  for (const word of PROTOTYPE_WORDS) assertEquals(diagramTypeName(word), UNKNOWN_DIAGRAM, word);
  for (const edge of [...TEXT_EDGES, ...NUMERIC_EDGES.map(String)]) {
    assert(diagramTypeName(edge).length > 0, edge);
  }
  assertEquals(diagramTypeName("\n".repeat(1_000_000) + "flowchart"), UNKNOWN_DIAGRAM);
  // A keyword written to look like a message id is not one.
  assertEquals(diagramTypeName("mermaid.type.flowchart"), UNKNOWN_DIAGRAM);
  assertEquals(diagramTypeName("flowchart‮ LR").length > 0, true);
});
