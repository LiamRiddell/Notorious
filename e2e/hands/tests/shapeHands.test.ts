/**
 * @module
 * Tests whose window the shape's hands are at (#1825): what they do needs a window, and a second
 * person is there only once one joined.
 */
import { assertRejects, assertThrows } from "@std/assert";
import { ScenarioError } from "../../runner/gherkin.ts";
import { World } from "../../runner/world.ts";
import { ShapeHands } from "../shapeHands.ts";

Deno.test("shape hands: a run without a window refuses them, and nobody has joined at first", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    const hands = world.hands(ShapeHands);
    await assertRejects(() => hands.pointsAt(), ScenarioError, "@window");
    await assertRejects(() => hands.joinsAnotherPerson(), ScenarioError, "@window");
    assertThrows(() => hands.otherPerson, ScenarioError, "no second person");
  } finally {
    await world.close();
  }
});
