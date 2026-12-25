/**
 * @module
 * The steps about an agent that asks what others changed on a board since a point (#4348). The
 * agent asks through its own tool, and Sam changes the board through the board's commands.
 */
import { assert, assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import type { CommandCall } from "@notorious/protocol";
import { newId } from "@notorious/vault";
import { ChangedSince } from "../hands/changedSince.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { agentDoes } from "./undoing.ts";

/**
 * The stickies Sam and the agent add once the agent has its point.
 */
const SAMS = "sams";
const AGENTS = "agents";

/**
 * What the board nobody told the agent of says.
 */
const SECRET = "Umbrella order";

/**
 * A sticky that says `text`, in its own place beside the others.
 */
function sticky(id: string, place: number, text: string): Record<string, unknown> {
  return { id, kind: "sticky", x: place * 300, y: 0, w: 200, h: 200, text };
}

/**
 * The command that adds a sticky.
 */
function adds(id: string, place: number, text = id): CommandCall {
  return { command: "board.block.add", input: { block: sticky(id, place, text) } };
}

/**
 * The agent adds the sticky `id` through its own tool.
 */
async function agentAdds(world: World, id: string): Promise<void> {
  const landed = async () => (await world.boardNow()).blocks.some((block) => block.id === id);
  await agentDoes(world, "board.block.add", { block: sticky(id, 5, id) }, landed);
}

/**
 * The agent `name` may use the new board `board`, which holds one sticky of Sam's, and has listed
 * its changes once.
 */
async function hasListed(world: World, name: string, board: string): Promise<void> {
  await world.makeBoard(board);
  await world.sets([adds("before", 0)]);
  await world.connectAgent(name, "writer");
  await world.hands(ChangedSince).keepsPoint(world.board);
}

/**
 * Adds to `steps` what the agent may use and the point it holds.
 */
function agentHoldsSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "the agent {string} may use the board {string} and holds the point of its last listing",
    async (world, args) => {
      await hasListed(world, textAt(args, 0), textAt(args, 1));
      // Both write, so a list that holds the agent's own change is told from one that doesn't.
      await world.sets([adds(SAMS, 1)]);
      await agentAdds(world, AGENTS);
    },
  );
  steps.defineStep(
    "the agent {string} may use the board {string} and no other board",
    async (world, args) => {
      await world.makeBoard(textAt(args, 1));
      await world.connectAgentTo(textAt(args, 0), world.board);
    },
  );
  steps.defineStep(
    "the agent {string} may use the board {string} and is the only one to change it since its last listing",
    async (world, args) => {
      await hasListed(world, textAt(args, 0), textAt(args, 1));
      await agentAdds(world, AGENTS);
    },
  );
  steps.defineStep(
    "the agent {string} may use the board {string} and holds a point of another board",
    async (world, args) => {
      await hasListed(world, textAt(args, 0), textAt(args, 1));
      const { board } = await world.makeBoardBeside("Elsewhere");
      await world.person.addsBlocks(board, [sticky("elsewhere", 0, "Elsewhere")]);
      await world.hands(ChangedSince).keepsPoint(board);
    },
  );
}

/**
 * Adds to `steps` the agent's questions.
 */
function agentListsSteps(steps: StepTable<World>): void {
  steps.defineStep("it lists the changes since that point", async (world) => {
    await world.hands(ChangedSince).lists(world.board);
  });
  steps.defineStep("it lists the changes on the board {string}", async (world, args) => {
    // The board is a real one with something to tell, and the agent was handed its id.
    const { board } = await world.makeBoardBeside(textAt(args, 0));
    await world.person.addsBlocks(board, [sticky("secret", 0, SECRET)]);
    await world.hands(ChangedSince).looksAt(board);
  });
}

/**
 * Adds to `steps` what the agent is told.
 */
function agentIsToldSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "it gets what others changed since, and a new point for the next time",
    async (world) => {
      const hands = world.hands(ChangedSince);
      const { rows, total, point } = hands.page;
      assertEquals(
        rows.map(({ writer, of, item, kinds }) => ({ writer, of, item, kinds })),
        [{ writer: { kind: "person", name: "Sam" }, of: "block", item: SAMS, kinds: ["added"] }],
      );
      assertEquals(total, 1);
      assertNotEquals(point.heads, hands.point.heads);
      await hands.lists(world.board, point);
      assertEquals(hands.page.rows, [], "the new point does not start after what was listed");
    },
  );
  steps.defineStep("it is refused and learns nothing about {string}", async (world, args) => {
    const name = textAt(args, 0);
    const { board } = world.boardNamed(name);
    const { refused, text } = world.agentAnswer;
    assert(refused, `The agent was answered ${text}`);
    assert(!text.includes(name) && !text.includes(SECRET), `The agent was told ${text}`);
    // A board nobody ever made is refused in the same words, so the refusal tells nothing either.
    const unknown = newId();
    const other = await world.hands(ChangedSince).looksAt(unknown);
    assert(other.refused, `The agent was answered ${other.text}`);
    assertEquals(text.replaceAll(board, "ID"), other.text.replaceAll(unknown, "ID"));
    // Its own board is still answered, so it was the board that was refused and not the question.
    await world.hands(ChangedSince).keepsPoint(world.board);
  });
  steps.defineStep("it gets no changes", (world) => {
    const hands = world.hands(ChangedSince);
    const { rows, total, writers, point } = hands.page;
    assertEquals({ rows, total, writers }, { rows: [], total: 0, writers: [] });
    assertNotEquals(point.heads, hands.point.heads, "the agent changed nothing");
    return Promise.resolve();
  });
  steps.defineStep("it is told that the board doesn't hold that point", (world) => {
    const { refused, text } = world.agentAnswer;
    assert(refused, `The agent was answered ${text}`);
    assertStringIncludes(text, "This board doesn't hold that point.");
    return Promise.resolve();
  });
}

/**
 * Adds to `steps` the steps about an agent that asks what others changed since a point.
 */
export function changedSinceSteps(steps: StepTable<World>): void {
  agentHoldsSteps(steps);
  agentListsSteps(steps);
  agentIsToldSteps(steps);
}
