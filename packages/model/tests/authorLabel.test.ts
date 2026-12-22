/**
 * @module
 * The words a sticky prints for its author (#206, ADR-0185): a person's name, `Agent: <name>` for
 * an agent and `Unknown` for none; names cleaned of hidden characters and direction overrides,
 * cut at 60 units with an ellipsis, and read as text whatever they look like. Exports write the
 * whole cleaned name and leave the cell empty for none.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  AGENT_AUTHOR_PREFIX,
  authorExportName,
  authorLabel,
  ENGLISH_AUTHOR_WORDS,
  MAX_AUTHOR_LABEL,
  UNKNOWN_AUTHOR,
} from "../blocks.ts";

Deno.test("author label: a person by name, an agent as Agent: name, none as Unknown", () => {
  assertEquals(authorLabel({ kind: "person", name: "Ana" }), "Ana");
  assertEquals(authorLabel({ kind: "agent", name: "Scout" }), "Agent: Scout");
  assertEquals(AGENT_AUTHOR_PREFIX, "Agent: ");
  assertEquals(authorLabel(undefined), UNKNOWN_AUTHOR);
  assertEquals(authorLabel(null), "Unknown");
  assertEquals(authorLabel({ kind: "person", name: "  Ana  " }), "Ana", "trimmed");
});

Deno.test("author label: a name of 100 characters ends in an ellipsis at 60 units", () => {
  const long = "A".repeat(100);
  const label = authorLabel({ kind: "person", name: long });
  assertEquals(label.length, MAX_AUTHOR_LABEL);
  assert(label.endsWith("…"));
  assertEquals(label, `${"A".repeat(MAX_AUTHOR_LABEL - 1)}…`);
  // Exactly at the limit is kept whole; one more is cut.
  assertEquals(authorLabel({ kind: "person", name: "B".repeat(60) }), "B".repeat(60));
  assertEquals(authorLabel({ kind: "person", name: "B".repeat(61) }).length, 60);
  // The agent prefix is not counted in the name's room.
  assertEquals(authorLabel({ kind: "agent", name: "C".repeat(100) }).length, 7 + 60);
});

Deno.test("author label: a cut never splits a character beyond the first plane", () => {
  const emoji = "\u{1F600}".repeat(50);
  const label = authorLabel({ kind: "person", name: emoji });
  assert(label.endsWith("…"));
  const body = label.slice(0, -1);
  assertEquals(Array.from(body).every((character) => character === "\u{1F600}"), true);
  assert(body.length <= MAX_AUTHOR_LABEL - 1);
});

Deno.test("author label: direction overrides and zero-width characters are dropped", () => {
  assertEquals(authorLabel({ kind: "person", name: "‮evil‬ Eve" }), "evil Eve");
  assertEquals(authorLabel({ kind: "person", name: "A​n‍a" }), "Ana");
  assertEquals(authorLabel({ kind: "person", name: "⁦Ana⁩" }), "Ana");
  assertEquals(authorLabel({ kind: "person", name: "﻿Ana" }), "Ana");
  // Nothing but hidden characters is no name.
  assertEquals(authorLabel({ kind: "person", name: "‮​" }), UNKNOWN_AUTHOR);
  assertEquals(authorLabel({ kind: "agent", name: "   " }), UNKNOWN_AUTHOR);
  assertEquals(authorLabel({ kind: "person", name: "" }), UNKNOWN_AUTHOR);
});

Deno.test("author label: markup-shaped and look-alike names are returned as the text they are", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(authorLabel({ kind: "person", name: "<b>Ana</b>" }), "<b>Ana</b>");
    assertEquals(
      authorLabel({ kind: "person", name: "<script>alert(1)</script>" }),
      "<script>alert(1)</script>",
    );
    // A Cyrillic a is kept as the letter it is, not folded into a Latin one.
    assertEquals(authorLabel({ kind: "person", name: "аdmin" }), "аdmin");
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(authorLabel({ kind: "person", name: word }), word);
      assertEquals(authorLabel({ kind: "agent", name: word }), `Agent: ${word}`);
    }
    for (const edge of TEXT_EDGES) {
      const label = authorLabel({ kind: "person", name: edge });
      assert(label.length <= MAX_AUTHOR_LABEL, edge.slice(0, 20));
      assert(!label.includes("‮"));
    }
  });
});

Deno.test("author label: a kind that is neither a person nor an agent is read as a person's", () => {
  // The protocol refuses such a kind; a caller handing one over still gets a plain name.
  const odd = Reflect.apply(authorLabel, undefined, [{ kind: "robot", name: "Ana" }]);
  assertEquals(odd, "Ana");
});

Deno.test("author export name: the whole cleaned name, Agent: for an agent, empty for none", () => {
  assertEquals(authorExportName({ kind: "person", name: "Ana" }), "Ana");
  assertEquals(authorExportName({ kind: "agent", name: "Scout" }), "Agent: Scout");
  assertEquals(authorExportName(undefined), "");
  assertEquals(authorExportName(null), "");
  assertEquals(authorExportName({ kind: "person", name: "‮" }), "");
  const long = "N".repeat(80);
  assertEquals(authorExportName({ kind: "person", name: long }), long, "never cut");
  assertEquals(authorExportName({ kind: "person", name: "A​na" }), "Ana");
});

Deno.test("author label: the words round a name come from the language shown (#1891)", () => {
  const words = { unknown: "Inconnu", agent: (name: string) => `Agent : ${name}` };
  assertEquals(authorLabel(null, words), "Inconnu");
  assertEquals(authorLabel({ kind: "person", name: "\u200b" }, words), "Inconnu");
  assertEquals(authorLabel({ kind: "agent", name: "Scout" }, words), "Agent : Scout");
  assertEquals(authorLabel({ kind: "person", name: "Ana" }, words), "Ana");
  // English stands in where no words are given.
  assertEquals(authorLabel(null), ENGLISH_AUTHOR_WORDS.unknown);
  assertEquals(authorLabel({ kind: "agent", name: "Scout" }), "Agent: Scout");
});
