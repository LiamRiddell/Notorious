/**
 * @module
 * The shared steps about a board (#4159): each sentence is written once here, in the words a
 * person would use, and every feature file that says it runs the same code. A step does one
 * thing through the world's verbs and reads nothing the person or the agent could not.
 */
import { assert, assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { ScenarioError } from "../runner/gherkin.ts";
import { OPENING_WAYS } from "../runner/person.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import { firstSeen } from "../runner/watch.ts";
import type { World } from "../runner/world.ts";

/**
 * How long the agent waits between two finds, so asking again never spends its call budget.
 */
const FIND_PAUSE_MS = 250;

/**
 * A sticky with `text`, of the size a new one has.
 */
export function stickyOf(world: World, text: string): Record<string, unknown> {
  return { id: world.newBlockId(), kind: "sticky", x: 0, y: 0, w: 200, h: 200, text };
}

/**
 * Waits until the person sees a sticky `text` on the board. The board worker answers a change
 * before every reader has it, so the look is repeated until it holds or the wait runs out.
 */
export async function personSeesSticky(world: World, text: string): Promise<void> {
  await eventually(
    async () => (await world.person.stickies()).includes(text),
    `Sam seeing a sticky "${text}"`,
  );
}

/**
 * Adds to `steps` what a person does and sees on the board.
 */
function personSteps(steps: StepTable<World>): void {
  steps.defineStep("{word} adds a sticky {string}", async (world, args) => {
    await world.person.addsSticky(textAt(args, 1));
  });
  // One sentence for each way a person has, so a way nobody has is a step nobody wrote.
  for (const way of OPENING_WAYS) {
    steps.defineStep(
      `{word} opens the sticky {string} with ${way} and types {string}`,
      async (world, args) => {
        await world.person.opensSticky(textAt(args, 1), way);
        await world.person.types(textAt(args, 2));
      },
    );
  }
  steps.defineStep("{word} sees a sticky {string} on the board", async (world, args) => {
    await personSeesSticky(world, textAt(args, 1));
  });
  steps.defineStep("the board has no sticky {string}", async (world, args) => {
    const text = textAt(args, 0);
    const seen = await firstSeen(async () =>
      (await world.person.stickies()).includes(text) ? text : null
    );
    assertEquals(seen, null, `The board has a sticky "${text}"`);
  });
}

/**
 * Adds to `steps` what an agent does on the board, and how it was answered.
 */
function agentSteps(steps: StepTable<World>): void {
  steps.defineStep("an agent {string} works on the board", async (world, args) => {
    await world.connectAgent(textAt(args, 0), "writer");
  });
  steps.defineStep("a read-only agent {string} works on the board", async (world, args) => {
    await world.connectAgent(textAt(args, 0), "reader");
  });
  steps.defineStep("the agent adds a sticky {string}", async (world, args) => {
    await world.agentCalls("board.block.add", { block: stickyOf(world, textAt(args, 0)) });
  });
  steps.defineStep("the agent finds a sticky {string} on the board", async (world, args) => {
    const text = textAt(args, 0);
    await eventually(
      async () => (await world.agentFinds(text)) > 0,
      `the agent finding a sticky "${text}"`,
      undefined,
      FIND_PAUSE_MS,
    );
  });
  steps.defineStep("the agent is refused", (world) => {
    assert(world.agentAnswer.refused, `The agent was answered ${world.agentAnswer.text}`);
    return Promise.resolve();
  });
}

/**
 * Adds to `steps` the faults only the world can cause: a worker stopping, the core restarting.
 */
function faultSteps(steps: StepTable<World>): void {
  steps.defineStep("the {word} worker stops and starts again", async (world, args) => {
    const worker = textAt(args, 0);
    if (worker !== "vault" && worker !== "board") {
      throw new ScenarioError("scenario.invalid", `There is no ${worker} worker to stop`);
    }
    await world.stopWorker(worker);
  });
  steps.defineStep("the core restarts", (world) => world.restartCore());
}

/**
 * Adds to `steps` those every scenario about a board shares.
 */
export function boardSteps(steps: StepTable<World>): void {
  steps.defineStep("{word} has a board {string}", async (world, args) => {
    await world.makeBoard(textAt(args, 1));
  });
  personSteps(steps);
  agentSteps(steps);
  faultSteps(steps);
}
