/**
 * @module
 * The steps about where History says a change is from (#4448): this computer, or another one. The
 * changes made here are the stage of `historyCounts.ts`. The other is a move Ana makes in her own
 * app, on a copy of the vault, whose files are synced back before Sam's app is opened again.
 */
import { assert, assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { SinceAPoint } from "../hands/sinceAPoint.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * How far to the right Ana moves the sticky.
 */
const MOVED_TO = 600;

/**
 * One row of the History panel: who made the change, and the words after the name and the time.
 */
interface HistoryRow {
  readonly author: string;
  readonly words: string;
}

/**
 * The rows of the History panel, newest first, once it lists any.
 */
async function rowsRead({ person: { page } }: World): Promise<HistoryRow[]> {
  return await eventually(
    async () => {
      const rows = await page.evaluate<HistoryRow[]>(
        "[...document.querySelectorAll('[data-board-side-panel] [role=option]')].map((row) => ({" +
          "author: row.querySelector('.nui-history-graph__author')?.textContent ?? ''," +
          "words: row.querySelector('.nui-history-graph__text')?.textContent ?? '' }))",
      );
      return rows.length > 0 ? rows : null;
    },
    "History listing the changes",
    undefined,
    250,
  );
}

/**
 * Fails unless `row` is there and its words end with `words`, as the end of a sentence and not of a
 * longer word.
 */
function endsWith(row: HistoryRow | undefined, words: string): void {
  assert(row?.words.endsWith(` ${words}`), `the row reads ${JSON.stringify(row)}`);
}

/**
 * Sam's board with one sticky, moved by the person `name` on a computer of their own, whose files
 * have reached Sam's vault.
 */
async function movedElsewhere(world: World, name: string): Promise<void> {
  await world.makeBoard("Trip");
  const id = world.newBlockId();
  const block = { id, kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Book the ferry" };
  await world.sets([{ command: "board.block.add", input: { block } }]);
  const hands = world.hands(SinceAPoint);
  const move = { command: "board.block.move", input: { id, x: MOVED_TO, y: 0 } };
  await hands.offlineRuns(name, move, id);
  await hands.syncs();
  await world.restartCore();
}

/**
 * Adds to `steps` where History says each change is from.
 */
export function historyDevicesSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board with a sticky {string} moved on her own computer, which has synced since",
    (world, args) => movedElsewhere(world, textAt(args, 0)),
  );
  steps.defineStep("the newest row ends with {string}", async (world, args) => {
    endsWith((await rowsRead(world))[0], textAt(args, 0));
  });
  steps.defineStep("the oldest of my rows ends with {string}", async (world, args) => {
    const mine = (await rowsRead(world)).filter(({ author }) => author === "Sam");
    endsWith(mine.at(-1), textAt(args, 0));
  });
  steps.defineStep("the row for the move by {string} ends with {string}", async (world, args) => {
    const theirs = (await rowsRead(world)).filter(({ author }) => author === textAt(args, 0));
    assertEquals(theirs.length, 1, "they made one change, the move");
    endsWith(theirs[0], textAt(args, 1));
  });
  steps.defineStep("no row says {string}", async (world, args) => {
    const rows = await rowsRead(world);
    assertEquals(rows.filter(({ words }) => words.includes(textAt(args, 0))), []);
  });
}
