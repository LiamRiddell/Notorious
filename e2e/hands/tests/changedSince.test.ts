/**
 * The hands of an agent that asks what others changed (#4348): a step out of its turn fails by
 * name, and a refusal is never read as a page.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { newId } from "@notorious/vault";
import { ScenarioError } from "../../runner/gherkin.ts";
import { World } from "../../runner/world.ts";
import { ChangedSince } from "../changedSince.ts";

Deno.test("changed since: the agent keeps a point, and a step out of its turn fails", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    await world.connectAgent("Research", "reader");
    const hands = world.hands(ChangedSince);
    assertThrows(() => hands.point, ScenarioError, "kept no point");
    await assertRejects(() => hands.lists(world.board), ScenarioError, "kept no point");
    await assertRejects(() => hands.keepsPoint(newId()), ScenarioError, "was refused");
    assertThrows(() => hands.page, ScenarioError, "was refused");
    assertThrows(() => hands.point, ScenarioError, "kept no point");

    await hands.keepsPoint(world.board);
    await hands.lists(world.board);
    assertEquals(hands.page.rows, []);
    assertEquals(hands.page.point.heads, hands.point.heads);
    assertEquals((await hands.looksAt(world.board)).refused, false);
  } finally {
    await world.close();
  }
});
