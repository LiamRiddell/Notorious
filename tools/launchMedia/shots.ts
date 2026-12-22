/**
 * @module
 * The shots of the launch media, each one a script of a person's moves in the real app: the hero
 * video, three short clips and the stills. A video shot records the page from the moment its
 * context opens, so the shot reports when its own part began (`startSeconds`) and the caller cuts
 * the setup away. Every move is made on the page with the pointer and the keyboard, and every
 * change to the board is made by the app's own agent turn, its approval card and its Undo, with
 * the scripted model standing in for a model.
 *
 * ```mermaid
 * flowchart TD
 *   Hero["hero: ask, card, Allow once, frames, Undo, Redo"]
 *   Clip1["clip1: card, Allow once, Show, Undo"]
 *   Clip2["clip2: zoom out, pan, zoom to a frame"]
 *   Clip3["clip3: model menu, one turn"]
 *   Stills["stills: readme, social, og"]
 * ```
 */
import { IOError } from "@notorious/validation/errors";
import { groupingCommands } from "./demoBoard.ts";
import { HERO_BOARD_NAME, PLAN_BOARD_NAME, WALL_BOARD_NAME } from "./demoVault.ts";
import { TIDY_QUESTION } from "./launchBoard.ts";
import { GROUP_QUESTION, THEMES_QUESTION } from "./mediaScript.ts";
import { VIDEO_SHOTS, WINDOW } from "./mediaPlan.ts";
import type { MediaPage } from "./playwrightLoader.ts";
import {
  COMPOSER,
  holdUntil,
  isShowing,
  openBoard,
  type OpenShot,
  openShot,
  prepareChrome,
  press,
  type ShotRun,
  typeSlowly,
  wait,
} from "./shotKit.ts";

/**
 * What a video shot gives back: the raw recording and the second of it where the shot began.
 */
export interface RecordedShot {
  readonly raw: string;
  readonly startSeconds: number;
}

/**
 * The seconds a video shot runs, by its name.
 */
function secondsOf(name: string): number {
  return (VIDEO_SHOTS.find((shot) => shot.name === name)?.seconds ?? 8) * 1000;
}

/**
 * Finishes `shot`'s recording as `name` and answers it with the second its own part began at.
 */
async function recorded(shot: OpenShot, name: string, began: number): Promise<RecordedShot> {
  const raw = await shot.finish(name);
  if (raw === null) throw new IOError({ message: `the recording of ${name} was not kept` });
  return { raw, startSeconds: (began - shot.recordingStartedAt) / 1000 };
}

/**
 * Sends `question` from the composer as a person does: a press on the field, the words, Enter.
 */
export async function ask(page: MediaPage, question: string): Promise<void> {
  await press(page, page.locator(COMPOSER));
  await typeSlowly(page, question);
  await wait(350);
  await page.keyboard.press("Enter");
}

/**
 * Waits for the approval card, giving the reader `readMs` to read it before the next move.
 */
export async function waitForCard(page: MediaPage, readMs: number): Promise<void> {
  await page.getByRole("button", { name: "Allow once", exact: true }).waitFor({
    state: "visible",
    timeout: 30_000,
  });
  await wait(readMs);
}

/**
 * Presses Allow once and waits for the turn to end with its summary line and Undo.
 */
export async function allowAndWait(page: MediaPage): Promise<void> {
  await press(page, page.getByRole("button", { name: "Allow once", exact: true }));
  await page.getByRole("button", { name: "Undo", exact: true }).waitFor({
    state: "visible",
    timeout: 30_000,
  });
}

/**
 * How long the hero waits after the Redo before it clears the selection: long enough for the
 * agent's outlines and the toast to be gone, so the last seconds are the finished board.
 */
export const HERO_SETTLE_MS = 5000;

/**
 * Records the hero: 30 seconds in which the person asks the chat to group the loose ideas, reads
 * the approval card, allows it once, sees the blocks move into three labeled frames, undoes the
 * turn as one step and gives it back with the row's own Redo.
 */
