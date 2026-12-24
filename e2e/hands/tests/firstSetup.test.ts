/**
 * @module
 * Tests the hands of the scenarios about the first setup (#4212): the newer version a step readies,
 * the reading of what covers a button, and that opening the app and both looks need a window.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { ScenarioError } from "../../runner/gherkin.ts";
import type { HandsPlace } from "../../runner/hands.ts";
import { World } from "../../runner/world.ts";
import { coversFrom, FirstSetup, ScenarioUpdates } from "../firstSetup.ts";

/**
 * Hands that show the place they were given, to look at the core.
 */
class Shown {
  constructor(readonly place: HandsPlace) {}
}

Deno.test("firstSetup: there is no newer version until one is readied, and looking again keeps it", async () => {
  const updates = new ScenarioUpdates();
  assertEquals(updates.status(), { state: "none" });
  await updates.retry();
  assertEquals(updates.status(), { state: "none" });
  updates.readies("999.0.0");
  await updates.retry();
  assertEquals(updates.status(), {
    state: "ready",
    version: "999.0.0",
    page: "https://example.com/release",
  });
  await assertRejects(() => updates.install(), ScenarioError, "installs no version");
});

Deno.test("firstSetup: a button nothing covers is told from one the page does not draw", () => {
  assertEquals(coversFrom("[]", "Get started"), []);
  assertEquals(coversFrom('["nui-toast"]', "Get started"), ["nui-toast"]);
  assertThrows(() => coversFrom("null", "Get started"), ScenarioError, 'no button "Get started"');
});

Deno.test("firstSetup: the core hears of the readied version, and the looks need a window", async () => {
  const world = await World.start();
  try {
    const setup = world.hands(FirstSetup);
    const { place } = world.hands(Shown);
    assertEquals((await place.core().snapshot()).update, { state: "none" });
    await setup.readyUpdate("999.0.0");
    assertEquals((await place.core().snapshot()).update, {
      state: "ready",
      version: "999.0.0",
      page: "https://example.com/release",
    });
    const looks = [
      () => setup.opensApp(),
      () => setup.coversOver("Get started"),
      () => setup.seesWords("ready"),
    ];
    for (const look of looks) {
      const error = await assertRejects(look, ScenarioError);
      assertEquals(error.problem, "scenario.step.needs-window");
    }
  } finally {
    await world.close();
  }
});
