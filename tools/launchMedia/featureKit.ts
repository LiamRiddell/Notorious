/**
 * @module
 * What the feature loops share: opening a shot on a board (or on Home) at twice the pixel density
 * with the feature boards made, finding a block by its words, dragging the way a hand does, and
 * dropping a picture or pasting a link the way the page receives them.
 */
import { join } from "@std/path";
import { checkJson, fieldsOf, number } from "@notorious/validation";
import { IOError } from "@notorious/validation/errors";
import { type CapturedFrame, type Screencast, startScreencast } from "./screencast.ts";
import { cropOf, type FeatureClip, type FeatureName } from "./featurePlan.ts";
import { seedFeatureBoards } from "./featureBoards.ts";
import type { MediaLocator, MediaPage } from "./playwrightLoader.ts";
import {
  openBoard,
  type OpenShot,
  openShot,
  prepareChrome,
  type ShotRun,
  type Viewport,
  wait,
} from "./shotKit.ts";
import { isShowing } from "./shotKit.ts";

/**
 * A point on the page, in CSS pixels.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * A feature loop that is open and ready: the shot and its page.
 */
export interface FeatureShot {
  readonly shot: OpenShot;
  readonly page: MediaPage;
}

/**
 * Opens a loop's shot at twice the pixel density, recording at twice the window's pixels, on the
 * board `board` (or on Home when it is null), with the chat docked when `chat` is true. A loop whose
 * area in use is small gives a `viewport`, a window of that size, so its whole picture is the part
 * in use and the app's text stays large in a small panel.
 */
export async function startFeature(
  run: ShotRun,
  options: {
    readonly board: string | null;
    readonly chat: boolean;
    readonly viewport?: Viewport;
  },
): Promise<FeatureShot> {
  const shot = await openShot(run, {
    record: false,
    scale: 2,
    seed: seedFeatureBoards,
    ...(options.viewport === undefined ? {} : { viewport: options.viewport }),
  });
  const page = shot.page;
  if (options.board !== null) {
    await openBoard(page, options.board);
    await prepareChrome(page, options.chat, options.viewport);
  } else if (options.chat) {
    await dockChatOnHome(page);
  }
  return { shot, page };
}

/**
 * Opens the chat on Home and docks it at the side, where the model menu reads its lists.
 */
export async function dockChatOnHome(page: MediaPage): Promise<void> {
  await page.getByText("Recent boards", { exact: false }).first().waitFor({ state: "visible" });
  await wait(900);
  await page.keyboard.press("Control+j");
  await wait(700);
  const dock = page.getByRole("button", { name: "Dock to the side" });
  if (await isShowing(dock)) await dock.first().click();
  await wait(1000);
  await page.mouse.move(700, 500);
}

/**
 * The middle of the element `target` matches, or an `IOError` when it is not on the page.
 */
