/**
 * @module
 * The steps about a board as it was (#3999): choosing an earlier version in History, copying blocks out
 * of it, pressing the boxes in it and going back to now. They are done with the pointer and the
 * keyboard on the page, and what is there afterwards is compared field for field with what the board
 * held.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { type MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { press, wait } from "../../tools/launchMedia/shotKit.ts";
import { contentsOf, difference } from "../runner/boardContents.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import { firstSeen } from "../runner/watch.ts";
import type { World } from "../runner/world.ts";
import { blocksOf, boardHolds, picturesShow } from "./copying.ts";
import { chooseHistory } from "./history.ts";
import {
  addFormattedText,
  BOLD_STICKY,
  CHECKLIST,
  FAQ,
  fitToScreen,
  LINKED,
  makeRichBoard,
  PICTURE,
  pressBlock,
  selectBlocks,
} from "../runner/richBoard.ts";

/**
 * The note with tasks beside the checklist.
 */
const TASK_NOTE = "stage-note";

/**
 * Opens History from the board menu, chooses the change before the newest, and fits the board as it
 * was then to the window.
 */
async function lookBack({ person: { page } }: World): Promise<void> {
  await chooseHistory(page);
  await press(page, page.locator("[data-board-side-panel] [role=option] >> nth=1"));
  await page.locator("[data-past-banner]").waitFor({ timeout: 15_000 });
  await wait(1200);
  await fitToScreen(page);
}

/**
 * Presses Back to now and waits until the board is the one of now.
 */
async function backToNow(page: MediaPage): Promise<void> {
  await press(page, page.getByRole("button", { name: "Back to now", exact: true }));
  await page.locator("[data-past-banner]").waitFor({ state: "hidden", timeout: 15_000 });
}

/**
 * Goes back to now and pastes, with no press on the board between, as someone in a hurry does.
 */
async function pasteInNow(page: MediaPage): Promise<void> {
  await backToNow(page);
  await wait(600);
  await page.keyboard.press("Control+v");
}

/**
 * How the bold sticky and the checklist are drawn: whether every word of the sticky is bold, where
 * its link goes, and which boxes of the list are ticked.
 */
function formattedAsDrawn(page: MediaPage): Promise<string> {
  return page.evaluate<string>(
    `(() => {
    const block = (id) => document.querySelector("[data-block='" + id + "']");
    const words = [...(block(${JSON.stringify(BOLD_STICKY)})?.querySelectorAll("span") ?? [])];
    const bold = words.length > 0 && words.every((word) => getComputedStyle(word).fontWeight >= 600);
    const link = words.find((word) => word.dataset.link !== undefined);
    const boxes = block(${JSON.stringify(CHECKLIST)})?.querySelectorAll("[role=checkbox]") ?? [];
    return [
      bold ? "bold" : "not bold",
      (link?.textContent ?? "nothing") + " links to " + (link?.dataset.link ?? "nowhere"),
      [...boxes].map((box) => box.getAttribute("aria-checked") === "true" ? "ticked" : "open")
        .join(" ") || "no boxes",
    ].join(", ");
  })()`,
  );
}

/**
 * Adds to `steps` what is on the board before it is deleted, and what a person copies out of History.
 */
function deletedSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board with a frame of stickies, a note, a link, a picture and shapes joined by lines",
    makeRichBoard,
  );
  steps.defineStep(
    "a bold sticky with a link on one of its words, and a checklist with its first line ticked",
    addFormattedText,
  );
  // Deleted with the keyboard, with a press first so the board has it.
  steps.defineStep("I deleted everything on it", async (world) => {
    const { page } = world.person;
    await world.keepsBoard();
    await fitToScreen(page);
    await pressBlock(page, FAQ);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Delete");
    await boardHolds(world, { blocks: [], connectors: [] }, "anywhere");
  });
  steps.defineStep("I closed Notorious and opened it again", (world) => world.restartCore());
  steps.defineStep(
    "I choose History in the board menu, then the change before I deleted it all",
    lookBack,
  );
  steps.defineStep(
    "I select everything, copy it, press Back to now and paste",
    async ({ person: { page } }) => {
      await pressBlock(page, FAQ);
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Control+c");
      await pasteInNow(page);
    },
  );
  steps.defineStep(
    "the board holds everything it held, with its words, its picture and its lines",
    async (world) => {
      await boardHolds(world, world.keptBoard, "in place");
      await picturesShow(world, 1);
    },
  );
  steps.defineStep(
    "I select the sticky and the checklist, copy them, press Back to now and paste",
    async ({ person: { page } }) => {
      await selectBlocks(page, [BOLD_STICKY, CHECKLIST]);
      await page.keyboard.press("Control+c");
      await pasteInNow(page);
    },
  );
  steps.defineStep(
    "I right click the picture, choose Copy, press Back to now and paste",
    async ({ person: { page } }) => {
      await pressBlock(page, PICTURE, "right");
      await press(page, page.locator("[role=menuitem]:has(.nui-menu__text:text-is('Copy'))"));
      await wait(400);
      await pasteInNow(page);
    },
  );
}

