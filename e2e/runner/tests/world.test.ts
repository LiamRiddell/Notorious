/**
 * The world of a scenario against the real core (#4159): a restarted core reads the board from
 * its files alone, and the temporary folder is gone after the world closes, also when a step
 * threw first.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { ScenarioError } from "../gherkin.ts";
import { join } from "@std/path";
import { eventually } from "#test-kit";
import type { HandsPlace } from "../hands.ts";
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
  const world = await World.start({ kind: "window", theme: "dark", opensHeld: false });
  try {
    const error = assertThrows(() => world.person, ScenarioError);
    assertEquals(error.problem, "scenario.invalid");
    await world.keepsEvidence(join(world.root, "evidence"), "nothing failed");
    assertEquals(await exists(join(world.root, "evidence")), false);
  } finally {
    await world.close();
  }
});

/**
 * What an agent is answered when it moves two stickies that overlap apart, which is held back
 * (`arranging.separate`).
 */
async function separates(world: World): Promise<string> {
  await world.connectAgent("Planner", "writer");
  return (await world.agentCalls("board.block.separate", { ids: ["one", "two"] })).text;
}

Deno.test("world: held features are open when asked for, also after a restart, and no unreleased plugin is on", async () => {
  const world = await World.start({ kind: "core", theme: "light", opensHeld: true });
  try {
    await world.makeBoard("Plan");
    await world.person.addsBlocks(world.board, [
      { id: "one", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Red" },
      { id: "two", kind: "sticky", x: 40, y: 0, w: 200, h: 200, text: "Blue" },
    ]);
    // Sam still holds the sticky he just placed, so the board itself answers, not the hold.
    assert(!(await separates(world)).includes("feature.unreleased"));
    await world.restartCore();
    assertStringIncludes(await separates(world), "Done");
    const vote = await world.agentCalls("board.vote.start", {});
    assert(vote.refused && vote.text.includes("unknown tool"), vote.text);
  } finally {
    await world.close();
  }
});

Deno.test("world: held features stay held back when nobody asked for them", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    assertStringIncludes(await separates(world), "feature.unreleased");
    await world.restartCore();
    assertStringIncludes(await separates(world), "feature.unreleased");
  } finally {
    await world.close();
  }
});

/**
 * Hands that turn a plugin on, as Settings does.
 */
class PluginSwitch {
  readonly #place: HandsPlace;

  constructor(place: HandsPlace) {
    this.#place = place;
  }

  async turnsOn(name: string): Promise<void> {
    await this.#place.core().runCommand("app.plugin.set", { name, value: "on" });
  }
}

/**
 * What an agent is answered when it adds a layer, which only the held back plugin Layers can do.
 */
async function layers(world: World): Promise<string> {
  await world.connectAgent("Planner", "writer");
  return (await world.agentCalls("board.layer.add", {})).text;
}

Deno.test("world: a held plugin can be turned on when asked for, and is still on after a restart", async () => {
  const world = await World.start({ kind: "core", theme: "light", opensHeld: true });
  try {
    await world.makeBoard("Plan");
    assertStringIncludes(await layers(world), "unknown tool");
    await world.hands(PluginSwitch).turnsOn("layers");
    assert(!(await layers(world)).includes("unknown tool"));
    await world.restartCore();
    assert(!(await layers(world)).includes("unknown tool"));
  } finally {
    await world.close();
  }
});

Deno.test("world: a held plugin cannot be turned on when nobody asked for it", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    await assertRejects(
      () => world.hands(PluginSwitch).turnsOn("layers"),
      Error,
      "coming in a later release",
    );
    assertStringIncludes(await layers(world), "unknown tool");
  } finally {
    await world.close();
  }
});

/**
 * The command that adds a sticky called `id` that reads `text`.
 */
function added(id: string, text: string) {
  const block = { id, kind: "sticky", x: 0, y: 0, w: 200, h: 200, text };
  return { command: "board.block.add", input: { block } };
}

Deno.test("world: a stage is there once it is set, and a moment that was kept stays as it was", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    assertThrows(() => world.keptBoard, ScenarioError, "No step kept");
    await world.sets([added("a", "First"), added("b", "Second")]);
    assertEquals(await world.person.stickies(), ["First", "Second"]);
    await world.keepsBoard();
    await world.sets([{ command: "board.block.remove", input: { id: "a" } }]);
    assertEquals((await world.boardNow()).blocks.map((block) => block.id), ["b"]);
    assertEquals(world.keptBoard.blocks.map((block) => block.id), ["a", "b"]);
    // A stage the board refuses is a scenario written wrong, and is never passed over.
    const gone = [{ command: "board.block.move", input: { id: "nobody", x: 0, y: 0 } }];
    const refused = await assertRejects(() => world.sets(gone), ScenarioError);
    assertEquals(refused.problem, "scenario.invalid");
  } finally {
    await world.close();
  }
});

Deno.test("world: an agent's work is undone and the person's stays, and a picture is stored", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    await world.sets([added("mine", "Mine")]);
    await world.connectAgent("Planner", "writer");
    await world.agentCalls("board.block.add", added("theirs", "Theirs").input);
    await eventually(async () => (await world.person.stickies()).length === 2, "both stickies");
    // An undo that changes nothing fails its step, so none is taken for one that did.
    const none = await assertRejects(() => world.person.undoesAgent("Nobody"), ScenarioError);
    assertStringIncludes(none.message, "nothing to undo");
    await eventually(async () => (await world.boardNow()).locks.length === 0, "the lock going");
    await world.person.undoesAgent("Planner");
    await eventually(async () => (await world.person.stickies()).length === 1, "the undo landing");
    assertEquals(await world.person.stickies(), ["Mine"]);
    const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"></svg>';
    const { asset, width, height } = await world.storesPicture(new TextEncoder().encode(drawing));
    assertEquals([width, height, await world.hasPicture(asset)], [4, 3, true]);
    await assertRejects(() => world.hasPicture(`${"0".repeat(64)}.svg`));
  } finally {
    await world.close();
  }
});

Deno.test("world: an agent finds the stickies it is answered with, never what the index counts", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    const text = { id: "b", kind: "textBlock", x: 300, y: 0, w: 200, h: 80, text: "Budget" };
    await world.sets([
      added("a", "Budget"),
      { command: "board.block.add", input: { block: text } },
    ]);
    await world.connectAgent("Planner", "writer");
    // The index has read both once the answer names both, and only one of them is a sticky.
    await eventually(async () => {
      const { text } = await world.agentCalls("board.find", { query: "Budget" });
      return JSON.parse(text).structuredContent.matches.length === 2;
    }, "the index reading both blocks");
    assertEquals(await world.agentFinds("Budget"), 1);

    const finds = async (found: unknown) => {
      const text = JSON.stringify({ structuredContent: found });
      world.agentCalls = () => Promise.resolve({ refused: false, text });
      return await world.agentFinds("Budget");
    };
    // What an agent is told of a board served empty, while the index still knows its notes (#4389).
    assertEquals(await finds({ ids: [], total: 1, matches: [] }), 0);
    assertEquals(await finds({ total: 3, matches: [null, "sticky", { kind: "note" }] }), 0);
    for (const answer of [{ total: 1 }, { total: 1, matches: "sticky" }, null]) {
      const error = await assertRejects(() => finds(answer), ScenarioError, "gave no matches");
      assertEquals(error.problem, "scenario.invalid");
    }
  } finally {
    await world.close();
  }
});
