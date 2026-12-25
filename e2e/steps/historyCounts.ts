/**
 * @module
 * The steps about what each change did, as History and an agent's reading of the activity log say it
 * (#4262): how many blocks and lines it added, changed and deleted. The stage is three changes of
 * Sam's with no note, so each row has only its counts to say.
 */
import { assertEquals, assertFalse } from "@std/assert";
import { eventually } from "#test-kit";
import type { StepTable } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { answerOf } from "./exports.ts";
import { chooseHistory } from "./history.ts";

/**
 * How many stickies the stage adds and then deletes.
 */
const STICKIES = 4;

/**
 * How many changes the stage makes.
 */
const CHANGES = 3;

/**
 * Nothing added, changed or removed.
 */
const NONE = { added: 0, changed: 0, removed: 0 };

/**
 * What the stage's changes did, newest first, as an agent is told it. Deleting the stickies takes the
 * line between two of them with it.
 */
const COUNTS = [
  { blocks: { ...NONE, removed: STICKIES }, connectors: { ...NONE, removed: 1 } },
  { blocks: NONE, connectors: { ...NONE, added: 1 } },
  { blocks: { ...NONE, added: STICKIES }, connectors: NONE },
];

/**
 * Makes three changes of Sam's: four stickies, a line between two of them, and all four deleted.
 */
async function makeStage(world: World): Promise<void> {
  await world.makeBoard("Trip");
  const ids = Array.from({ length: STICKIES }, () => world.newBlockId());
  await world.sets(ids.map((id, at) => ({
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x: at * 260, y: 0, w: 200, h: 200, text: `Stop ${at}` } },
  })));
  const [from, to] = ids;
  await world.sets([{ command: "board.connector.add", input: { id: "stage-line", from, to } }]);
  await world.sets(ids.map((id) => ({ command: "board.block.remove", input: { id } })));
}

/**
 * What the rows of the History panel read, newest first, once every change of the stage is listed.
 */
async function rowsRead({ person: { page } }: World): Promise<string[]> {
  return await eventually(
    async () => {
      const rows = await page.evaluate<string[]>(
        "[...document.querySelectorAll('[data-board-side-panel] [role=option]')]" +
          ".map((row) => row.textContent)",
      );
      return rows.length >= CHANGES ? rows : null;
    },
    "every change being listed",
    undefined,
    250,
  );
}

/**
 * Fails unless the row `at` places from the newest says `words` and nothing after them but the device
 * the change was added on.
 */
async function rowSays(world: World, at: number, words: string): Promise<void> {
  const rows = await rowsRead(world);
  assertEquals(
    rows.findIndex((row) => row.split(" · ")[0]?.endsWith(words)),
    at,
    `the rows read ${JSON.stringify(rows)}, and the one ${at} from the newest is not "${words}"`,
  );
}

/**
 * The counts of the entries the agent was answered, newest first.
 */
function countsTold(world: World): unknown[] {
  assertFalse(world.agentAnswer.refused, world.agentAnswer.text);
  const { entries } = answerOf(world).fields;
  const told: unknown[] = Array.isArray(entries) ? entries : [];
  return told.map((entry) =>
    typeof entry === "object" && entry !== null && "counts" in entry ? entry.counts : undefined
  );
}

/**
 * Adds to `steps` what History and an agent say each change did.
 */
export function historyCountsSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board where I added four stickies, joined two of them with a line and deleted all four",
    makeStage,
  );
  steps.defineStep("I open History", async (world) => {
    await chooseHistory(world.person.page);
  });
  // Rows are found by their place from the newest: the deletion, the line, then the stickies.
  steps.defineStep("the newest row says {int} blocks were deleted", async (world, [count]) => {
    await rowSays(world, 0, `deleted ${count} blocks and 1 line`);
  });
  steps.defineStep("the oldest of my rows says {int} blocks were added", async (world, [count]) => {
    await rowSays(world, CHANGES - 1, `added ${count} blocks`);
  });
  steps.defineStep("the row for the line says a line was added", async (world) => {
    await rowSays(world, 1, "added 1 line");
  });
  steps.defineStep("an agent reads the board's timeline", async (world) => {
    await world.connectAgent("Reader", "reader");
    await world.agentAsks("activity_read", { board: world.board });
  });
  steps.defineStep(
    "each change says how many blocks it added, changed and removed",
    (world) => {
      assertEquals(countsTold(world), COUNTS);
      return Promise.resolve();
    },
  );
}
