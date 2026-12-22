import { assertEquals } from "@std/assert";
import { REGION_ORDER } from "../../packages/app/src/regionRing.ts";
import { NOT_DRAWN, SCENARIOS, SELF_NAMED, touredRegions } from "../scripts/regionScenarios.ts";
import { coverageProblem } from "../scripts/regionTourPlan.ts";

Deno.test("region scenarios: every region of the ring is drawn by a state", () => {
  assertEquals(coverageProblem(REGION_ORDER, touredRegions(), NOT_DRAWN), null);
});

Deno.test("region scenarios: the entry is first and the only one toured from page load", () => {
  assertEquals(SCENARIOS[0]?.entry, true);
  assertEquals(SCENARIOS.filter((scenario) => scenario.entry).length, 1);
  assertEquals(new Set(SCENARIOS.map((scenario) => scenario.name)).size, SCENARIOS.length);
});

Deno.test("region scenarios: each names a story, only regions of the ring, and the board", () => {
  for (const scenario of SCENARIOS) {
    assertEquals(/^[a-z0-9-]+--[a-z0-9-]+$/.test(scenario.story), true, scenario.story);
    assertEquals(scenario.required.includes("board"), true, `${scenario.name} draws the board`);
    for (const region of scenario.required) {
      assertEquals(REGION_ORDER.some((name) => name === region), true, `${region} is a region`);
    }
  }
  assertEquals(SELF_NAMED, ["board"]);
});

Deno.test("region scenarios: a state that keys bring on says what it waits for", () => {
  for (const scenario of SCENARIOS) {
    assertEquals(
      scenario.prepare.length === 0 || scenario.ready !== "",
      true,
      `${scenario.name} waits for what its keys bring`,
    );
  }
});
