/**
 * @module
 * The steps about where Sam last looked at a board (#4330, ADR-0719). The agent works through its
 * own tools. Sam's page is the app's own part that reports him, in `hands/lastLooked.ts`.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { readLookMark } from "../../packages/core/src/lastLooked.ts";
import { LastLooked } from "../hands/lastLooked.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { agentDoes } from "./undoing.ts";

const MINUTE_MS = 60_000;
const NIGHT_MS = 12 * 60 * MINUTE_MS;

/**
 * The sticky "Research" adds, and the ones it adds before a list is half read.
 */
const NEWS = "news";
const THREE = ["one", "two", "three"] as const;
const FOURTH = "four";

/**
 * A saved mark that can't be read: the start of one, as a write cut short leaves it.
 */
const DAMAGED = '{"point":{"heads":["12@';

/**
 * The agent `name` adds the stickies `ids`, each through its own tool.
 */
async function agentAdds(world: World, name: string, ids: readonly string[]): Promise<void> {
  await world.connectAgent(name, "writer");
  for (const [place, id] of ids.entries()) {
    const block = { id, kind: "sticky", x: place * 300, y: 0, w: 200, h: 200, text: id };
    const landed = async () => (await world.boardNow()).blocks.some((each) => each.id === id);
    await agentDoes(world, "board.block.add", { block }, landed);
  }
}

/**
 * The blocks listed as changed since Sam last looked, in the order of their names.
 */
async function blocksListed(world: World): Promise<string[]> {
  const page = await world.hands(LastLooked).listed();
  return (page?.rows ?? []).map(({ item }) => item).sort();
}

/**
 * Fails unless nothing waits for Sam.
 */
async function nothingListed(world: World): Promise<void> {
  assertEquals(await world.hands(LastLooked).listed(), null, "something is listed as changed");
}

/**
 * Sam has the new board `board` open and works on it for some minutes.
 */
async function samWorksOn(world: World, board: string): Promise<void> {
  const hands = world.hands(LastLooked);
  await hands.makesBoard(board);
  await hands.opens();
  for (let minute = 0; minute < 3; minute++) {
    hands.passes(MINUTE_MS);
    await hands.movesPointer();
  }
  await nothingListed(world);
}

/**
 * Sam has the board `board` open with the three stickies "Research" added while he was away.
 */
async function threeWait(world: World, board: string): Promise<void> {
  const hands = world.hands(LastLooked);
  await samWorksOn(world, board);
  await hands.closes();
  await agentAdds(world, "Research", THREE);
  await hands.opens();
  assertEquals(await blocksListed(world), [...THREE].sort());
}

/**
 * Adds to `steps` where Sam was when the scenario starts.
 */
function beforeSteps(steps: StepTable<World>): void {
  steps.defineStep("Sam closed the board {string} last night", async (world, args) => {
    await samWorksOn(world, textAt(args, 0));
    await world.hands(LastLooked).closes();
    world.hands(LastLooked).passes(NIGHT_MS);
  });
  steps.defineStep(
    "Sam left {string} open and touched nothing for ten minutes",
    async (world, args) => {
      await samWorksOn(world, textAt(args, 0));
      world.hands(LastLooked).passes(10 * MINUTE_MS);
    },
  );
  steps.defineStep(
    "Sam is working on {string} and nothing waits to be looked at",
    (world, args) => samWorksOn(world, textAt(args, 0)),
  );
  steps.defineStep(
    "Sam is working on {string}",
    (world, args) => samWorksOn(world, textAt(args, 0)),
  );
  steps.defineStep(
    "{string} has three changes since Sam last looked",
    (world, args) => threeWait(world, textAt(args, 0)),
  );
  steps.defineStep(
    "a board {string} that Sam has never opened on this device",
    async (world, args) => {
      await world.hands(LastLooked).makesBoard(textAt(args, 0));
      // Somebody changed it before, so a list of everything is told from no list.
      await agentAdds(world, "Research", [NEWS]);
      assertEquals(await world.hands(LastLooked).mark(), null);
    },
  );
  steps.defineStep("the saved mark of {string} can't be read", async (world, args) => {
    const hands = world.hands(LastLooked);
    await samWorksOn(world, textAt(args, 0));
    await hands.closes();
    await agentAdds(world, "Research", [NEWS]);
    await hands.damagesMark(DAMAGED);
  });
}

/**
 * Adds to `steps` what the agent does.
 */
function agentSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "the agent {string} has added a sticky since",
    (world, args) => agentAdds(world, textAt(args, 0), [NEWS]),
  );
  steps.defineStep(
    "{string} has added a sticky in that time",
    (world, args) => agentAdds(world, textAt(args, 0), [NEWS]),
  );
  steps.defineStep("{string} adds a sticky while Sam works", async (world, args) => {
    const hands = world.hands(LastLooked);
    await agentAdds(world, textAt(args, 0), [NEWS]);
    hands.passes(MINUTE_MS);
    await hands.movesPointer();
  });
  steps.defineStep("the agent {string} may use the board {string}", async (world, args) => {
    // Three changes wait, so a mark that was moved is told from one that was left alone.
    await threeWait(world, textAt(args, 1));
    await world.connectAgent(textAt(args, 0), "writer");
  });
}

