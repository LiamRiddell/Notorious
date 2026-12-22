/**
 * @module
 * The feature loops that work on the board itself: stickies made and dragged into a frame, two
 * shapes joined by a connector that follows a move, a link pasted and a picture dropped, a zoom
 * from the whole board into a frame and back, and the export of a board.
 */
import {
  FLOW_BOARD_NAME,
  FLOW_FIRST_ID,
  FLOW_SECOND_ID,
  READING_BOARD_NAME,
  SPRINT_BOARD_NAME,
  SPRINT_FRAME_ID,
  ZOOM_BOARD_NAME,
} from "./featureBoards.ts";
import {
  beginCapture,
  boxOfBlock,
  boxOfWords,
  dragBetween,
  dropPicture,
  type FeatureRecording,
  finishFeature,
  lengthOf,
  type PageBox,
  pasteText,
  type Point,
  startFeature,
} from "./featureKit.ts";
import { FEATURE_CLIPS, viewportOf } from "./featurePlan.ts";
import { setNeutralDestination } from "./neutralExport.ts";
import type { MediaPage } from "./playwrightLoader.ts";
import { hideZoomNumbers } from "./shots.ts";
import { holdUntil, isShowing, press, type ShotRun, type Viewport, wait } from "./shotKit.ts";

/**
 * The length of the named loop in milliseconds.
 */
function lengthMs(name: string): number {
  const clip = FEATURE_CLIPS.find((each) => each.name === name);
  return clip === undefined ? 6000 : lengthOf(clip);
}

/**
 * The options a loop opens with: the board, no chat and the loop's own small window.
 */
function boardOptions(
  board: string,
  name: string,
): { readonly board: string; readonly chat: false; readonly viewport?: Viewport } {
  const viewport = viewportOf(name);
  return { board, chat: false, ...(viewport === undefined ? {} : { viewport }) };
}

/**
 * Makes one sticky with the Sticky note tool, a press on the tool and a press on the board at
 * `at`, where the sticky is centered, then drags it to `into`. The sticky is left empty because
 * the clip is about the drag; a headless page does take typing into it (`deno task board:check
 * --only sticky`, #3856).
 */
async function makeAndDrag(page: MediaPage, at: Point, into: Point): Promise<void> {
  await press(page, page.getByRole("button", { name: "Sticky note", exact: true }));
  await page.mouse.move(at.x, at.y, { steps: 18 });
  await wait(120);
  await page.mouse.click(at.x, at.y);
  await wait(450);
  await dragBetween(page, at, into);
  // Escape clears the sticky's selection and its floating toolbar before the next one is made.
  await page.keyboard.press("Escape");
  await wait(500);
}

/**
 * Loop 4, stickies: two stickies are made with the Sticky note tool and each is dragged into the
 * frame, the frame taking them in.
 */
export async function recordStickies(run: ShotRun): Promise<FeatureRecording> {
  const feature = await startFeature(run, boardOptions(SPRINT_BOARD_NAME, "stickies"));
  const page = feature.page;
  const frame = await boxOfBlock(page, SPRINT_FRAME_ID);
  const loose = await boxOfBlock(page, "sprint-bug");
  const column = frame.x + frame.width * 0.78;
  // New stickies are made on the empty board right of the color palette the tool opens, then dragged into the frame.
  const spot = { x: loose.x + loose.width + 150, y: loose.y + loose.height + 110 };
  const cast = await beginCapture(feature, run, "stickies");
  const began = Date.now();
  await holdUntil(began, 400);
  await makeAndDrag(page, spot, { x: column, y: frame.y + frame.height * 0.3 });
  await makeAndDrag(page, spot, { x: column, y: frame.y + frame.height * 0.78 });
  await page.mouse.move(spot.x, spot.y + 40, { steps: 16 });
  await holdUntil(began, lengthMs("stickies"));
  return await finishFeature(feature, cast, began);
}

/**
 * Loop 5, connectors: the Arrow tool joins Draft to Review, then Review is dragged down and the
 * connector follows.
 */
export async function recordConnectors(run: ShotRun): Promise<FeatureRecording> {
  const feature = await startFeature(run, { board: FLOW_BOARD_NAME, chat: false });
  const page = feature.page;
  const draft = await boxOfBlock(page, FLOW_FIRST_ID);
  const review = await boxOfBlock(page, FLOW_SECOND_ID);
  // The rail is outside the clip, so the Arrow tool is armed before the clip begins.
  await press(
    page,
    page.getByRole("button", {
      name:
        /^(Shapes and lines|Line|Arrow|Elbow arrow|Block arrow|Rectangle|Oval|Rhombus|Triangle)$/,
    }),
  );
  const arrow = page.getByRole("menuitemradio", { name: "Arrow" });
  await wait(300);
  if (await isShowing(arrow)) await press(page, arrow);
  await wait(300);
  const cast = await beginCapture(feature, run, "connectors");
  const began = Date.now();
  await holdUntil(began, 300);
  await dragBetween(
    page,
    { x: draft.x + draft.width - 2, y: draft.y + draft.height / 2 },
    { x: review.x + review.width / 2, y: review.y + review.height / 2 },
  );
  await wait(250);
  await page.keyboard.press("Escape");
  // Review is moved by its middle, to the right and a little down, clear of Publish.
  await page.mouse.move(review.x + review.width / 2, review.y + review.height / 2, { steps: 14 });
  await wait(200);
  await dragBetween(
    page,
    { x: review.x + review.width / 2, y: review.y + review.height / 2 },
    { x: review.x + review.width / 2 + 170, y: review.y + review.height / 2 + 50 },
  );
  await page.mouse.click(700, 880);
  await holdUntil(began, lengthMs("connectors"));
  return await finishFeature(feature, cast, began);
}