export async function recordHero(run: ShotRun): Promise<RecordedShot> {
  const shot = await openShot(run, { record: true, scale: 1 });
  const page = shot.page;
  await openBoard(page, HERO_BOARD_NAME);
  await prepareChrome(page, true);
  const began = Date.now();
  await holdUntil(began, 2200);
  await ask(page, GROUP_QUESTION);
  await waitForCard(page, 2800);
  await allowAndWait(page);
  await wait(3000);
  await press(page, page.getByRole("button", { name: "Undo", exact: true }));
  // The row offers Redo once the Undo has finished, so the wait ends when the board is loose again,
  // however long the machine took.
  const redo = page.locator("[data-turn-action='redo'] button");
  await redo.waitFor({ state: "visible", timeout: 25_000 });
  await wait(2600);
  // The turn's own Redo gives the turn back: the blocks move into their frames again.
  await press(page, redo);
  // The turn is back when its row offers Undo again; the agent's outlines and the toast then need
  // a few seconds to leave, so the video ends on the finished board and not on a step of the turn.
  await page.getByRole("button", { name: "Undo", exact: true }).waitFor({
    state: "visible",
    timeout: 25_000,
  });
  await wait(HERO_SETTLE_MS);
  // The Redo selects the frames again; Escape and a press on empty board clear them.
  await page.keyboard.press("Escape");
  await page.mouse.click(660, 110);
  await holdUntil(began, secondsOf("hero"));
  return await recorded(shot, "hero", began);
}

/**
 * Records clip 1: the approval card names the change, the summary row names what changed, and Undo
 * takes the whole turn back as one step. The Show button is left out: in the page build it brings
 * no visible ring, so a clip that pressed it would show nothing. The turn is asked before the clip begins, so the clip
 * opens on the card.
 */
export async function recordClip1(run: ShotRun): Promise<RecordedShot> {
  const shot = await openShot(run, { record: true, scale: 1 });
  const page = shot.page;
  await openBoard(page, HERO_BOARD_NAME);
  await prepareChrome(page, true);
  await ask(page, GROUP_QUESTION);
  await page.getByRole("button", { name: "Allow once", exact: true }).waitFor({ state: "visible" });
  const began = Date.now();
  await holdUntil(began, 400);
  await allowAndWait(page);
  // The summary row names the change; it is read before Undo takes the turn back as one step.
  await wait(1100);
  await press(page, page.getByRole("button", { name: "Undo", exact: true }));
  await holdUntil(began, secondsOf("clip1"));
  return await recorded(shot, "clip1", began);
}

/**
 * Hides the zoom card, which shows a percentage, so a clip shows no numbers.
 */
export async function hideZoomNumbers(page: MediaPage): Promise<void> {
  await page.addStyleTag({
    content:
      '[aria-label="Zoom out"]{visibility:hidden!important} [aria-label="Zoom in"]{visibility:hidden!important}',
  });
  await page.evaluate(
    `(() => { const out = document.querySelector('[aria-label="Zoom out"]'); const card = out && out.parentElement; if (card) card.style.visibility = "hidden"; return true; })()`,
  );
}

/**
 * Reads the zoom card's percentage, which sits between the Zoom out and Zoom in buttons.
 */
async function readZoomPercent(page: MediaPage): Promise<number> {
  return await page.evaluate<number>(
    `(() => { const out = document.querySelector('[aria-label="Zoom out"]'); const text = out && out.parentElement ? out.parentElement.textContent : ""; const match = /(\\d+)%/.exec(text || ""); return match ? Number(match[1]) : 100; })()`,
  );
}

/**
 * Zooms out about the middle of the board with the wheel, a notch at a time, until the zoom card
 * reads `percent` or less. The wheel gives any zoom, where the card's buttons jump between presets.
 */
async function zoomDownTo(page: MediaPage, percent: number): Promise<void> {
  await page.mouse.move(700, 500);
  await page.keyboard.down("Control");
  for (let notch = 0; notch < 60 && (await readZoomPercent(page)) > percent; notch++) {
    await page.mouse.wheel(0, 8);
    await wait(40);
  }
  await page.keyboard.up("Control");
  await wait(500);
}

/**
 * Pans the board by wheel events: `steps` of (`deltaX`, `deltaY`), one every frame.
 */
async function panBy(
  page: MediaPage,
  steps: number,
  deltaX: number,
  deltaY: number,
): Promise<void> {
  for (let index = 0; index < steps; index++) {
    await page.mouse.wheel(deltaX, deltaY);
    await wait(16);
  }
}

/**
 * Zooms about the point `at` with the wheel, a notch a frame, until the zoom card reads `percent`
 * (give or take a few hundredths), so a clip's camera lands where the script says whatever the
 * board's size. The card may be hidden; its text is still read.
 */
async function zoomTo(
  page: MediaPage,
  at: { readonly x: number; readonly y: number },
  percent: number,
  step = 14,
): Promise<void> {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down("Control");
  for (let notch = 0; notch < 200; notch++) {
    const current = await readZoomPercent(page);
    if (Math.abs(current - percent) <= Math.max(1, percent * 0.05)) break;
    await page.mouse.wheel(0, current > percent ? step : -step);
    await wait(12);
  }
  await page.keyboard.up("Control");
}

