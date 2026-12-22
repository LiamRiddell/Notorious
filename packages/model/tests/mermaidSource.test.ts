/**
 * @module
 * What a Mermaid source is (#1263, ADR-0334, ADR-0391), the model's whatever the diagrams plugin's
 * switch: the keyword a source opens with and the words for its type, and the fence it is written
 * between and read back from. Hostile: prototype words and look-alike keywords, front matter that
 * never closes, a million blank lines and a source that would close its fence early. The diagram's
 * definition and its exports are the plugin's, tested with the app's composition
 * (`apps/desktop/plugins/tests/diagramModel.test.ts`).
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  fencedMermaid,
  MAX_MERMAID_PASTE,
  MERMAID_FILE_EXTENSION,
  MERMAID_STARTER,
  MERMAID_TYPE_IDS,
  mermaidFence,
  mermaidKeyword,
  mermaidMarkdown,
  mermaidType,
  mermaidTypeEnglish,
  mermaidTypeId,
  pastedMermaid,
  UNKNOWN_DIAGRAM,
} from "../blocks.ts";

/**
 * A sequence diagram's source.
 */
const SEQUENCE = "sequenceDiagram\n  Ana->>Scout: Plan the launch\n  Scout-->>Ana: Done";

Deno.test("mermaid: the keyword and the type of a source, past comments and front matter", () => {
  assertEquals(mermaidKeyword("flowchart TD\n  a --> b"), "flowchart");
  assertEquals(
    mermaidKeyword("\n\n  %% a comment\n%%{init: {}}%%\nsequenceDiagram"),
    "sequenceDiagram",
  );
  assertEquals(mermaidKeyword("---\ntitle: Launch\n---\ngantt\n  title Plan"), "gantt");
  assertEquals(mermaidKeyword("stateDiagram-v2\n  [*] --> Still"), "stateDiagram-v2");
  assertEquals(mermaidType("erDiagram\n  A ||--o{ B : has"), "Entity relationship diagram");
  assertEquals(mermaidType("mindmap\n  root"), "Mind map");
  assertEquals(mermaidType("graph LR\n  a --> b"), "Flowchart");
  assertEquals(mermaidType(SEQUENCE), "Sequence diagram");
  assertEquals(mermaidType(""), UNKNOWN_DIAGRAM);
  assertEquals(mermaidType("   \n%% only a comment"), UNKNOWN_DIAGRAM);
  // The starter a new diagram takes is a flowchart, and its file is Mermaid's own `.mmd`.
  assertEquals(mermaidType(MERMAID_STARTER), "Flowchart");
  assertEquals(MERMAID_FILE_EXTENSION, ".mmd");
});

Deno.test("hostile: a keyword is read by its exact spelling, never a prototype word or a look-alike", () => {
  for (const word of PROTOTYPE_WORDS) assertEquals(mermaidType(word), UNKNOWN_DIAGRAM, word);
  // A Cyrillic a in gantt, a keyword in capitals, a keyword behind an invisible character.
  for (const source of [`g${String.fromCodePoint(0x430)}ntt`, "GANTT", "​gantt"]) {
    assertEquals(mermaidType(source), UNKNOWN_DIAGRAM, source);
  }
  // Front matter that never closes holds no keyword, and a million blank lines cost little.
  assertEquals(mermaidKeyword("---\ntitle: x\nflowchart LR"), undefined);
  assertEquals(mermaidKeyword(`${"\n".repeat(1_000_000)}flowchart`), undefined);
  for (const edge of TEXT_EDGES) assertEquals(typeof mermaidType(edge), "string");
});

Deno.test("mermaid: a source is written as one fence and read back from exactly one", () => {
  assertEquals(fencedMermaid(mermaidMarkdown(SEQUENCE)), SEQUENCE);
  assertEquals(fencedMermaid("~~~mermaid\nflowchart LR\n~~~"), "flowchart LR");
  // A fence of another language, text around the fence, or two fences are not one diagram.
  assertEquals(fencedMermaid("```js\nflowchart LR\n```"), undefined);
  assertEquals(fencedMermaid("Look:\n```mermaid\nflowchart LR\n```"), undefined);
  assertEquals(fencedMermaid("```mermaid\na\n```\n```mermaid\nb\n```"), undefined);
  assertEquals(fencedMermaid("```mermaid\nflowchart LR\n~~~"), undefined);
});

Deno.test("hostile: a source holding a fence of its own gets a longer fence, so it stays whole", () => {
  const source = "flowchart LR\n```\n  a --> b\n````";
  assertEquals(mermaidFence(source), "`````");
  const written = mermaidMarkdown(source);
  assert(written.startsWith("`````mermaid\n") && written.endsWith("\n`````"), written);
  assertEquals(fencedMermaid(written), source);
  assertEquals(mermaidFence("a ``` inside a line"), "```");
  // Windows line ends are written as the file's own, and trailing blank lines are dropped.
  assertEquals(
    mermaidMarkdown("flowchart LR\r\n  a --> b\r\n\r\n"),
    "```mermaid\nflowchart LR\n  a --> b\n```",
  );
});

