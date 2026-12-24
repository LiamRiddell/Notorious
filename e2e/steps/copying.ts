/**
 * @module
 * The steps about copying and pasting on a board (#3999): a picture copied with a sticky and one that
 * is cut, on the rich board (`richBoard.ts`). A paste is right when the board holds what it should,
 * field for field, and a picture when it is drawn and the vault still has its file.
 */
import { assert, assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { type BoardMoment, contentsOf, difference, type Places } from "../runner/boardContents.ts";
import { type StepTable } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import {
  FAQ,
  fitToScreen,
  makeRichBoard,
  PICTURE,
  pressBlock,
  selectBlocks,
} from "../runner/richBoard.ts";

/**
 * The blocks `ids` of `moment` and none of its lines.
 */
export function blocksOf(moment: BoardMoment, ids: readonly string[]): BoardMoment {
  return { blocks: moment.blocks.filter((block) => ids.includes(block.id)), connectors: [] };
}

/**
 * Waits until the board holds exactly `wanted`, and fails with what differs when it never does.
 */
export async function boardHolds(
  world: World,
  wanted: BoardMoment,
  places: Places,
): Promise<void> {
  const lines = contentsOf(wanted, places);
  let differs: string | null = "the board was not read";
  // The wait running out is no answer: what differs is, and the check after it says that.
  const held = eventually(
    async () => {
      differs = difference(lines, contentsOf(await world.boardNow(), places));
      return differs === null;
    },
    "the board holding it",
    undefined,
    250,
  );
  await Promise.allSettled([held]);
  assertEquals(differs, null);
}

/**
 * Waits until as many pictures as `count` are drawn on the board, and fails unless each shows the file
 * the board's picture showed to begin with and the vault still has it.
 */
export async function picturesShow(world: World, count: number): Promise<void> {
  const file = world.keptBoard.blocks.find((block) => block.id === PICTURE)?.image?.asset ?? "";
  const shown = (await world.boardNow()).blocks.flatMap((block) => block.image?.asset ?? []);
  assertEquals(shown, Array.from({ length: count }, () => file));
  assert(await world.hasPicture(file), "the vault has no file of the picture any more");
  const drawn = "document.querySelectorAll('[data-block][data-kind=image] img').length";
  await eventually(
    async () => await world.person.page.evaluate<number>(drawn) === count,
    `${count} pictures being drawn`,
  );
}

/**
 * Adds to `steps` what a person does with a picture on the rich board.
 */
export function copyingSteps(steps: StepTable<World>): void {
  steps.defineStep(
    'a board with a picture and the sticky "Draft the FAQ" is open',
    async (world) => {
      await makeRichBoard(world);
      await world.keepsBoard();
      await fitToScreen(world.person.page);
    },
  );
  steps.defineStep(
    "I select the picture and the sticky, copy them and paste",
    async ({ person: { page } }) => {
      await selectBlocks(page, [PICTURE, FAQ]);
      await page.keyboard.press("Control+c");
      await page.keyboard.press("Control+v");
    },
  );
  steps.defineStep(
    "the board holds both twice, the second picture showing the same file",
    async (world) => {
      // Everything that was there, and a second one of each of the two.
      const kept = world.keptBoard;
      const copies = blocksOf(kept, [PICTURE, FAQ]).blocks;
      await boardHolds(world, { ...kept, blocks: [...kept.blocks, ...copies] }, "anywhere");
      await picturesShow(world, 2);
    },
  );
  steps.defineStep("I cut the picture and paste", async (world) => {
    const { page } = world.person;
    await pressBlock(page, PICTURE);
    await page.keyboard.press("Control+x");
    const kept = world.keptBoard;
    const rest = kept.blocks.filter((block) => block.id !== PICTURE);
    await boardHolds(world, { ...kept, blocks: rest }, "anywhere");
    await page.keyboard.press("Control+v");
  });
  steps.defineStep(
    "the board holds the picture once, showing the same file",
    async (world) => {
      await boardHolds(world, world.keptBoard, "anywhere");
      await picturesShow(world, 1);
    },
  );
}
