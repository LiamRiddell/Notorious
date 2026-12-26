/**
 * What `parseFeature` reads a feature file into, and what it refuses (#4159, ADR-0685): the
 * Background joined in, an Outline expanded, tags handed down, and never a line, a row or a
 * scenario that would be left out of the run, or one that checks nothing of its own.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { StepBlock } from "../claims.ts";
import { MAX_FEATURE_CHARS, parseFeature, type Scenario, ScenarioError } from "../gherkin.ts";

const FEATURE = `# A remark
Feature: A note is kept

  Background:
    Given Sam has a board "Plan"
    And Sam adds a sticky "Keep me"

  Rule: Workers may stop

    @window
    Scenario Outline: The note survives the <worker> stopping
      When the <worker> stops and starts again
      Then Sam sees a sticky "Keep me" on the board
      But the board has no sticky "Lost"

      @both-themes
      Examples:
        | worker       |
        | vault worker |
        | board worker |

  Scenario: A table and a doc string are handed to the step
    Given these stickies
      | text | color  |
      | A\\|B | yellow |
    When Sam writes
      """
      Two
        lines
      """
    Then Sam sees a sticky "Two" on the board
`;

/**
 * What the steps of `FEATURE` take under them; no other step takes anything.
 */
const TAKEN: ReadonlyMap<string, StepBlock> = new Map([
  ["these stickies", "table"],
  ["Sam writes", "quoted text"],
]);

/**
 * The scenarios of `text`, found at `path`.
 */
function read(text: string, path: string): Scenario[] {
  return parseFeature(text, path, (step) => TAKEN.get(step) ?? null);
}

/**
 * The problem `run` is refused with, or null when it is not refused as a scenario.
 */
function problemOf(run: () => unknown): string | null {
  try {
    run();
  } catch (error) {
    if (error instanceof ScenarioError) return error.problem;
    throw error;
  }
  return null;
}

Deno.test("gherkin: an Outline is one scenario per Examples row, with the Background first", () => {
  const scenarios = read(FEATURE, "e2e/scenarios/vault/kept.feature");
  assertEquals(scenarios.map((scenario) => scenario.name), [
    "The note survives the vault worker stopping",
    "The note survives the board worker stopping",
    "A table and a doc string are handed to the step",
  ]);
  const [vault, board] = scenarios;
  assert(vault !== undefined && board !== undefined);
  assertEquals(vault.feature, "A note is kept");
  assertEquals(vault.path, "e2e/scenarios/vault/kept.feature");
  assertEquals(vault.line, 19);
  assertEquals(board.line, 20);
  assertEquals(vault.steps.map((step) => [step.keyword, step.text, step.line]), [
    ["Given", 'Sam has a board "Plan"', 5],
    ["Given", 'Sam adds a sticky "Keep me"', 6],
    ["When", "the vault worker stops and starts again", 12],
    ["Then", 'Sam sees a sticky "Keep me" on the board', 13],
    ["Then", 'the board has no sticky "Lost"', 14],
  ]);
});

Deno.test("gherkin: tags come down from the Feature, the scenario and the Examples", () => {
  const tags = (text: string) => read(text, "kept.feature").map((each) => each.tags.join(" "));
  assertEquals(tags(FEATURE), ["@window @both-themes", "@window @both-themes", ""]);
  assertEquals(tags(FEATURE.replace("# A remark", "@window")), [
    "@window @window @both-themes",
    "@window @window @both-themes",
    "@window",
  ]);
});

Deno.test("gherkin: a data table and a doc string reach the step as written", () => {
  const steps = read(FEATURE, "kept.feature")[2]?.steps ?? [];
  assertEquals(steps[2]?.table, [["text", "color"], ["A|B", "yellow"]]);
  assertEquals(steps[3]?.quoted, "Two\n  lines");
  assertEquals(steps[0]?.table, undefined);
  assertEquals(steps[0]?.quoted, undefined);
});

Deno.test("gherkin: a scenario knows the Rule it stands under", () => {
  // Gherkin has no end for a Rule: every scenario after it is under it, however it is indented.
  const text = `Feature: F\n${GOOD}  Rule: R\n${GOOD}${GOOD}  Rule: Q\n${GOOD}`;
  assertEquals(read(text, "f.feature").map((each) => each.rule), [null, "R", "R", "Q"]);
});

