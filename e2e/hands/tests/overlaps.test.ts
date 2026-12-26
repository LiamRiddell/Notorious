/**
 * What a scenario reads from the overlaps answer (#4187): the pairs, none on a tidy board, and a
 * failure for a refusal or an answer that is not one, which must never pass as a tidy board.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { ScenarioError } from "../../runner/gherkin.ts";
import { pairsOf } from "../overlaps.ts";

/**
 * An answer that was not refused, holding `structuredContent`.
 */
function answered(structuredContent: unknown) {
  return { refused: false, text: JSON.stringify({ structuredContent }) };
}

Deno.test("overlaps: the pairs are read as they were told", () => {
  assertEquals(pairsOf(answered({ pairs: [["one", "two"], ["two", "three"]] })), [
    ["one", "two"],
    ["two", "three"],
  ]);
});

Deno.test("overlaps: a board where nothing overlaps has no pairs", () => {
  assertEquals(pairsOf(answered({ pairs: [] })), []);
});

Deno.test("overlaps: a refusal and an unreadable answer fail, and never read as no pairs", () => {
  const wrong = [
    { refused: true, text: JSON.stringify({ structuredContent: { pairs: [] } }) },
    { refused: false, text: "" },
    { refused: false, text: "null" },
    { refused: false, text: "[]" },
    answered(undefined),
    answered({}),
    answered({ pairs: "none" }),
    answered({ pairs: [["one"]] }),
    answered({ pairs: [["one", "two", "three"]] }),
    answered({ pairs: [["one", 2]] }),
    answered({ pairs: [["one", "two"], null] }),
  ];
  for (const answer of wrong) {
    const error = assertThrows(() => pairsOf(answer), ScenarioError);
    assertEquals(error.problem, "scenario.step.failed", answer.text);
  }
});
