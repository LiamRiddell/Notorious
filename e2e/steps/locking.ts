/**
 * @module
 * The steps about lists locked in place (#3999): a press on a box says which key unlocks the list, and
 * the key is then pressed as the board says it. What is locked afterwards is read from the board, block
 * by block, so a key that locked something else instead is seen.
 */
import { assertEquals } from "@std/assert";
import { eventually, present } from "#test-kit";
import { press, typeSlowly } from "../../tools/launchMedia/shotKit.ts";
import { type BoardMoment, contentsOf } from "../runner/boardContents.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { fitToScreen, pressBlock } from "../runner/richBoard.ts";

/**
 * The locked lists, by the words a scenario calls them.
 */
const LISTS: ReadonlyMap<string, string> = new Map([
  ["checklist", "locked-checklist"],
  ["note", "locked-note"],
]);

/**
 * The sticky beside the lists, which nobody locked.
 */
const STICKY = "free-sticky";

/**
 * The list a step calls `name`.
 */
function listNamed(name: string): string {
  return present(LISTS.get(name), `a locked list called "${name}"`);
}

/**
 * Every block of `moment` with whether it is locked, and what the board holds.
 */
function lockedAndHeld(moment: BoardMoment): readonly string[] {
  const locks = moment.blocks.map((block) => `${block.id} ${block.locked ? "locked" : "free"}`);
  return [...locks, ...contentsOf(moment)].toSorted();
}

/**
 * Makes the board with a checklist, a note with tasks and a sticky reading `words`, side by side, and
 * locks both lists.
 */
async function makeLockedLists(world: World, words: string): Promise<void> {
  await world.makeBoard("Jobs");
  const place = { y: 0, w: 260, h: 160 };
  const lines = [{ line: 0, list: "check" }, { line: 1, list: "checked" }];
  const text = "Book the hotel\nCall the bank";
  const tasks = "- [ ] Order tiles\n- [x] Measure the wall";
  const blocks = [
    { id: listNamed("checklist"), kind: "textBlock", x: 0, ...place, text, lines },
    { id: listNamed("note"), kind: "note", x: 340, ...place, text: tasks },
    { id: STICKY, kind: "sticky", x: 680, y: 0, w: 200, h: 200, text: words },
  ];
  await world.sets(blocks.map((block) => ({ command: "board.block.add", input: { block } })));
  await world.sets([{ command: "board.block.lock", input: { ids: [...LISTS.values()] } }]);
  await world.keepsBoard();
  await fitToScreen(world.person.page);
}

/**
 * Adds to `steps` everything about pressing a box on a locked list.
 */
export function lockingSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board with a locked checklist, a locked note with tasks and a sticky {string}",
    (world, args) => makeLockedLists(world, textAt(args, 0)),
  );
  steps.defineStep(
    "I select the sticky {string}",
    ({ person: { page } }) => pressBlock(page, STICKY),
  );
  steps.defineStep("I am typing in the sticky {string}", async ({ person: { page } }) => {
    await pressBlock(page, STICKY);
    await page.keyboard.press("Enter");
    await page.locator(`[data-block=${STICKY}] [contenteditable=true]`).waitFor({
      timeout: 15_000,
    });
  });
  steps.defineStep("I am typing in the Find bar", async ({ person: { page } }) => {
    await page.keyboard.press("Control+f");
    await page.locator(".nui-find-bar input:focus").waitFor({ timeout: 15_000 });
    await typeSlowly(page, "hotel");
  });
  steps.defineStep("I press the first box of the locked {word}", async (world, args) => {
    const { page } = world.person;
    const list = listNamed(textAt(args, 0));
    await press(page, page.locator(`[data-block=${list}] [role=checkbox] >> nth=0`));
  });
  steps.defineStep("I press Ctrl+Shift+L", async ({ person: { page } }) => {
    await page.keyboard.press("Control+Shift+L");
  });
  steps.defineStep(
    "the {word} is unlocked, and nothing else on the board has changed",
    async (world, args) => {
      const list = listNamed(textAt(args, 0));
      const { blocks, connectors } = world.keptBoard;
      const wanted = lockedAndHeld({
        blocks: blocks.map((block) => block.id === list ? { ...block, locked: false } : block),
        connectors,
      });
      let seen: readonly string[] = [];
      // The wait running out is no answer: how the board differs is, and the check after it says that.
      const changed = eventually(
        async () => {
          seen = lockedAndHeld(await world.boardNow());
          return seen.join("\n") === wanted.join("\n");
        },
        "the list being unlocked",
        undefined,
        250,
      );
      await Promise.allSettled([changed]);
      assertEquals(seen, wanted);
    },
  );
}