/**
 * Adds to `steps` what Sam does at the board.
 */
function samSteps(steps: StepTable<World>): void {
  steps.defineStep("Sam opens {string}", (world) => world.hands(LastLooked).opens());
  steps.defineStep(
    "Sam moves the pointer over the board again",
    (world) => world.hands(LastLooked).movesPointer(),
  );
  steps.defineStep("Sam closes {string} and opens it again", async (world) => {
    await world.hands(LastLooked).closes();
    await world.hands(LastLooked).opens();
  });
  steps.defineStep(
    "Sam closes and restarts the app without clearing them, and {string} makes a fourth",
    async (world, args) => {
      // The fourth change lands while Sam's board is closed, so only the kept list can hold all four.
      await world.hands(LastLooked).closes();
      await world.restartCore();
      await agentAdds(world, textAt(args, 0), [FOURTH]);
      await world.hands(LastLooked).opens();
    },
  );
  steps.defineStep("Sam clears them", (world) => world.hands(LastLooked).clears());
  steps.defineStep(
    "the app is killed, {string} adds a sticky, and Sam opens {string} again",
    async (world, args) => {
      await world.hands(LastLooked).isKilled();
      await agentAdds(world, textAt(args, 0), [NEWS]);
      await world.hands(LastLooked).opens();
    },
  );
}

/**
 * Adds to `steps` what is listed.
 */
function listedSteps(steps: StepTable<World>): void {
  steps.defineStep("what changed since Sam last looked holds that sticky", async (world) => {
    assertEquals(await blocksListed(world), [NEWS]);
  });
  steps.defineStep("that sticky is among the changes since Sam last looked", async (world) => {
    const listed = await blocksListed(world);
    assert(listed.includes(NEWS), `only ${JSON.stringify(listed)} is listed`);
  });
  steps.defineStep("nothing is listed as changed since Sam last looked", nothingListed);
  steps.defineStep("{string} has four changes since Sam last looked", async (world) => {
    assertEquals(await blocksListed(world), [...THREE, FOURTH].sort());
  });
  steps.defineStep("{string} has none, also after a restart", async (world) => {
    const hands = world.hands(LastLooked);
    await nothingListed(world);
    await hands.closes();
    await world.restartCore();
    await hands.opens();
    await nothingListed(world);
  });
  steps.defineStep(
    "the board opens, nothing is listed, and a new mark is kept from now",
    async (world) => {
      const hands = world.hands(LastLooked);
      assertEquals((await world.boardNow()).blocks.map(({ id }) => id), [NEWS]);
      await nothingListed(world);
      assertNotEquals(await hands.mark(), DAMAGED);
      // The new mark is from now: only what comes after it is listed.
      await hands.closes();
      await agentAdds(world, "Research", [FOURTH]);
      await hands.opens();
      assertEquals(await blocksListed(world), [FOURTH]);
    },
  );
}

/**
 * Adds to `steps` the agent that asks for Sam's mark.
 */
function refusedSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "it asks for the place Sam last looked, or tries to clear it",
    async (world) => {
      const { board } = world;
      const listed = await world.agentAsks("vault_board_changed_list", { board });
      assert(!listed.refused, `The agent can't use the board: ${listed.text}`);
      const point = (await world.hands(LastLooked).listed())?.point;
      assert(point !== undefined, "Nothing waits, so the agent has no list to clear");
      // Each input is one its command takes, so a refusal is never about the input.
      await world.hands(LastLooked).agentTries({
        app_history_look: { board, sign: "input" },
        app_history_look_clear: { board, point },
        app_history_look_restore: { board },
      });
    },
  );
  steps.defineStep("it is refused and the mark is unchanged", async (world) => {
    const { before, answers } = world.hands(LastLooked).tried;
    assertEquals(answers.map(({ refused }) => refused), [true, true, true]);
    const mark = await world.hands(LastLooked).mark();
    assertNotEquals(mark, null);
    assertEquals(mark, before);
  });
}

/**
 * Adds to `steps` the app's own window, whose page reports Sam by itself.
 */
function windowSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board {string} with no saved mark on this device",
    async (world, args) => {
      await world.hands(LastLooked).makesUnopenedBoard(textAt(args, 0));
      assertEquals(await world.hands(LastLooked).mark(), null);
    },
  );
  steps.defineStep(
    "Sam opens {string} in the app's window",
    (world, args) => world.hands(LastLooked).opensInWindow(textAt(args, 0)),
  );
  steps.defineStep("the device keeps a mark for {string}", async (world) => {
    const kept = async () => readLookMark(await world.hands(LastLooked).mark());
    const mark = await eventually(kept, "a mark on the device");
    assertEquals(mark.standing, false);
  });
}

/**
 * Adds to `steps` those about where Sam last looked at a board.
 */
export function lastLookedSteps(steps: StepTable<World>): void {
  beforeSteps(steps);
  agentSteps(steps);
  samSteps(steps);
  listedSteps(steps);
  refusedSteps(steps);
  windowSteps(steps);
}
