/**
 * The hands around a dialog (#4176) in a run with no window: nothing about a dialog can be done or
 * seen there, and the step that tries says which tag the scenario needs.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { ScenarioError } from "../../runner/gherkin.ts";
import { World } from "../../runner/world.ts";
import { DialogHands } from "../dialogHands.ts";

Deno.test("dialog hands: with no window, each says the scenario needs one", async () => {
  const world = await World.start();
  try {
    const hands = world.hands(DialogHands);
    const tries = [
      () => hands.hasTitleBar(),
      () => hands.open(),
      () => hands.presents(),
      () => hands.givesFolder("Photos"),
    ];
    for (const does of tries) {
      const error = await assertRejects(does, ScenarioError, "@window");
      assertEquals(error.problem, "scenario.step.needs-window");
    }
  } finally {
    await world.close();
  }
});