/**
 * Adds to `steps` how formatted text and a picture read, in an earlier version and once pasted.
 */
function cameBackSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "the sticky is bold with its link, and the checklist has its boxes and its tick",
    async (world) => {
      const drawn = await formattedAsDrawn(world.person.page);
      assertEquals(drawn, `bold, Anna links to ${LINKED}, ticked open open`);
    },
  );
  steps.defineStep(
    "the board holds the sticky, bold and with the same link, and the checklist with the same tick",
    async (world) => {
      const both = blocksOf(world.keptBoard, [BOLD_STICKY, CHECKLIST]);
      // What was kept has the formatting, so a board that lost it can't match a board that never had it.
      assert(both.blocks.every((block) => (block.marks ?? block.lines ?? []).length > 0));
      await boardHolds(world, both, "anywhere");
    },
  );
  steps.defineStep("the board holds the picture and nothing else", async (world) => {
    await boardHolds(world, blocksOf(world.keptBoard, [PICTURE]), "anywhere");
    await picturesShow(world, 1);
  });
}

/**
 * Everything the board says in its messages and over an earlier version, as it reads: a message of two
 * sentences has each on a line of its own.
 */
const SAID = "[...document.querySelectorAll('[role=status], [role=alert], [data-past-banner]')]" +
  ".map((each) => each.innerText).join(' ').split(/\\s+/).join(' ')";

/**
 * How long the board has to say something. The two seconds of `WATCH_MS` are for what must not come,
 * and these words must. The core refuses a press on a locked list before the board can say so, which
 * on a busy computer has taken longer than that (#4493).
 */
const SAYS_WITHIN_MS = 15_000;

/**
 * Adds to `steps` the lists whose boxes are pressed in an earlier version.
 */
function taskSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board with a checklist, its first task ticked, and a note with tasks",
    async (world) => {
      await world.makeBoard("Jobs");
      const list = {
        id: CHECKLIST,
        kind: "textBlock",
        x: 0,
        y: 0,
        w: 260,
        h: 110,
        text: "Book the hotel\nCall the bank",
        lines: [{ line: 0, list: "checked" }, { line: 1, list: "check" }],
      };
      const text = "- [ ] Order tiles\n- [x] Measure the wall";
      const note = { id: TASK_NOTE, kind: "note", x: 400, y: 0, w: 320, h: 160, text };
      const blocks = [list, note];
      await world.sets(
        blocks.map((block) => ({ command: "board.block.add", input: { block } })),
      );
    },
  );
  // The lines under a new one move down, so the number of an old line is another task's now.
  steps.defineStep("I put a new task at the top of each since", async (world) => {
    const lines = [{ line: 1, list: "checked" }];
    const top = { id: CHECKLIST, at: 0, text: "Pack the bags\n", marks: [], lines };
    await world.sets([
      { command: "board.text.insert", input: top },
      { command: "board.text.insert", input: { id: TASK_NOTE, at: 0, text: "- [ ] Find a saw\n" } },
    ]);
    await world.keepsBoard();
  });
}

/**
 * Adds to `steps` the presses on boxes in an earlier version, and what came of them.
 */
function pressedSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "I choose History in the board menu, then the change before I added the new tasks",
    lookBack,
  );
  // The first box of each is another task's on the board as it is now, so a press that got through shows.
  steps.defineStep(
    "I press the first box of the checklist and the first box of the note",
    async ({ person: { page } }) => {
      for (const block of [CHECKLIST, TASK_NOTE]) {
        await press(page, page.locator(`[data-block=${block}] [role=checkbox] >> nth=0`));
      }
    },
  );
  steps.defineStep("the board says {string}", async ({ person: { page } }, args) => {
    const words = textAt(args, 0);
    // A message goes by itself after some seconds, so a wrong one is kept for what the failure says.
    const heard = new Set<string>();
    const said = await firstSeen(async () => {
      const all = await page.evaluate<string>(SAID);
      heard.add(all);
      return all.includes(words) ? all : null;
    }, SAYS_WITHIN_MS);
    assertStringIncludes(said ?? [...heard].join("\n"), words);
  });
  steps.defineStep("I press Back to now", (world) => backToNow(world.person.page));
  steps.defineStep("the board holds the same tasks, ticked as I left them", async (world) => {
    const wanted = contentsOf(world.keptBoard);
    const changed = await firstSeen(async () =>
      difference(wanted, contentsOf(await world.boardNow()))
    );
    assertEquals(changed, null, "a press in the earlier version changed the board");
  });
}

/**
 * Adds to `steps` everything about looking back at a board.
 */
export function lookingBackSteps(steps: StepTable<World>): void {
  deletedSteps(steps);
  cameBackSteps(steps);
  taskSteps(steps);
  pressedSteps(steps);
}
