/**
 * The hands of a scenario about what others changed since a point (#4327): a step asked out of its
 * turn fails by name, so a scenario never passes on a list nobody asked for.
 */
import { assertRejects, assertThrows } from "@std/assert";
import { ScenarioError } from "../../runner/gherkin.ts";
import { World } from "../../runner/world.ts";
import { SinceAPoint } from "../sinceAPoint.ts";

Deno.test("since a point: a step out of its turn fails by name", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    const hands = world.hands(SinceAPoint);
    assertThrows(() => hands.point, ScenarioError, "taken no point");
    assertThrows(() => hands.page, ScenarioError, "Nobody has listed");
    await assertRejects(() => hands.lists(world.board), ScenarioError, "taken no point");
    await assertRejects(() => hands.syncs(), ScenarioError, "No device was offline");
    await hands.takesPoint();
    assertThrows(() => hands.page, ScenarioError, "Nobody has listed");
  } finally {
    await world.close();
  }
});