Deno.test("gherkin: a path with backslashes is kept with forward slashes", () => {
  const [scenario] = read(FEATURE, "e2e\\scenarios\\vault\\kept.feature");
  assertEquals(scenario?.path, "e2e/scenarios/vault/kept.feature");
});

Deno.test("gherkin: a misspelled When is refused with the file and line, and so is an empty scenario", () => {
  const text = "Feature: F\n  Scenario: S\n    Whenn the agent adds a sticky\n";
  const error = assertThrows(() => read(text, "a/b.feature"), ScenarioError);
  assertEquals(error.problem, "scenario.invalid");
  assert(error.message.startsWith('a/b.feature:3 "Whenn the agent'), error.message);
  const empty = assertThrows(
    () => read("Feature: F\n  Scenario: S\n", "a/b.feature"),
    ScenarioError,
  );
  assert(empty.message.includes('a/b.feature:2 "Scenario: S" has no steps'), empty.message);
});

Deno.test("gherkin: a scenario with no When, or with several, is read as it was promised", () => {
  const texts = [
    "Feature: F\n  Scenario: S\n    Then a\n",
    "Feature: F\n  Scenario: S\n    Given a\n    Then b\n",
    "Feature: F\n  Scenario: S\n    When a\n    And b\n    Then c\n",
    "Feature: F\n  Scenario: S\n    When a\n    Then b\n    When c\n    Then d\n",
    "Feature: F\n  Background:\n    When a\n  Scenario: S\n    When b\n    Then c\n",
  ];
  const keywords = texts.map((text) =>
    read(text, "f.feature").map((each) => each.steps.map((step) => step.keyword).join(" "))
  );
  assertEquals(keywords, [
    ["Then"],
    ["Given Then"],
    ["When When Then"],
    ["When Then When Then"],
    ["When When Then"],
  ]);
});

Deno.test("gherkin: a scenario with no Then of its own is refused, whatever its Background checks", () => {
  const none = "Feature: F\n  Scenario: S\n    Given a\n    When b\n";
  const shared = "Feature: F\n  Background:\n    Then a\n  Scenario: S\n    When b\n";
  const ruled =
    "Feature: F\n  Rule: R\n    Background:\n      Then a\n    Scenario: S\n      When b\n";
  const outline = "Feature: F\n  Background:\n    Then a\n  Scenario Outline: S\n    When <b>\n" +
    "    Examples:\n      | b |\n      | c |\n";
  for (const text of [none, shared, ruled, outline]) {
    const error = assertThrows(() => read(text, "f.feature"), ScenarioError);
    assertEquals(error.problem, "scenario.invalid", text);
    assert(error.message.includes('"S" has no Then of its own'), error.message);
  }
});

Deno.test("gherkin: a step that starts with a star says nothing of what it is, and is refused", () => {
  const text = "Feature: F\n  Scenario: S\n    * a\n    When b\n";
  const error = assertThrows(() => read(text, "f.feature"), ScenarioError);
  assertEquals(error.problem, "scenario.invalid");
  assert(error.message.includes("f.feature:3"), error.message);
});

Deno.test("gherkin: text that is not a feature file is refused, with the parser's words as the cause", () => {
  const broken = [
    "Scenario: no feature above it\n  When a\n",
    "Feature: F\n  Scenario: S\n    When a\n      | a | b |\n      | c |\n",
    'Feature: F\n  Scenario: S\n    When a\n      """\n      never closed\n',
    "# language: no-such-language\nFeature: F\n",
    "\u0000\u202e\ufeff<script>alert(1)</script>",
  ];
  for (const text of broken) {
    const error = assertThrows(() => read(text, "f.feature"), ScenarioError);
    assertEquals(error.problem, "scenario.invalid", text);
    assert(error.cause instanceof Error, text);
  }
});

Deno.test("gherkin: a file with no scenario is refused, never read as nothing to run", () => {
  for (
    const text of ["", "   \n\n", "# only a comment\n", "Feature: F\n", "Feature: F\n  Rule: R\n"]
  ) {
    assertEquals(problemOf(() => read(text, "f.feature")), "scenario.invalid", text);
  }
});

Deno.test("gherkin: an Outline with no Examples rows makes no scenario, and is refused", () => {
  const text = "Feature: F\n  Scenario Outline: S\n    When <a>\n    Examples:\n      | a |\n";
  assertEquals(problemOf(() => read(text, "f.feature")), "scenario.invalid");
});

