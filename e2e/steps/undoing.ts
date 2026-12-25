/**
 * @module
 * The steps about undoing what an agent did (#3999): the agent works through its own tools and Sam
 * through the board's commands, each waiting for a block the other still holds, and the undo is the
 * one the chat runs. Blocks are named by their words, as the feature names them.
 */
import { assertEquals } from "@std/assert";
import { eventually, present } from "#test-kit";
import type { BlockView } from "@notorious/protocol";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { CHECKLIST } from "../runner/richBoard.ts";

/**
 * The agent's name, and how long it waits between two tries for a block Sam still holds.
 */
const AGENT = "Planner";
const TRY_PAUSE_MS = 500;
const TRY_MS = 30_000;

/**
 * The two circles, whose UTF-16 forms share their first half.
 */
const ORANGE = String.fromCodePoint(0x1f7e0);
const GREEN = String.fromCodePoint(0x1f7e2);

/**
 * The block that reads `words` alone, or undefined for none.
 */
async function blockReading(world: World, words: string): Promise<BlockView | undefined> {
  return (await world.boardNow()).blocks.find((block) => block.text === words);
}

/**
 * The checklist as it is now.
 */
async function checklistOf(world: World): Promise<BlockView> {
  const { blocks } = await world.boardNow();
  return present(blocks.find((block) => block.id === CHECKLIST), "the checklist");
}

/**
 * The checklist's tasks, each with whether it is ticked.
 */
async function tasksOf(world: World): Promise<(readonly [string, boolean])[]> {
  const { text, lines = [] } = await checklistOf(world);
  return text.split("\n").map((words, line) =>
    [words, lines.some((each) => each.line === line && each.list === "checked")] as const
  );
}

/**
 * The agent runs `command` on the board, asking again while Sam still holds the block, and the step
 * goes on once `landed` finds it on the board.
 */
export async function agentDoes(
  world: World,
  command: string,
  input: Record<string, unknown>,
  landed: () => Promise<boolean>,
): Promise<void> {
  await eventually(
    async () => await landed() || !(await world.agentCalls(command, input)).refused && landed(),
    `the agent's ${command} landing`,
    TRY_MS,
    TRY_PAUSE_MS,
  );
}

/**
 * Adds to `steps` the board both work on.
 */
function boardBeforeSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board with a bold sticky {string}, a folded note {string}, a sticky {string} and a checklist",
    async (world, args) => {
      await world.makeBoard("Plan");
      // The blocks lie side by side, and each is found by its words from here on.
      const [bold, folded, plain] = [textAt(args, 0), textAt(args, 1), textAt(args, 2)];
      const place = { y: 0, w: 200, h: 200 };
      const marks = [{ from: 0, to: bold.length, mark: "bold" }];
      const blocks = [
        { id: world.newBlockId(), kind: "sticky", x: 0, ...place, text: bold, marks },
        { id: world.newBlockId(), kind: "note", x: 780, ...place, text: folded, collapsed: true },
        { id: world.newBlockId(), kind: "sticky", x: 260, ...place, text: plain },
        { id: CHECKLIST, kind: "textBlock", x: 520, ...place, text: "" },
      ];
      await world.sets(blocks.map((block) => ({ command: "board.block.add", input: { block } })));
      await world.connectAgent(AGENT, "writer");
    },
  );
  steps.defineStep(
    "the checklist says {string} and {string}, nothing ticked",
    async (world, args) => {
      const text = `${textAt(args, 0)}\n${textAt(args, 1)}`;
      const lines = [{ line: 1, list: "check" }];
      await world.sets([
        { command: "board.text.insert", input: { id: CHECKLIST, at: 0, text, lines } },
        { command: "board.text.list", input: { id: CHECKLIST, from: 0, to: 0, list: "check" } },
      ]);
    },
  );
  steps.defineStep("{string} ends in an orange circle", async (world, args) => {
    const words = textAt(args, 0);
    const { id } = present(await blockReading(world, words), words);
    const input = { id, at: words.length, text: ` ${ORANGE}` };
    await world.sets([{ command: "board.text.insert", input }]);
  });
}

/**
 * Adds to `steps` what the agent did.
 */
function agentDidSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "an agent made a word of {string} italic, opened {string} and deleted {string}",
    async (world, args) => {
      const [kept, folded, gone] = [textAt(args, 0), textAt(args, 1), textAt(args, 2)];
      const { id } = present(await blockReading(world, kept), kept);
      const { id: opens } = present(await blockReading(world, folded), folded);
      await agentDoes(
        world,
        "board.block.expand",
        { ids: [opens] },
        async () => (await blockReading(world, folded))?.collapsed === false,
      );
      const { id: goes } = present(await blockReading(world, gone), gone);
      // Each is a change of its own, as an agent that works through a list makes them.
      const italic = { id, from: 0, to: 3, mark: "italic", value: true };
      await agentDoes(world, "board.text.format", italic, async () => {
        const marks = (await blockReading(world, kept))?.marks ?? [];
        return marks.some((mark) => mark.mark === "italic");
      });
      await agentDoes(
        world,
        "board.block.remove",
        { id: goes },
        async () => await blockReading(world, gone) === undefined,
      );
    },
  );
  steps.defineStep(
    "an agent changed {string} to {string} and made both tasks bold",
    async (world, args) => {
      const [find, replace] = [textAt(args, 0), textAt(args, 1)];
      await agentDoes(
        world,
        "board.text.replace",
        { find, replace, ids: [CHECKLIST] },
        async () => (await tasksOf(world)).some(([words]) => words === replace),
      );
      const { text } = await checklistOf(world);
      const bold = { id: CHECKLIST, from: 0, to: text.length, mark: "bold", value: true };
      const isBold = async () => (await checklistOf(world)).marks !== undefined;
      await agentDoes(world, "board.text.format", bold, isBold);
    },
  );
  steps.defineStep("an agent changed the orange circle to a green one", async (world) => {
    const input = { find: ORANGE, replace: GREEN };
    await agentDoes(
      world,
      "board.text.replace",
      input,
      async () => (await world.boardNow()).blocks.some((block) => block.text.endsWith(GREEN)),
    );
  });
}

/**
 * Adds to `steps` what Sam did since, the undo, and how the board reads after it.
 */
function undoneSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "I switched {string} to a note and {string} to a sticky",
    async (world, args) => {
      for (const [at, kind] of ["note", "sticky"].entries()) {
        const { id } = present(await blockReading(world, textAt(args, at)), "the block to switch");
        await world.sets([{ command: "board.block.convert", input: { ids: [id], kind } }]);
      }
    },
  );
  steps.defineStep("I ticked {string}", async (world, args) => {
    const line = (await tasksOf(world)).findIndex(([words]) => words === textAt(args, 0));
    await world.sets([{ command: "board.text.check", input: { id: CHECKLIST, line } }]);
  });
  steps.defineStep("I undo the agent's changes", async (world) => {
    // An undo is refused while the agent still holds a block, as it does for a moment after writing.
    await eventually(
      async () => (await world.boardNow()).locks.length === 0,
      "the agent letting go of the blocks",
      TRY_MS,
      TRY_PAUSE_MS,
    );
    await world.person.undoesAgent(AGENT);
  });
  steps.defineStep("{string} is on the board again", async (world, args) => {
    const words = textAt(args, 0);
    await eventually(
      async () => await blockReading(world, words) !== undefined,
      `"${words}" coming back`,
    );
  });
  steps.defineStep(
    "{string} is still a note and {string} still a sticky",
    async (world, args) => {
      const kinds = [0, 1].map(async (at) => (await blockReading(world, textAt(args, at)))?.kind);
      assertEquals(await Promise.all(kinds), ["note", "sticky"]);
    },
  );
  steps.defineStep(
    "the checklist says {string} and {string}, neither bold",
    async (world, args) => {
      const wanted = [textAt(args, 0), textAt(args, 1)];
      const words = async () => (await tasksOf(world)).map(([task]) => task);
      await eventually(async () => (await words())[0] === wanted[0], `"${wanted[0]}" coming back`);
      assertEquals(await words(), wanted);
      assertEquals((await checklistOf(world)).marks, undefined);
    },
  );
  steps.defineStep("only {string} is ticked", async (world, args) => {
    const ticked = (await tasksOf(world)).filter(([, on]) => on).map(([words]) => words);
    assertEquals(ticked, [textAt(args, 0)]);
  });
  steps.defineStep("{string} ends in the orange circle", async (world, args) => {
    const wanted = `${textAt(args, 0)} ${ORANGE}`;
    await eventually(
      async () => await blockReading(world, wanted) !== undefined,
      "the orange circle coming back",
    );
  });
}

/**
 * Adds to `steps` everything about undoing an agent's changes.
 */
export function undoingSteps(steps: StepTable<World>): void {
  boardBeforeSteps(steps);
  agentDidSteps(steps);
  undoneSteps(steps);
}