/**
 * Pans the board with the wheel until the words `words` have their left edge at `left` or less,
 * and answers the box of the words then. The wheel's direction is found from the first move.
 */
async function panWordsLeftTo(page: MediaPage, words: string, left: number): Promise<PageBox> {
  let direction = 1;
  let box = await boxOfWords(page, words);
  for (let attempt = 0; attempt < 40 && box.x > left; attempt++) {
    const before = box.x;
    await page.mouse.wheel(direction * 40, 0);
    await wait(60);
    box = await boxOfWords(page, words);
    if (attempt === 0 && box.x > before) direction = -1;
  }
  return box;
}

/**
 * The address the link and image clip pastes: a plain, neutral page on the reserved example domain,
 * which names no site or product. A link card's preview is fetched only from a public https host
 * (ADR-0433), so the card shows its site and address and no preview picture; the picture dropped
 * below it is what the clip shows of images.
 */
export const LINK_ADDRESS = "https://example.com/sprint-notes";

/**
 * Loop 6, link and image: with the stickies panned to the left, a link is pasted onto the board
 * and a picture dropped below it.
 */
export async function recordLinkAndImage(run: ShotRun): Promise<FeatureRecording> {
  const feature = await startFeature(run, boardOptions(READING_BOARD_NAME, "link-and-image"));
  const page = feature.page;
  const stickies = await panWordsLeftTo(page, "Reading list", 90);
  await wait(400);
  // The link goes to the right of the stickies and the picture below it, both inside the window.
  const left = stickies.x + stickies.width + 280;
  const linkAt = { x: left, y: 185 };
  const pictureAt = { x: left, y: 490 };
  const cast = await beginCapture(feature, run, "link-and-image");
  const began = Date.now();
  await holdUntil(began, 600);
  await page.mouse.move(linkAt.x, linkAt.y, { steps: 24 });
  await page.mouse.click(linkAt.x, linkAt.y);
  await wait(400);
  await pasteText(page, LINK_ADDRESS);
  await holdUntil(began, 3300);
  await page.mouse.move(pictureAt.x, pictureAt.y, { steps: 28 });
  await wait(300);
  await dropPicture(page, pictureAt, "sprint-photo.png");
  await holdUntil(began, lengthMs("link-and-image"));
  await page.mouse.move(pictureAt.x, pictureAt.y + 150, { steps: 14 });
  return await finishFeature(feature, cast, began);
}

/**
 * Loop 7, zoom: from the whole board the camera goes into the first frame and back out. The camera
 * moves are the app's own, Zoom to selection (Shift+2) on the selected frame and Zoom to fit
 * (Shift+1), which tween the view. A wheel zoom is not used: with the screencast running the page
 * draws a frame late, and a wheel's speed follows the frame time, so its zoom runs far past the mark.
 */
export async function recordZoom(run: ShotRun): Promise<FeatureRecording> {
  const feature = await startFeature(run, boardOptions(ZOOM_BOARD_NAME, "zoom"));
  const page = feature.page;
  await hideZoomNumbers(page);
  const title = await boxOfWords(page, "Interviews");
  const cast = await beginCapture(feature, run, "zoom");
  const began = Date.now();
  await holdUntil(began, 900);
  await page.mouse.move(title.x + title.width / 2, title.y + title.height / 2, { steps: 20 });
  await wait(150);
  await page.mouse.click(title.x + title.width / 2, title.y + title.height / 2);
  await wait(500);
  await page.keyboard.press("Shift+2");
  await holdUntil(began, 4200);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await holdUntil(began, lengthMs("zoom"));
  return await finishFeature(feature, cast, began);
}

/**
 * Presses the Format control of the export dialog and then the choice named `choice`.
 */
async function chooseFormat(page: MediaPage, choice: string): Promise<void> {
  await press(page, page.getByRole("combobox"));
  await wait(500);
  await press(page, page.getByRole("option", { name: choice, exact: true }));
}

/**
 * Loop 9, export: the export dialog is open on the board, and Format is changed to Markdown and
 * then to PDF, the dialog's words and choices following each. The dialog is left open at the end.
 */
export async function recordExport(run: ShotRun): Promise<FeatureRecording> {
  const feature = await startFeature(run, { board: SPRINT_BOARD_NAME, chat: false });
  const page = feature.page;
  // The board menu is outside the clip, so the dialog is opened before the clip begins.
  await press(page, page.getByRole("button", { name: "Board menu", exact: true }));
  await press(page, page.getByRole("menuitem", { name: "Board", exact: true }));
  await press(page, page.getByRole("menuitem", { name: "Export as", exact: true }));
  await press(page, page.getByRole("menuitem", { name: /^Markdown/ }));
  await page.getByRole("combobox").waitFor({ state: "visible", timeout: 15_000 });
  // The dialog offers Documents beside the page server's data folder, which is the maker's own.
  // The fields are set to a neutral folder before the clip begins, and a field that does not read
  // it stops the run (a leak seen on the site in 0.35.3).
  await setNeutralDestination(page, (format) => chooseFormat(page, format));
  await page.mouse.move(1000, 400, { steps: 12 });
  await wait(600);
  const cast = await beginCapture(feature, run, "export");
  const began = Date.now();
  await holdUntil(began, 900);
  await chooseFormat(page, "Markdown");
  await holdUntil(began, 3000);
  await chooseFormat(page, "PDF");
  await holdUntil(began, lengthMs("export"));
  return await finishFeature(feature, cast, began);
}
