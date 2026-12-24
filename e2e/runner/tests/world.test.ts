/**
 * The world of a scenario against the real core (#4159): a restarted core reads the board from
 * its files alone, and the temporary folder is gone after the world closes, also when a step
 * threw first.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { ScenarioError } from "../gherkin.ts";
import { join } from "@std/path";
import { World } from "../world.ts";

/**
 * Whether anything is at `path`.
 */
async function exists(path: string): Promise<boolean> {
  return await Deno.stat(path).then(() => true, (error) => {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  });
}

Deno.test("world: a restarted core reads the board from disk, and the folder goes on close", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    await world.person.addsSticky("Keep");
    await world.restartCore();
    assertEquals(await world.person.stickies(), ["Keep"]);
    assert(await exists(world.root));
  } finally {
    await world.close();
  }
  assertEquals(await exists(world.root), false);
});

Deno.test("world: the folder is removed when a step threw before the world closed", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    // Typing is the window's: with no window the step fails, as any failing step would.
    const refused = await assertRejects(() => world.person.types("x"), ScenarioError);
    assertEquals(refused.problem, "scenario.step.needs-window");
    await assertRejects(() => world.person.opensSticky("x", "F2"), ScenarioError, "@window");
    await assertRejects(() => world.agentCalls("board.find", { query: "x" }), ScenarioError);
  } finally {
    await world.close();
  }
  assertEquals(await exists(world.root), false);
});

Deno.test("world: a step that needs a board or an answer before there is one is refused", async () => {
  const world = await World.start();
  try {
    assertThrows(() => world.board, ScenarioError, "no board yet");
    assertThrows(() => world.agentAnswer, ScenarioError, "called nothing yet");
  } finally {
    await world.close();
  }
});

Deno.test("world: the agent comes in over the endpoint, and a key nobody gave is not let in", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    await world.connectAgent("Reader", "reader");
    const refused = await world.agentCalls("board.block.add", {
      block: { id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Sneak" },
    });
    assert(refused.refused);
    await world.connectAgent("Planner", "writer");
    const added = await world.agentCalls("board.block.add", {
      block: { id: "b", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Fine" },
    });
    assertEquals(added.refused, false);
    assertEquals(await world.person.stickies(), ["Fine"]);
    await world.restartCore();
    await assertRejects(() => world.agentCalls("board.find", { query: "x" }), ScenarioError);
  } finally {
    await world.close();
  }
});

Deno.test("world: a window run has no person until there is a vault to open", async () => {
  const world = await World.start("window", "dark");
  try {
    const error = assertThrows(() => world.person, ScenarioError);
    assertEquals(error.problem, "scenario.invalid");
    await world.keepsEvidence(join(world.root, "evidence"), "nothing failed");
    assertEquals(await exists(join(world.root, "evidence")), false);
  } finally {
    await world.close();
  }
});