/**
 * A scenario with nothing wrong in it, so a file is never refused for having none.
 */
const GOOD = "  Scenario: Good\n    When a\n    Then b\n";

/**
 * Checks that `text` is refused as invalid, and says the line `lost`, by its number.
 */
function assertLost(text: string, lost: string): void {
  const line = text.split("\n").findIndex((each) => each.trim() === lost) + 1;
  assert(line > 0, `"${lost}" is not in the text`);
  const error = assertThrows(() => read(text, "f.feature"), ScenarioError, undefined, text);
  assertEquals(error.problem, "scenario.invalid");
  assert(error.message.startsWith(`f.feature:${line} "${lost}" would never run`), error.message);
}

Deno.test("gherkin: a misspelled first Scenario is refused, whatever good one follows", () => {
  const steps = "    Given a\n    When b\n    Then never\n";
  for (
    const header of [
      "Scenaro: Lost",
      "scenario: Lost",
      "Scenario : Lost",
      "Scenario Lost",
      "Scenario\uff1a Lost",
      "Scenario Outlin: Lost",
      "Exampel: Lost",
      "- Scenario: Lost",
      "Backgroud:",
      "Background",
      "Rul: Lost",
    ]
  ) {
    assertLost(`Feature: F\n\n  ${header}\n${steps}\n${GOOD}`, header);
    assertLost(`Feature: F\n  Why it is here.\n\n  ${header}\n${steps}\n${GOOD}`, header);
  }
  // Misspelled and without its colon, the header reads as prose; the steps under it do not.
  assertLost(`Feature: F\n  Scenaro Lost\n${steps}${GOOD}`, "Given a");
  assertLost(`Feature: F\r\n  Scenaro: Lost\r\n    Then a\r\n${GOOD}`, "Scenaro: Lost");
});

Deno.test("gherkin: a misspelled first step is refused, wherever it stands", () => {
  const lost = "Givn the moon is made of cheese";
  assertLost(`Feature: F\n  Scenario: S\n    ${lost}\n    When a\n    Then b\n${GOOD}`, lost);
  assertLost(`Feature: F\n  Background:\n    ${lost}\n    Given a\n${GOOD}`, lost);
  assertLost(`Feature: F\n  Rule: R\n    ${lost}\n${GOOD}`, lost);
  assertLost(`Feature: F\n  Rule: R\n    Background:\n      ${lost}\n${GOOD}`, lost);
  assertLost(
    `Feature: F\n${GOOD}  Scenario Outline: S\n    When <a>\n    Then b\n    Examples:\n` +
      `      ${lost}\n      | a |\n      | c |\n`,
    lost,
  );
});

Deno.test("gherkin: a long lost line is not said back whole", () => {
  const text = `Feature: F\n  Scenario: S\n    ${"x".repeat(500_000)}\n    Then a\n`;
  const error = assertThrows(() => read(text, "f.feature"), ScenarioError);
  assert(error.message.length < 300, String(error.message.length));
});

Deno.test("gherkin: a Feature's own description is prose, and remarks are left alone", () => {
  const text =
    "Feature: F\n  A person writes on a sticky, and sees what an agent adds: one note.\n" +
    "  Scenarist words, rules of thumb and the givens are prose. See https://example.com\n" +
    `  # Scenaro: a remark\n${GOOD}  # Givn a remark\n`;
  assertEquals(read(text, "f.feature").map((each) => each.name), ["Good"]);
});

Deno.test("gherkin: an Outline with nothing to run is refused beside a good scenario", () => {
  const outline = "  Scenario Outline: Gone\n    When <a>\n    Then b\n";
  const rows = "    Examples:\n      | a |\n      | c |\n";
  for (
    const [empty, line] of [
      ["", 5],
      ["    Examples:\n", 5],
      ["    Examples:\n      | a |\n", 5],
      [`${rows}    Examples:\n      | a |\n`, 11],
    ] as const
  ) {
    const error = assertThrows(
      () => read(`Feature: F\n${GOOD}${outline}${empty}`, "f.feature"),
      ScenarioError,
    );
    assertEquals(error.problem, "scenario.invalid");
    const words = line === 5 ? "Scenario Outline: Gone" : "Examples:";
    const said = `f.feature:${line} "${words}" has no Examples row to run.`;
    assert(error.message.startsWith(said), error.message);
  }
  assertEquals(read(`Feature: F\n${GOOD}${outline}${rows}`, "f.feature").length, 2);
});