/**
 * Moves the camera along clip 2's path without a pause: close on the first cluster, out to the whole
 * board, across half of it and in on the middle.
 */
async function flyOver(
  page: MediaPage,
  overview: number,
  corner: { readonly x: number; readonly y: number },
  center: { readonly x: number; readonly y: number },
): Promise<void> {
  await zoomTo(page, corner, 55);
  await zoomTo(page, corner, overview);
  await zoomTo(page, { x: 1000, y: 500 }, overview * 2, 6);
  await panBy(page, 45, -24, 6);
  await zoomTo(page, center, 55, 6);
}

/**
 * Records clip 2: over the large board (370 blocks in ten framed clusters) the camera starts close
 * on one cluster, zooms out to the whole board, pans across half of it and zooms in on a cluster.
 * No number is shown. The wheel moves the camera and the zoom card is read, not drawn.
 */
export async function recordClip2(run: ShotRun): Promise<RecordedShot> {
  const shot = await openShot(run, { record: true, scale: 1 });
  const page = shot.page;
  await openBoard(page, WALL_BOARD_NAME);
  await prepareChrome(page, false);
  await hideZoomNumbers(page);
  const overview = await readZoomPercent(page);
  const corner = { x: 360, y: 300 };
  const center = { x: WINDOW.width / 2, y: WINDOW.height / 2 };
  // The camera flies the path once before the clip, so the board has drawn what the clip passes over
  // and the clip shows no block still arriving.
  await flyOver(page, overview, corner, center);
  // The fit button is hidden with the zoom card, so it is pressed through the page.
  await page.evaluate("document.querySelector('[aria-label=\"Fit to screen\"]')?.click()");
  await wait(900);
  await zoomTo(page, corner, 55);
  await wait(1500);
  const began = Date.now();
  await holdUntil(began, 600);
  await zoomTo(page, corner, overview);
  await holdUntil(began, 3000);
  // Zooming in is slower than zooming out and rests before the pan, so the board draws as it goes.
  await zoomTo(page, { x: 1000, y: 500 }, overview * 2, 6);
  await wait(500);
  await panBy(page, 40, -24, 6);
  await holdUntil(began, 6000);
  await zoomTo(page, center, 55, 6);
  await holdUntil(began, secondsOf("clip2"));
  return await recorded(shot, "clip2", began);
}

/**
 * Records clip 3: on Home the chat's model menu opens and lists the models, then the Roadmap ideas
 * board opens and one turn is sent and answered. The menu is read on Home, where the page reaches
 * the core by the window's own port. The model is the scripted demo model and is named so.
 */
export async function recordClip3(run: ShotRun): Promise<RecordedShot> {
  const shot = await openShot(run, { record: true, scale: 1 });
  const page = shot.page;
  await shot.bridge.boardRun(shot.demo.heroBoard, groupingCommands());
  await page.getByText(HERO_BOARD_NAME, { exact: true }).first().waitFor({ state: "visible" });
  await wait(900);
  await page.keyboard.press("Control+j");
  await wait(700);
  const dock = page.getByRole("button", { name: "Dock to the side" });
  if (await isShowing(dock)) await dock.first().click();
  await wait(1000);
  await page.mouse.move(700, 500);
  const began = Date.now();
  await holdUntil(began, 400);
  await press(page, page.getByRole("button", { name: /^Model:/ }));
  await holdUntil(began, 1500);
  await page.keyboard.press("Escape");
  await wait(300);
  await openBoard(page, HERO_BOARD_NAME);
  await ask(page, THEMES_QUESTION);
  await holdUntil(began, secondsOf("clip3"));
  return await recorded(shot, "clip3", began);
}

/**
 * Takes the stills' screenshot: the rich launch board fitted to the window, with the chat docked at
 * the side and the approval card of a turn waiting for the person's answer, at twice the pixel
 * density, saved at `path`. Nothing is answered, so no toast and no undone state is in the picture.
 */
export async function shootStill(run: ShotRun, path: string): Promise<void> {
  const shot = await openShot(run, { record: false, scale: 2 });
  const page = shot.page;
  await openBoard(page, PLAN_BOARD_NAME);
  await prepareChrome(page, true);
  // One step back from the fit leaves room for the corner cards, and a nudge lifts the board clear
  // of the minimap.
  await zoomDownTo(page, 66);
  await page.mouse.move(700, 500);
  await panBy(page, 6, 0, 18);
  await wait(900);
  await page.mouse.move(1400, 500);
  await ask(page, TIDY_QUESTION);
  await waitForCard(page, 1500);
  await page.evaluate("document.getElementById('media-pointer')?.remove()");
  await page.screenshot({ path, animations: "disabled" });
  await shot.finish("still");
}
