/**
 * Which scenarios the words after `deno task scenarios` keep (#4159), and that words that keep
 * none are refused instead of running nothing.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS } from "#test-kit";
import { type Scenario, ScenarioError } from "../gherkin.ts";
import { kindOf, runsOf, selectScenarios } from "../select.ts";

/**
 * A scenario named `name` in the file `path` with `tags`.
 */
function scenario(name: string, path: string, tags: string[]): Scenario {
  return { feature: "F", rule: null, name, path, line: 1, tags, steps: [] };
}

const ALL: readonly Scenario[] = [
  scenario("a", "e2e/scenarios/vault/kept.feature", ["@window"]),
  scenario("b", "e2e/scenarios/vault/kept.feature", ["@window", "@both-themes"]),
  scenario("c", "e2e/scenarios/collaboration/share.feature", []),
  scenario("d", "e2e/scenarios/vaults/other.feature", ["@both-themes"]),
];

/**
 * The names of the scenarios `words` keep.
 */
function kept(...words: string[]): string {
  return selectScenarios(ALL, words).map((each) => each.name).join("");
}

Deno.test("select: no words, and a lone --, keep every scenario", () => {
  assertEquals(kept(), "abcd");
  assertEquals(kept("--"), "abcd");
  assertEquals(kept("", "  "), "abcd");
});

Deno.test("select: a scenario must carry every tag given", () => {
  assertEquals(kept("@window"), "ab");
  assertEquals(kept("@both-themes"), "bd");
  assertEquals(kept("@window", "@both-themes"), "b");
  assertEquals(kept("--", "@window"), "ab");
});

Deno.test("select: a path keeps the file, or the files under the folder, and no neighbor", () => {
  assertEquals(kept("e2e/scenarios/vault/kept.feature"), "ab");
  assertEquals(kept("e2e/scenarios/vault"), "ab");
  assertEquals(kept("e2e/scenarios/vault/"), "ab");
  assertEquals(kept("./e2e/scenarios/vault"), "ab");
  assertEquals(kept("e2e\\scenarios\\vault"), "ab");
  assertEquals(kept("e2e/scenarios"), "abcd");
  assertEquals(kept("e2e/scenarios/vault", "e2e/scenarios/collaboration"), "abc");
  assertEquals(kept("e2e/scenarios/vault", "@both-themes"), "b");
});

Deno.test("select: words that keep nothing are refused, saying what was asked", () => {
  for (const words of [["@typo"], ["@window", "@nothing"], ["e2e/scenarios/vaul"], ["crash"]]) {
    const error = assertThrows(() => selectScenarios(ALL, words), ScenarioError);
    assertEquals(error.problem, "scenario.selection.empty");
    assert(error.message.includes(words.join(" ")), error.message);
  }
  const none = assertThrows(() => selectScenarios([], []), ScenarioError);
  assert(none.message.includes("There are no scenarios"), none.message);
});

Deno.test("select: hostile words keep nothing and are refused", () => {
  for (const word of [...PROTOTYPE_WORDS, ...PATH_ESCAPES, "@", "@@window", ".*", "\u0000"]) {
    assertThrows(() => selectScenarios(ALL, [word]), ScenarioError);
  }
});

Deno.test("select: only the exact tag makes a scenario the window's kind", () => {
  assertEquals(kindOf(scenario("s", "p.feature", ["@both-themes", "@window"])), "window");
  for (
    const tags of [[], ["@windows"], ["@Window"], ["window"], ["@window "], [...PROTOTYPE_WORDS]]
  ) {
    assertEquals(kindOf(scenario("s", "p.feature", tags)), "core");
  }
});

Deno.test("select: a scenario is one run, or one per theme, and a theme needs a window", () => {
  const named = (...tags: string[]) =>
    runsOf(scenario("s", "p.feature", tags)).map((run) => `${run.name}|${run.kind}|${run.theme}`);
  assertEquals(named(), ["F: s|core|light"]);
  assertEquals(named("@window"), ["F: s|window|light"]);
  assertEquals(named("@both-themes", "@window"), [
    "F: s (light)|window|light",
    "F: s (dark)|window|dark",
  ]);
  const refused = assertThrows(() => named("@both-themes"), ScenarioError);
  assertEquals(refused.problem, "scenario.invalid");
  assert(refused.message.includes("p.feature:1"), refused.message);
});

Deno.test("select: a run opens the held features only when a tag names one", () => {
  const opened = (...tags: string[]) =>
    runsOf(scenario("s", "p.feature", tags)).map((run) => run.opensHeld);
  assertEquals(opened(), [false]);
  assertEquals(opened("@window"), [false]);
  assertEquals(opened("@window", "@both-themes"), [false, false]);
  assertEquals(opened("@held:arranging.separate"), [true]);
  assertEquals(opened("@window", "@held:arranging.separate"), [true]);
  assertEquals(opened("@held:arranging.separate", "@both-themes", "@window"), [true, true]);
  assertEquals(opened("held:arranging.separate", "@upheld:x", ...PROTOTYPE_WORDS), [false]);
});