Deno.test("gherkin: a name in an Outline that a set of Examples has no column for is refused", () => {
  const outline = "  Scenario Outline: Tea\n    When <way>\n    Then no <wya>\n";
  const way = "    Examples:\n      | way |\n      | a |\n";
  const both = "    Examples:\n      | way | wya |\n      | a | b |\n";
  for (const [examples, line] of [[way, 5], [both + way, 8]] as const) {
    const error = assertThrows(
      () => read(`Feature: F\n${outline}${examples}`, "f.feature"),
      ScenarioError,
    );
    assertEquals(error.problem, "scenario.invalid");
    assert(
      error.message.startsWith(
        `f.feature:4 "Then no <wya>" says <wya>, and the Examples at line ${line} have no such`,
      ),
      error.message,
    );
  }
  assertEquals(read(`Feature: F\n${outline}${both}`, "f.feature").length, 1);
  // With no Examples there is nothing to fill in: the brackets are the text the step is about.
  const plain = '  Scenario: S\n    Given a shape labeled "<script>"\n    Then b\n';
  const [scenario] = read(`Feature: F\n${plain}`, "f.feature");
  assertEquals(scenario?.steps[0]?.text, 'a shape labeled "<script>"');
});

Deno.test("gherkin: a file over the limit is refused before it is read", () => {
  const text = "Feature: F\n  Scenario: S\n    When a\n" + "#".repeat(MAX_FEATURE_CHARS);
  const error = assertThrows(() => read(text, "big.feature"), ScenarioError);
  assert(error.message.includes("big.feature is longer"), error.message);
});

Deno.test("gherkin: prototype words are names and step text like any other", () => {
  for (const word of PROTOTYPE_WORDS) {
    const text = `Feature: ${word}\n  Scenario: ${word}\n    When ${word}\n    Then ${word}\n`;
    const [scenario] = read(text, "f.feature");
    assertEquals(scenario?.name, word);
    assertEquals(scenario?.feature, word);
    assertEquals(
      problemOf(() => read(`@${word}\n${text}`, "f.feature")),
      "scenario.tag.unsupported",
    );
    assertEquals(scenario?.steps[0]?.text, word);
  }
  assertEquals(Object.keys(Object.prototype), []);
});

Deno.test("gherkin: a thousand scenarios are read well inside a second", () => {
  const body = Array.from(
    { length: 1000 },
    (_, index) => `  Scenario: S${index}\n    Given a\n    When b ${index}\n    Then c\n`,
  ).join("");
  const start = performance.now();
  assertEquals(read(`Feature: F\n${body}`, "f.feature").length, 1000);
  assert(performance.now() - start < 1000);
});

Deno.test("gherkin: only the parser's own module names the Gherkin library", async () => {
  const e2e = new URL("../../", import.meta.url);
  const naming: string[] = [];
  const walk = async (folder: URL): Promise<void> => {
    for await (const entry of Deno.readDir(folder)) {
      const at = new URL(entry.isDirectory ? `${entry.name}/` : entry.name, folder);
      if (entry.isDirectory) await walk(at);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
        const text = await Deno.readTextFile(at);
        if (text.includes("@cucumber/")) naming.push(at.href.slice(e2e.href.length));
      }
    }
  };
  await walk(e2e);
  assertEquals(naming, ["runner/gherkin.ts"]);
});

Deno.test("gherkin: a held tag is read when its feature is held back, and refused with its line when not", () => {
  const tagged = (tag: string) => `Feature: F\n\n  ${tag}\n  Scenario: S\n    When a\n    Then b\n`;
  const [scenario] = read(tagged("@held:arranging.separate"), "f.feature");
  assertEquals(scenario?.tags, ["@held:arranging.separate"]);
  const error = assertThrows(
    () => read(tagged("@held:nobody.knows"), "f.feature"),
    ScenarioError,
    "@held:nobody.knows, and no feature held back",
  );
  assertEquals(error.problem, "scenario.tag.unsupported");
  assert(error.message.includes("f.feature:3"), error.message);
});
