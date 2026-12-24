/**
 * @module
 * The boards the scenarios about looking back and about copying start from (#3999), and how a person
 * points at what is on them. The rich board is the one the launch pictures are taken of: a frame of
 * stickies, a note, a link, a picture and shapes joined by lines. A bold sticky with a link and a
 * checklist are added to it, since a note keeps its formatting in its words and the others have none.
 */
import type { CommandCall } from "@notorious/protocol";
import { boxOfBlock } from "../../tools/launchMedia/featureKit.ts";
import { landscapeSvg, launchBoardCommands } from "../../tools/launchMedia/launchBoard.ts";
import { type MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { isShowing, press, wait } from "../../tools/launchMedia/shotKit.ts";
import type { World } from "../runner/world.ts";

/**
 * The rich board's picture.
 */
export const PICTURE = "launch-photo";

/**
 * The rich board's sticky "Draft the FAQ".
 */
export const FAQ = "launch-faq";

/**
 * The bold sticky, clear of everything else on the board.
 */
export const BOLD_STICKY = "stage-bold";

/**
 * Where the link in the bold sticky goes.
 */
export const LINKED = "https://example.com/anna";

/**
 * The checklist, clear of everything else on the board.
 */
export const CHECKLIST = "stage-list";

/**
 * The bold sticky and the checklist, plain as they are made.
 */
const PLAIN_TEXT: readonly CommandCall[] = [
  {
    command: "board.block.add",
    input: {
      block: {
        id: BOLD_STICKY,
        kind: "sticky",
        x: 1300,
        y: 40,
        w: 200,
        h: 200,
        text: "Ring Anna first",
      },
    },
  },
  {
    command: "board.block.add",
    input: {
      block: {
        id: CHECKLIST,
        kind: "textBlock",
        x: 1300,
        y: 300,
        w: 260,
        h: 110,
        text: "Book the hotel\nCall the bank\nPay the deposit",
      },
    },
  },
];

/**
 * What a person's Ctrl+B, Ctrl+K, Checklist button and press on the first box run.
 */
const FORMATTING: readonly CommandCall[] = [
  {
    command: "board.text.format",
    input: { id: BOLD_STICKY, from: 0, to: 15, mark: "bold", value: true },
  },
  {
    command: "board.text.format",
    input: { id: BOLD_STICKY, from: 5, to: 9, mark: "link", value: LINKED },
  },
  { command: "board.text.list", input: { id: CHECKLIST, from: 0, to: 43, list: "check" } },
  { command: "board.text.list", input: { id: CHECKLIST, from: 0, to: 0, list: "checked" } },
];

/**
 * Makes the rich board, with its picture stored in the vault.
 */
export async function makeRichBoard(world: World): Promise<void> {
  await world.makeBoard("Launch plan");
  const picture = await world.storesPicture(new TextEncoder().encode(landscapeSvg()));
  await world.sets(launchBoardCommands(picture));
}

/**
 * Adds the bold sticky and the checklist, formatted in a change after the one that made them, as a
 * person does it.
 */
export async function addFormattedText(world: World): Promise<void> {
  await world.sets(PLAIN_TEXT);
  await world.sets(FORMATTING);
}

/**
 * Fits the board to the window with its own button, the hint about scrolling put away first, and waits
 * until the view is still.
 */
export async function fitToScreen(page: MediaPage): Promise<void> {
  const hint = page.getByRole("button", { name: "Dismiss", exact: true });
  if (await isShowing(hint)) await press(page, hint.first());
  await press(page, page.getByRole("button", { name: "Fit to screen", exact: true }));
  await wait(1200);
}

/**
 * Presses the middle of the block `id` with the mouse.
 */
export async function pressBlock(
  page: MediaPage,
  id: string,
  button: "left" | "right" = "left",
): Promise<void> {
  const box = await boxOfBlock(page, id);
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(middle.x, middle.y, { steps: 10 });
  await page.mouse.click(middle.x, middle.y, { button, delay: 70 });
  await wait(400);
}

/**
 * Selects the blocks `ids`, the first with a press and the others with Shift held.
 */
export async function selectBlocks(page: MediaPage, ids: readonly string[]): Promise<void> {
  for (const [at, id] of ids.entries()) {
    if (at > 0) await page.keyboard.down("Shift");
    await pressBlock(page, id);
    if (at > 0) await page.keyboard.up("Shift");
  }
}
