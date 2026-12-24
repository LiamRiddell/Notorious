import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { allSteps } from "../../steps/all.ts";
import { parseFeature, ScenarioError } from "../gherkin.ts";
import { featureFiles, keptBy, loadScenarios } from "../load.ts";
import { kindOf } from "../select.ts";

const ONE = parseFeature(
  "Feature: One\n  Scenario: First\n    When Sam waits\n    Then it is late\n",
  "e2e/scenarios/a/one.feature",
  () => null,
);
const TWO = parseFeature(
  "@window\nFeature: Two\n  Scenario: Second\n    When Sam waits\n    Then it is late\n",
  "e2e/scenarios/b/two.feature",
  () => null,
);
const ALL = [...ONE, ...TWO];

Deno.test("load: a run without --affected keeps what the words keep", () => {
  assertEquals(keptBy(ALL, [], null), ALL);
  assertEquals(keptBy(ALL, ["@window"], null), TWO);
});

Deno.test("load: a change that reaches everything keeps what the words keep", () => {
  assertEquals(keptBy(ALL, [], { all: true, reason: "code" }), ALL);
});

Deno.test("load: a change keeps only the features it reaches, and none is no failure", () => {
  assertEquals(keptBy(ALL, [], { all: false, features: ["e2e/scenarios/b/two.feature"] }), TWO);
  assertEquals(keptBy(ALL, [], { all: false, features: [] }), []);
});

Deno.test("load: words that keep nothing are refused even when the change reaches nothing", () => {
  const error = assertThrows(
    () => keptBy(ALL, ["@nothing"], { all: false, features: [] }),
    ScenarioError,
  );
  assertEquals(error.problem, "scenario.selection.empty");
});

Deno.test("load: every feature file in the repository reads, of both kinds", async () => {
  const all = await loadScenarios(allSteps().takenBy);
  assertEquals(all.some((scenario) => kindOf(scenario) === "core"), true);
  assertEquals(all.some((scenario) => kindOf(scenario) === "window"), true);
  assertEquals(all.every((scenario) => scenario.path.startsWith("e2e/scenarios/")), true);
});

Deno.test("load: a file beside the scenarios that would never run is refused by name", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-features-" });
  try {
    await Deno.mkdir(join(folder, "area"));
    await Deno.writeTextFile(join(folder, "area", "good.feature"), "");
    await Deno.writeTextFile(join(folder, ".hidden"), "");
    assertEquals(await featureFiles(folder), [join(folder, "area", "good.feature")]);
    for (const name of ["lost.Feature", "lost.feature.txt", "lost.featur"]) {
      const lost = join(folder, "area", name);
      await Deno.writeTextFile(lost, "");
      const error = await assertRejects(() => featureFiles(folder), ScenarioError);
      assertEquals(error.problem, "scenario.invalid");
      assert(error.message.startsWith(`${lost} would never run`), error.message);
      await Deno.remove(lost);
    }
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
