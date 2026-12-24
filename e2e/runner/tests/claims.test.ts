/**
 * Every line of a feature file is accounted for (#4159, ADR-0685): what nobody claims fails the
 * file, with the line's number and its words.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import type { StepBlock } from "../claims.ts";
import { parseFeature, type Scenario, ScenarioError } from "../gherkin.ts";

/**
 * What the steps of these files take under them.
 */
const TAKEN: ReadonlyMap<string, StepBlock> = new Map([
  ["these cups", "table"],
  ["the label says", "quoted text"],
]);

function read(text: string): Scenario[] {
  return parseFeature(text, "f.feature", (step) => TAKEN.get(step) ?? null);
}

/**
 * Checks that the file of `lines` is refused at `line`, saying that line's words and `why`.
 */
function assertRefused(lines: readonly string[], line: number, why: string): void {
  const text = lines.join("\n");
  const error = assertThrows(() => read(text), ScenarioError, undefined, text);
  // An error says a line break inside its words as a space.
  const words = lines[line - 1]?.trim().replace(/[\r\u2028]/g, " ");
  const start = `f.feature:${line} "${words}" `;
  assert(error.message.startsWith(start) && error.message.includes(why), error.message);
}

const HEAD = ["Feature: F", "  Scenario: S", "    When a"];
const NEXT = ["  Scenario: Next", "    When c", "    Then d"];
const OUTLINE = ["Feature: F", "  Scenario Outline: S", "    When <a>", "    Then b"];

Deno.test("claims: a table under a step that takes none is refused, not left unread", () => {
  assertRefused(
    [...HEAD, "    Then b", "      | Never written |", ...NEXT],
    5,
    "is in a table, and the step above takes none",
  );
});

Deno.test("claims: a scenario between two stray quotes is refused, not turned into text", () => {
  const lines = [...HEAD, "    Then b", '      """', ...NEXT, '      """'];
  assertRefused(lines, 5, "starts a quoted text, and the step above takes none");
  assertRefused(lines.map((each) => each.replace('"""', "```")), 5, "starts a quoted text");
  assertRefused([...HEAD, "    Then b", '      """', '      """'], 5, "starts a quoted text");
});

Deno.test("claims: a step that takes a table or a quoted text is refused without it", () => {
  assertRefused([...HEAD, "    Then these cups"], 4, "takes a table under it, and has none");
  assertRefused([...HEAD, "    Then the label says"], 4, "takes a quoted text");
  assertRefused(
    [...HEAD, "    Then these cups", '      """', "      red", '      """'],
    4,
    "takes a table under it, and has none",
  );
  assertRefused(
    [...HEAD, "    Then the label says", "      | red |"],
    4,
    "takes a quoted text",
  );
});

Deno.test("claims: an Outline whose step takes a table for one row only is refused", () => {
  const rows = ["    Examples:", "      | a |", "      | these cups |", "      | tea |"];
  assertRefused(
    [...OUTLINE.slice(0, 3), "      | red |", "    Then b", ...rows],
    4,
    "is in a table",
  );
});

Deno.test("claims: words Gherkin drops from a line it reads are refused", () => {
  assertRefused([...HEAD, "    Then these cups", "      | red | blue"], 5, "after its last |");
  assertRefused([...HEAD, "    Then these cups", "      | red | blue \\|"], 5, "after its last |");
  const label = [...HEAD, "    Then the label says"];
  assertRefused([...label, '      """ hot', "      tea", '      """'], 5, "beside the quotes");
  assertRefused([...label, '      """', "      tea", '      """ hot'], 7, "beside the quotes");
  assertRefused(["Feature: F", "  Background: Tea", "    Given a", ...NEXT], 2, "after its colon");
  assertRefused([...OUTLINE, "    Examples: Teas", "      | a |", "      | b |"], 5, "its colon");
  assertRefused(["Feature: F\u2028  Scenario: Lost", ...NEXT], 1, "a line break that Gherkin");
  assertRefused([...HEAD, "    Then b\r    And never"], 4, "a line break that Gherkin");
});

Deno.test("claims: an Examples column nobody uses, or that is there twice, is refused", () => {
  assertRefused(
    [...OUTLINE, "    Examples:", "      | a | b |", "      | x | y |"],
    6,
    'has a column "b" that its Outline never uses',
  );
  assertRefused(
    [...OUTLINE, "    Examples:", "      | a | a |", "      | x | y |"],
    6,
    'has two columns named "a"',
  );
});

Deno.test("claims: a column a Background names is refused, for Gherkin never fills it in", () => {
  assertRefused(
    ["Feature: F", "  Background:", "    Given <a>", ...OUTLINE.slice(1), "    Examples:"]
      .concat("      | a |", "      | x |"),
    3,
    "a Background is never filled in",
  );
});

Deno.test("claims: a Background or a Rule with nothing to run under it is refused", () => {
  assertRefused(["Feature: F", "  Background:", ...NEXT], 2, "has no steps");
  assertRefused(["Feature: F", ...NEXT, "  Rule: R"], 5, "has no scenario to run under it");
  assertRefused(
    ["Feature: F", ...NEXT, "  Rule: R", "    Background:", "      Given a"],
    5,
    "has no scenario to run under it",
  );
});

Deno.test("claims: a tag the runner does not honor is refused wherever it stands", () => {
  const examples = ["    Examples:", "      | a |", "      | x |"];
  for (
    const [lines, line] of [
      [["@skip", ...HEAD, "    Then b"], 1],
      [["Feature: F", "  @skip", ...NEXT], 2],
      [["Feature: F", "  @window @skip", ...NEXT], 2],
      [["Feature: F", "  @skip", "  Rule: R", ...NEXT], 2],
      [[...OUTLINE, "    @skip", ...examples], 5],
    ] as const
  ) {
    assertRefused(lines, line, "is tagged @skip, and the only tags are");
    assertThrows(() => read(lines.join("\n")), ScenarioError);
  }
  assertRefused(["Feature: F", "  @window @", ...NEXT], 2, "has an @ that names no tag");
});

Deno.test("claims: what is refused is the first line lost, in a file of any line ending", () => {
  const lines = [...HEAD, "    Then b", "      | one |", ...NEXT, "      | two |"];
  const error = assertThrows(() => read(lines.join("\r\n")), ScenarioError);
  assert(error.message.startsWith('f.feature:5 "| one |"'), error.message);
});

Deno.test("claims: remarks, empty lines and prose under the Feature are nobody's to claim", () => {
  const lines = ["# A remark", "Feature: F", "  Why it is here.", "", "  # A remark"]
    .concat("  @window # A remark", NEXT[0] ?? "", "    # A remark", ...NEXT.slice(1), "", "# End");
  assertEquals(read(lines.join("\n")).map((each) => each.tags), [["@window"]]);
});
