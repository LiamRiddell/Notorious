/**
 * @module
 * The steps about a deleted picture coming back (#4286): by a restore an agent asks for, by taking
 * back what an agent changed, and by Undo on a turn in the chat. The board is right when it holds
 * what it held before the deletion, field for field, and the vault still has the picture's file.
 */
import { assert, assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { BOARD_RESTORE, type BoardRestoreView } from "@notorious/protocol";
import { object, read, unknownValue } from "@notorious/validation";
import { landscapeSvg } from "../../tools/launchMedia/launchBoard.ts";
import { ScriptedChat } from "../hands/scriptedChat.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import { fitToScreen, PICTURE } from "../runner/richBoard.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { boardHolds, picturesShow } from "./copying.ts";

/**
 * How long a step waits for a block Sam still holds, which he does for some seconds after he
 * changed it, and how long between two looks.
 */
const FREE_MS = 30_000;
const FREE_PAUSE_MS = 500;

/**
 * More changes than any scenario makes. A plan moves it to the last change of the history.
 */
const PAST_THE_END = 1_000_000;

/**
 * What the tool of a restore's plan answers an agent.
 */
const PLAN_ANSWER = object({
  structuredContent: object({ value: BOARD_RESTORE }),
  content: unknownValue(),
});

/**
 * Waits until nobody holds a block of the board.
 */
async function nobodyHolds(world: World): Promise<void> {
  await eventually(
    async () => (await world.boardNow()).locks.length === 0,
    "every block being free",
    FREE_MS,
    FREE_PAUSE_MS,
  );
}

/**
 * Whether the board holds the picture.
 */
async function holdsPicture(world: World): Promise<boolean> {
  return (await world.boardNow()).blocks.some((block) => block.id === PICTURE);
}

/**
 * Checks that the board holds all it held before the deletion, the vault still having the file.
 */
async function isAsItWas(world: World): Promise<void> {
  await boardHolds(world, world.keptBoard, "in place");
  const file = world.keptBoard.blocks.find((block) => block.id === PICTURE)?.image?.asset ?? "";
  assert(await world.hasPicture(file), "the vault has no file of the picture any more");
}

/**
 * What the agent is told a restore to `index` would do.
 */
async function planOf(world: World, index: number): Promise<BoardRestoreView> {
  const { refused, text } = await world.agentCalls("vault.board.restore.plan", { index });
  if (refused) throw new ScenarioError("scenario.invalid", `The agent was given no plan: ${text}`);
  return read(PLAN_ANSWER, JSON.parse(text), "answer").structuredContent.value;
}

/**
 * The change before the last one, as the agent finds it: the one a restore to brings every block
 * back. The history hears of a change a moment after the board, so it is looked for until it does.
 */
async function changeBeforeDeletion(world: World): Promise<number> {
  const wanted = world.keptBoard.blocks.length;
  return (await eventually(
    async () => {
      const index = (await planOf(world, PAST_THE_END)).point - 1;
      return (await planOf(world, index)).blocks.added === wanted ? { index } : null;
    },
    "the history holding the deletion",
    FREE_MS,
    FREE_PAUSE_MS,
  )).index;
}

/**
 * Adds to `steps` the board, and each way its picture is deleted.
 */
function deletedSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board with a picture and two stickies, and an agent {string} offered one tool per command",
    async (world, args) => {
      await world.makeBoard("Trip");
      const image = await world.storesPicture(new TextEncoder().encode(landscapeSvg()));
      const sticky = (x: number, text: string) => ({
        command: "board.block.add",
        input: { block: { id: world.newBlockId(), kind: "sticky", x, y: 0, w: 200, h: 200, text } },
      });
      await world.sets([
        sticky(0, "Book the hotel"),
        sticky(260, "Pack the tent"),
        { command: "board.image.add", input: { id: PICTURE, image, x: 0, y: 260 } },
      ]);
      await world.keepsBoard();
      await world.connectAgent(textAt(args, 0), "writer");
    },
  );
  steps.defineStep("everything on the board was deleted", async (world) => {
    await world.sets(world.keptBoard.blocks.map(({ id }) => ({
      command: "board.block.remove",
      input: { id },
    })));
    assertEquals((await world.boardNow()).blocks, []);
  });
  steps.defineStep("Research deleted the picture", async (world) => {
    await nobodyHolds(world);
    await world.agentCalls("board.block.remove", { id: PICTURE });
    await eventually(async () => !(await holdsPicture(world)), "the agent's deletion landing");
  });
  steps.defineStep("an agent's turn in the chat deleted the picture", async (world) => {
    const chat = world.hands(ScriptedChat);
    await chat.isSetUp();
    await fitToScreen(world.person.page);
    await nobodyHolds(world);
    await picturesShow(world, 1);
    chat.willRun("board.block.remove", { id: PICTURE });
    await chat.asksAndAllows("Delete the picture");
    await eventually(async () => !(await holdsPicture(world)), "the agent's deletion landing");
    // The page draws the picture a moment longer, so what is drawn at the end is drawn anew.
    await picturesShow(world, 0);
  });
}

/**
 * Adds to `steps` each way the picture is brought back, and how the board is then.
 */
function comesBackSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "Research restores the board to the change before the deletion",
    async (world) => {
      const index = await changeBeforeDeletion(world);
      await world.agentCalls("vault.board.restore", { index });
    },
  );
  steps.defineStep("its changes are taken back", async (world) => {
    await nobodyHolds(world);
    await world.person.undoesAgent("Research");
  });
  steps.defineStep("I press Undo on that turn", async (world) => {
    await world.hands(ScriptedChat).undoesTurn();
  });
  steps.defineStep(
    "the board holds the picture and both stickies, the picture showing the same file",
    isAsItWas,
  );
  steps.defineStep("the board holds the picture again", isAsItWas);
  steps.defineStep("the picture is on the board again", async (world) => {
    await isAsItWas(world);
    await picturesShow(world, 1);
  });
}

/**
 * Adds to `steps` everything about a deleted picture coming back.
 */
export function deletedPictureComesBackSteps(steps: StepTable<World>): void {
  deletedSteps(steps);
  comesBackSteps(steps);
}
