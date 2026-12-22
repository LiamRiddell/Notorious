/**
 * @module
 * The feature loops that run through the agent chat: asking, reviewing, undoing, choosing a model
 * and an agent at work beside a person's own selection. Each opens a fresh demo vault, does what
 * the loop does before its clip begins where that is not the point, and records only the clip.
 */
import { IOError } from "@notorious/validation/errors";
import { GROUP_QUESTION } from "./mediaScript.ts";
import { HERO_BOARD_NAME } from "./demoVault.ts";
import { LINE_UP_QUESTION, lineUpSetupCommands } from "./featureBoards.ts";
import {
  beginCapture,
  centerOf,
  type FeatureRecording,
  finishFeature,
  startFeature,
} from "./featureKit.ts";
import { FEATURE_CLIPS, viewportOf } from "./featurePlan.ts";
import type { MediaPage } from "./playwrightLoader.ts";
import { allowAndWait, ask, waitForCard } from "./shots.ts";
import { holdUntil, press, type ShotRun, wait } from "./shotKit.ts";

/**
 * How long the named loop runs, in milliseconds.
 */
function lengthMs(name: string): number {
  return (FEATURE_CLIPS.find((clip) => clip.name === name)?.seconds ?? 6) * 1000;
}

/**
 * Asks the grouping question and waits for the approval card, before a clip begins.
 */
async function askAndReachCard(page: MediaPage, question: string): Promise<void> {
  await ask(page, question);
  await waitForCard(page, 0);
}

/**
 * Loop 1, ask: the person types a request into the chat composer and sends it, and the agent's
 * steps appear, up to the card that asks to change the board.
 */
export async function recordAsk(run: ShotRun): Promise<FeatureRecording> {
  const feature = await startFeature(run, { board: HERO_BOARD_NAME, chat: true });
  const page = feature.page;
  const cast = await beginCapture(feature, run, "ask");
  const began = Date.now();
  await holdUntil(began, 600);
  await ask(page, GROUP_QUESTION);
  await waitForCard(page, 1400);
  await holdUntil(began, lengthMs("ask"));
  return await finishFeature(feature, cast, began);
}

/**
 * Loop 2, review: the approval card is there, Allow once is pressed and the blocks move into
 * their frames.
 */
export async function recordReview(run: ShotRun): Promise<FeatureRecording> {
  const feature = await startFeature(run, { board: HERO_BOARD_NAME, chat: true });
  const page = feature.page;
  await askAndReachCard(page, GROUP_QUESTION);
  const cast = await beginCapture(feature, run, "review");
  const began = Date.now();
  await holdUntil(began, 900);
  await allowAndWait(page);
  await wait(1200);
  await holdUntil(began, lengthMs("review"));
  return await finishFeature(feature, cast, began);
}

/**
 * Loop 3, undo: after a turn has grouped the ideas, Undo on the turn's summary row takes the whole
 * turn back as one step, the blocks go loose again and the row offers Redo.
 */
export async function recordUndo(run: ShotRun): Promise<FeatureRecording> {
  const feature = await startFeature(run, { board: HERO_BOARD_NAME, chat: true });
  const page = feature.page;
  await askAndReachCard(page, GROUP_QUESTION);
  await allowAndWait(page);
  await wait(1800);
  await page.mouse.move(700, 900);
  const cast = await beginCapture(feature, run, "undo");
  const began = Date.now();
  await holdUntil(began, 1100);
  await press(page, page.getByRole("button", { name: "Undo", exact: true }));
  // The row offers Redo once the Undo has finished.
  await page.locator("[data-turn-action='redo'] button").waitFor({
    state: "visible",
    timeout: 25_000,
  });
  await page.mouse.move(700, 880, { steps: 20 });
  await holdUntil(began, lengthMs("undo"));
  return await finishFeature(feature, cast, began);
}

/**
 * Loop 8, model: on Home with the chat at the side, the model menu opens and a local model is
 * chosen, and the chip names it.
 */
export async function recordModel(run: ShotRun): Promise<FeatureRecording> {
  const feature = await startFeature(run, { board: null, chat: true });
  const page = feature.page;
  const cast = await beginCapture(feature, run, "model");
  const began = Date.now();
  await holdUntil(began, 700);
  await press(page, page.getByRole("button", { name: /^Model:/ }));
  await holdUntil(began, 1900);
  await press(page, page.getByText("scripted-demo-fast", { exact: true }));
  await wait(500);
  await page.mouse.move(1100, 700, { steps: 24 });
  await holdUntil(began, lengthMs("model"));
  return await finishFeature(feature, cast, began);
}

/**
 * Loop 10, cursors: the agent works through six stickies, its tag moving from block to block, while
 * the person selects two stickies of their own. The board is cut down to eight stickies in a tight
 * grid and the window is a small one with the chat at the side, so the clip keeps the board's part.
 */
export async function recordCursors(run: ShotRun): Promise<FeatureRecording> {
  const viewport = viewportOf("cursors");
  const feature = await startFeature(run, {
    board: HERO_BOARD_NAME,
    chat: true,
    ...(viewport === undefined ? {} : { viewport }),
  });
  const page = feature.page;
  // The board is set in its tight grid and fitted again, before anything is asked.
  const setup = await feature.shot.bridge.boardRun(
    feature.shot.demo.heroBoard,
    lineUpSetupCommands(),
  );
  if (JSON.stringify(setup).includes('"ok":false')) {
    throw new IOError({ message: "the cursors board could not be set in its grid" });
  }
  await wait(600);
  await page.evaluate("document.querySelector('[aria-label=\"Fit to screen\"]')?.click()");
  await wait(1200);
  await askAndReachCard(page, LINE_UP_QUESTION);
  const cast = await beginCapture(feature, run, "cursors");
  const began = Date.now();
  await holdUntil(began, 600);
  await press(page, page.getByRole("button", { name: "Allow once", exact: true }));
  await wait(1100);
  await press(page, page.getByText("Import from Markdown", { exact: true }));
  await wait(900);
  const later = await centerOf(page.getByText("Read only share link", { exact: true }));
  await page.mouse.move(later.x, later.y, { steps: 26 });
  await page.mouse.down();
  await wait(70);
  await page.mouse.up();
  await holdUntil(began, lengthMs("cursors"));
  return await finishFeature(feature, cast, began);
}