Deno.test("pasted mermaid: a fence, or a first line that opens a diagram, is its source (#1905)", () => {
  assertEquals(pastedMermaid(SEQUENCE), SEQUENCE);
  assertEquals(pastedMermaid("flowchart LR\r\n  a --> b\r\n"), "flowchart LR\n  a --> b");
  assertEquals(pastedMermaid("graph TD;\n  a --> b"), "graph TD;\n  a --> b");
  const withComment = "%% note\nerDiagram\n  A ||--o{ B : has";
  assertEquals(pastedMermaid(withComment), withComment);
  const withFrontMatter = "---\ntitle: Plan\n---\ngantt\n  title Plan";
  assertEquals(pastedMermaid(withFrontMatter), withFrontMatter);
  assertEquals(pastedMermaid('pie title Pets\n  "Dogs" : 3'), 'pie title Pets\n  "Dogs" : 3');
  assertEquals(pastedMermaid(mermaidMarkdown(SEQUENCE)), SEQUENCE);
  assertEquals(
    pastedMermaid("  ~~~mermaid\nflowchart LR\n  a --> b\n~~~  "),
    "flowchart LR\n  a --> b",
  );
});

Deno.test("pasted mermaid: prose that starts with a keyword, a bare keyword and an empty fence are no diagram (#1905)", () => {
  for (
    const text of [
      "",
      "   \n  ",
      "Timeline for the launch\nwe ship on Friday",
      "graph of the results\nlooks fine",
      "flowchart LR is nice\nand more",
      "flowchart LR",
      "sequenceDiagram",
      "pie of the day\nwas good",
      "```mermaid\n```",
      "```mermaid\n   \n```",
      "```js\nflowchart LR\n  a --> b\n```",
      "Look at this:\n```mermaid\nflowchart LR\n  a --> b\n```",
      "https://example.com/flowchart",
    ]
  ) assertEquals(pastedMermaid(text), undefined, text);
});

Deno.test("hostile: prototype words, look-alike keywords and oversized text are no diagram (#1905)", () => {
  for (const word of PROTOTYPE_WORDS) assertEquals(pastedMermaid(`${word}\nmore`), undefined, word);
  const lookAlikes = [
    `g${String.fromCodePoint(0x430)}ntt\n  title x`,
    "GANTT\n  title x",
    `${String.fromCodePoint(0x200b)}gantt\n  title x`,
  ];
  for (const source of lookAlikes) assertEquals(pastedMermaid(source), undefined, source);
  for (const edge of TEXT_EDGES) assertEquals(pastedMermaid(edge), undefined, edge);
  const head = "flowchart LR\n";
  const most = MAX_MERMAID_PASTE - head.length;
  assertEquals(pastedMermaid(head + "a".repeat(most))?.length, MAX_MERMAID_PASTE);
  assertEquals(pastedMermaid(head + "a".repeat(most + 1)), undefined);
  assertEquals(
    pastedMermaid("```mermaid\n" + head + "a".repeat(MAX_MERMAID_PASTE) + "\n```"),
    undefined,
  );
  // A million blank lines around a diagram cost little: they are trimmed. A million comment lines
  // before the keyword hide it past the 200 lines looked at, so the text is no diagram.
  const blanks = `${"\n".repeat(1_000_000)}flowchart LR\n a --> b`;
  assertEquals(pastedMermaid(blanks), "flowchart LR\n a --> b");
  assertEquals(pastedMermaid(`${"%%\n".repeat(300)}flowchart LR\n a --> b`), undefined);
  // Script-shaped text is only text here; the diagram interface draws it safely.
  assertEquals(
    pastedMermaid("flowchart LR\n  a[<script>alert(1)</script>] --> b")?.includes("<script>"),
    true,
  );
});

Deno.test("mermaid type id: each keyword names one stable id, the English follows from it and a stranger is null (#1838)", () => {
  assertEquals(mermaidTypeId("flowchart LR\n  a --> b"), "flowchart");
  assertEquals(mermaidTypeId("graph TD\n  a --> b"), "flowchart");
  assertEquals(mermaidTypeId("sequenceDiagram\n  A->>B: hi"), "sequence");
  assertEquals(mermaidTypeId("erDiagram\n  A ||--o{ B : has"), "entityRelationship");
  assertEquals(mermaidTypeId("mindmap\n  root"), "mindMap");
  assertEquals(mermaidTypeId("C4Dynamic\n  title x"), "c4");
  assertEquals(mermaidTypeId(""), null);
  assertEquals(mermaidTypeId("   \n%% only a comment"), null);
  assertEquals(mermaidTypeId("not a diagram"), null);
  // The English the model keeps for files and agents is the id's words, and every id has some.
  for (const id of MERMAID_TYPE_IDS) assert(mermaidTypeEnglish(id).length > 0, id);
  assertEquals(new Set(MERMAID_TYPE_IDS).size, MERMAID_TYPE_IDS.length, "ids are unique");
  assertEquals(mermaidType("sequenceDiagram\n  A->>B: hi"), mermaidTypeEnglish("sequence"));
});

Deno.test("mermaid type id: hostile sources read as no type, never throw (#1838)", () => {
  for (const word of PROTOTYPE_WORDS) assertEquals(mermaidTypeId(word), null, word);
  for (const edge of TEXT_EDGES) {
    const id = mermaidTypeId(edge);
    assert(id === null || MERMAID_TYPE_IDS.includes(id), edge);
  }
  assertEquals(mermaidTypeId("\n".repeat(1_000_000) + "flowchart"), null, "a million blank lines");
  assertEquals(mermaidTypeId("flowchart".repeat(100_000)), null, "a keyword run on");
});