export async function centerOf(target: MediaLocator): Promise<Point> {
  await target.first().waitFor({ state: "visible", timeout: 15_000 });
  const box = await target.first().boundingBox();
  if (box === null) throw new IOError({ message: "the element to point at has no place" });
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const WORDS_BOX = fieldsOf({
  x: number({ min: -100_000, max: 100_000 }),
  y: number({ min: -100_000, max: 100_000 }),
  width: number({ min: 0, max: 100_000 }),
  height: number({ min: 0, max: 100_000 }),
});

/**
 * A box on the page, in CSS pixels.
 */
export interface PageBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Runs `script` (which answers a box as JSON or the empty string) until it answers a box, for up
 * to fifteen seconds, and throws an `IOError` naming `what` when none comes.
 */
async function waitForBox(page: MediaPage, script: string, what: string): Promise<PageBox> {
  for (let attempt = 0; attempt < 60; attempt++) {
    const answer = await page.evaluate<string>(script);
    if (answer !== "") {
      const parsed = checkJson(WORDS_BOX, answer, "box on the page");
      if (parsed.ok) return parsed.value;
    }
    await wait(250);
  }
  throw new IOError({ message: `${what} is not on the page` });
}

/**
 * The box of the first visible element that shows exactly `words`, waiting for it to appear.
 * Some words are on the page twice, once hidden, so the first match is not always the one to use.
 */
export function boxOfWords(page: MediaPage, words: string): Promise<PageBox> {
  return waitForBox(
    page,
    `(() => {
    const found = [...document.querySelectorAll("*")].filter((each) =>
      each.children.length === 0 && each.textContent.trim() === ${JSON.stringify(words)}
    ).map((each) => each.getBoundingClientRect()).find((box) => box.width > 0 && box.height > 0);
    return found ? JSON.stringify({x: found.x, y: found.y, width: found.width, height: found.height}) : "";
  })()`,
    "the words to point at",
  );
}

/**
 * The box of the block with the id `id`, waiting for it to appear.
 */
export function boxOfBlock(page: MediaPage, id: string): Promise<PageBox> {
  return waitForBox(
    page,
    `(() => {
    const found = document.querySelector('[data-block="' + CSS.escape(${
      JSON.stringify(id)
    }) + '"]')?.getBoundingClientRect();
    return found && found.width > 0 ? JSON.stringify({x: found.x, y: found.y, width: found.width, height: found.height}) : "";
  })()`,
    "the block to point at",
  );
}

/**
 * Drags from `from` to `to` with the mouse, as a hand does: it travels to the start, presses,
 * moves in small steps and lets go.
 */
export async function dragBetween(page: MediaPage, from: Point, to: Point): Promise<void> {
  await page.mouse.move(from.x, from.y, { steps: 24 });
  await wait(180);
  await page.mouse.down();
  await wait(120);
  await page.mouse.move(to.x, to.y, { steps: 40 });
  await wait(160);
  await page.mouse.up();
  await wait(260);
}

/**
 * A picture the page can be given as a file: a small landscape drawn on a canvas and handed over
 * as a PNG, named `name`, as a script that runs in the page.
 */
function pictureScript(name: string): string {
  return `(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 520; canvas.height = 347;
    const context = canvas.getContext("2d");
    context.scale(520 / 1200, 520 / 1200);
    const sky = context.createLinearGradient(0, 0, 0, 800);
    sky.addColorStop(0, "#7fb4e6"); sky.addColorStop(0.6, "#cfe3f3"); sky.addColorStop(1, "#fbe3c8");
    context.fillStyle = sky; context.fillRect(0, 0, 1200, 800);
    context.fillStyle = "#fff3cf"; context.beginPath(); context.arc(880, 260, 70, 0, 7); context.fill();
    context.fillStyle = "#9db7cf"; context.beginPath(); context.moveTo(0, 520);
    for (const [x, y] of [[180,380],[330,460],[520,300],[720,470],[900,380],[1100,480],[1200,430]]) context.lineTo(x, y);
    context.lineTo(1200, 620); context.lineTo(0, 620); context.fill();
    context.fillStyle = "#3f6f5f"; context.beginPath(); context.moveTo(0, 620);
    for (const [x, y] of [[260,520],[480,600],[720,500],[980,620],[1200,540]]) context.lineTo(x, y);
    context.lineTo(1200, 680); context.lineTo(0, 680); context.fill();
    context.fillStyle = "#6f9fc0"; context.fillRect(0, 660, 1200, 140);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    return new File([blob], ${JSON.stringify(name)}, { type: "image/png" });
  })()`;
}

/**
 * Pastes the text `words` into the page as a person's paste does: a paste event on the focused
 * element carrying the text.
 */
export async function pasteText(page: MediaPage, words: string): Promise<void> {
  await page.evaluate(`(() => {
    const data = new DataTransfer();
    data.setData("text/plain", ${JSON.stringify(words)});
    const target = document.activeElement || document.body;
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    return true;
  })()`);
}

/**
 * Drops a picture named `name` at `at`, as the browser delivers a file dragged from the desktop:
 * drag enter, drag over and drop events on the element under the point.
 */
export async function dropPicture(page: MediaPage, at: Point, name: string): Promise<void> {
  await page.evaluate(`(async () => {
    const file = await ${pictureScript(name)};
    const data = new DataTransfer();
    data.items.add(file);
    const target = document.elementFromPoint(${at.x}, ${at.y}) || document.body;
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, {
        dataTransfer: data, clientX: ${at.x}, clientY: ${at.y}, bubbles: true, cancelable: true,
      }));
    }
    return true;
  })()`);
}

/**
 * The clip's length in milliseconds.
 */
export function lengthOf(clip: FeatureClip): number {
  return clip.seconds * 1000;
}

/**
 * A loop's recording: the frames of its screencast and the moment, in milliseconds since 1970, its
 * clip begins at.
 */
export interface FeatureRecording {
  readonly frames: readonly CapturedFrame[];
  readonly startMs: number;
}

/**
 * Starts the screencast of a loop, saving its frames under the run's raw folder, and nudges the
 * pointer a pixel so the page paints once and the cast has a first frame.
 */
export async function beginCapture(
  feature: FeatureShot,
  run: ShotRun,
  name: FeatureName,
): Promise<Screencast> {
  const folder = join(run.videoFolder, `frames-${Date.now()}`);
  const cast = await startScreencast(await feature.shot.devtools(), folder, cropOf(name));
  await feature.page.mouse.move(701, 500);
  await wait(150);
  await feature.page.mouse.move(700, 500);
  return cast;
}

/**
 * Ends a loop: stops the cast, closes the page and answers the recording.
 */
export async function finishFeature(
  feature: FeatureShot,
  cast: Screencast,
  began: number,
): Promise<FeatureRecording> {
  const frames = await cast.stop();
  await feature.shot.finish("feature");
  return { frames, startMs: began };
}
