/**
 * @module
 * The steps of the everyday run's picture exports (#1414) on the built app, each made as a person
 * makes it: the zoom bar's Zoom to fit; a click and a Shift click to select; the main menu's File,
 * Export board…, PNG picture and Browse; Windows' real save dialog answered with the file's full
 * path (`saveDialog.ts`); Export; and the done line read off the screen. The board of 10,000
 * stickies is imported from a JSON Canvas file handed to the board's own import field, the field
 * the main menu's Import opens Windows' Open dialog for. A step that cannot find what it presses,
 * or whose dialog or export refuses, throws with the reason.
 *
 * ```mermaid
 * flowchart LR
 *   Fit[Zoom to fit] --> Shot[window screenshot]
 *   Shot --> Open[File, Export board..., PNG picture]
 *   Open --> Browse[Browse: the save dialog, answered]
 *   Browse --> Export[Export] --> Done[the done line]
 * ```
 */
import { join } from "@std/path";
import { fieldsOf, list, nullable, read, text } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import type { RunningApp } from "./appProcess.ts";
import type { BlockRecord } from "./boardSnapshot.ts";
import { appState, BOARD_TIMEOUT_MS, boardBlocks, keptCamera } from "./everydaySteps.ts";
import { type BoardView, centerOf, pageOf, viewFromCamera } from "./everydayPlan.ts";
import { MODIFIERS, type PageDriver, pause, waitFor } from "./pageDriver.ts";
import { type Picture, readPicture } from "./pictureFile.ts";
import { type ExportPlan, GRID_SIDE, TEN_THOUSAND_NAME, tenThousandCanvas } from "./picturePlan.ts";
import { answerSaveDialog, outcomeProblem, type SaveAnswer } from "./saveDialog.ts";
import type { ScratchLayout } from "./scratchFolders.ts";

/**
 * How long an export may take from Export to its done line: a board of 10,000 blocks is painted
 * up to three times, smaller each time, until its PNG fits in what one answer carries.
 */
export const EXPORT_TIMEOUT_MS = 180_000;

/**
 * How long the import of 10,000 stickies may take to show them all.
 */
export const IMPORT_TIMEOUT_MS = 180_000;

/**
 * How long the camera must stay still to count as kept, as the everyday steps wait for it.
 */
export const STILL_MS = 1_200;

/**
 * The export dialog's segments (the picture's type, Area, Scale): each is a `radio` of a segmented
 * control, named by its words.
 */
const SEGMENT = '[role="dialog"] [role="radio"]';

/**
 * The export dialog's File field, which Browse fills.
 */
const FILE_FIELD = "#export-file";

/**
 * Waits for the camera kept for `board` to be the same twice `STILL_MS` apart, and answers it.
 */
async function stillCamera(page: PageDriver, board: string) {
  return await waitFor("the camera kept and still", async () => {
    const first = await keptCamera(page, board);
    await pause(STILL_MS);
    const second = await keptCamera(page, board);
    const still = first !== null && second !== null && first.x === second.x &&
      first.y === second.y && first.zoom === second.zoom;
    return still ? second : null;
  }, BOARD_TIMEOUT_MS * 2);
}

/**
 * Fits the whole board in the window with the zoom bar's Zoom to fit, and answers where the board
 * is on the page once the camera is kept.
 */
export async function fitBoard(page: PageDriver, board: string): Promise<BoardView> {
  await page.key("Escape");
  await page.press("button#board-zoom-level", null);
  await page.press('[role^="menuitem"]', "Zoom to fit");
  const camera = await stillCamera(page, board);
  return viewFromCamera(camera, await page.canvasBounds());
}

/**
 * How long the window is left to finish leaving after its last dialog is gone: a dialog's scrim
 * fades over the kit's `duration-base` beside it, and a screenshot taken inside that beat shows
 * the board dimmed (each channel about 0.85 of what it is).
 */
export const SCRIM_LEAVE_MS = 400;

/**
 * The longest the run waits for a toast to leave of itself: the export's own toast stays a few
 * seconds, and a toast held longer (the pointer over it) is left, since the comparison names a
 * block it covers as a difference instead of hiding it.
 */
export const TOAST_LEAVE_MS = 20_000;

/**
 * How often the run asks whether a toast has left.
 */
const TOAST_POLL_MS = 250;

/**
 * Waits until no dialog is showing and its scrim has had `SCRIM_LEAVE_MS` to leave, and until the
 * toasts have left (a toast over the board darkens the stickies under it, each channel by a few
 * percent), so a picture of the window shows the board as it is and not as the export dialog was
 * still dimming it or the export's toast was still covering part of it.
 */
export async function windowSettled(page: Pick<PageDriver, "evaluate">): Promise<void> {
  await waitFor("the dialogs to leave", async () => {
    const open = await page.evaluate('document.querySelector("[role=dialog]") !== null');
    return open === false ? true : null;
  }, BOARD_TIMEOUT_MS);
  await pause(SCRIM_LEAVE_MS);
  const started = performance.now();
  while (performance.now() - started < TOAST_LEAVE_MS) {
    const showing = await page.evaluate('document.querySelector("[data-toast-slot]") !== null');
    if (showing === false) return;
    await pause(TOAST_POLL_MS);
  }
}

/**
 * The window as it shows now, once its dialogs have left: its screenshot's bytes, read as a
 * picture, and its pixels a page pixel.
 */
export async function windowPicture(
  page: PageDriver,
): Promise<{ bytes: Uint8Array; picture: Picture; ratio: number }> {
  await windowSettled(page);
  const ratio = await page.pixelRatio();
  const bytes = await page.screenshot();
  return { bytes, picture: await readPicture(bytes, 8_192), ratio };
}

/**
 * Selects `blocks` as a person does: a click on the first, a Shift click on each other.
 */
export async function selectBlocks(
  page: PageDriver,
  view: BoardView,
  blocks: readonly BlockRecord[],
): Promise<void> {
  await page.key("Escape");
  for (const [index, block] of blocks.entries()) {
    const modifiers = index === 0 ? MODIFIERS.none : MODIFIERS.shift;
    await page.click(pageOf(view, centerOf(block)), 1, modifiers);
    await pause(200);
  }
}

/**
 * Whether the window shows the board, uncovered, at the middle and the four inner corners of each
 * of `blocks`.
 */
export async function uncovered(
  page: PageDriver,
  view: BoardView,
  blocks: readonly BlockRecord[],
): Promise<boolean[]> {
  const spots = (block: BlockRecord) =>
    [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]].map(([across = 0, down = 0]) =>
      pageOf(view, { x: block.x + block.w * across, y: block.y + block.h * down })
    );
  const shows = await page.boardShowsAt(blocks.flatMap(spots));
  return blocks.map((_block, index) => shows.slice(index * 5, index * 5 + 5).every(Boolean));
}

/**
 * Opens the export dialog from the main menu's File, Export board…, and chooses PNG picture of
 * `scope`.
 */
async function openPictureExport(page: PageDriver, scope: "board" | "selection"): Promise<void> {
  await page.press("button", "Main menu");
  await page.press('[role="menuitem"]', "File");
  await page.press('[role="menuitem"]', "Export board…");
  await chooseFormat(page, "Picture");
  // The PNG, JPG and SVG segments are drawn only while the Format is Picture, so choosing PNG
  // proves the picture format is the one on offer.
  await segment(page, "PNG");
  if (scope === "selection") {
    await segment(page, "Selection");
    return;
  }
  // The Area control is drawn only when there is more than the whole board to choose; when it is,
  // the whole board must be the one chosen.
  if (await page.showing(SEGMENT, "Whole board")) await segment(page, "Whole board");
}

/**
 * The export dialog's Format control: a list while the format names do not fit as segments.
 */
const FORMAT_LIST = '[role="dialog"] [role="combobox"]';

/**
 * Chooses the dialog's Format `name` from its list, and checks the list shows it.
 */
async function chooseFormat(page: PageDriver, name: string): Promise<void> {
  await waitFor(
    "the Format list",
    async () => (await page.showing(FORMAT_LIST, null)) ? true : null,
  );
  const shown = async () =>
    await page.evaluate(
      `((document.querySelector(${
        JSON.stringify(FORMAT_LIST)
      })?.innerText ?? "").trim().split("\\n")[0])`,
    );
  if ((await shown()) !== name) {
    // A press on the Format opens its list (the kit's Select keeps no open state of its own, so
    // the dialog opens it), and a choice in it closes it again.
    await page.press(FORMAT_LIST, null);
    await waitFor(
      "the Format list",
      async () => (await page.showing('[role="listbox"]', null)) ? true : null,
    );
    await waitFor(
      `the ${name} format on offer`,
      async () => (await page.showing('[role="option"]', name)) ? true : null,
    );
    await page.press('[role="option"]', name);
  }
  await waitFor(`the Format ${name}`, async () => (await shown()) === name ? true : null);
}

/**
 * Waits for the dialog's segment named `name`, presses it unless `press` is false, and checks it is
 * the one chosen.
 */
async function segment(page: PageDriver, name: string, press = true): Promise<void> {
  await waitFor(
    `the ${name} choice`,
    async () => (await page.showing(SEGMENT, name)) ? true : null,
  );
  if (press) await page.press(SEGMENT, name);
  const chosen = await page.evaluate(
    `[...document.querySelectorAll(${
      JSON.stringify(SEGMENT)
    })].some((one) => (one.innerText ?? "").trim().split("\\n")[0] === ${
      JSON.stringify(name)
    } && one.getAttribute("aria-checked") === "true")`,
  );
  if (chosen !== true) {
    throw new InvalidOperationError({ message: `the ${name} choice could not be chosen` });
  }
}

/**
 * The File field's text.
 */
async function fileField(page: PageDriver): Promise<string> {
  const value = await page.evaluate(
    `document.querySelector(${JSON.stringify(FILE_FIELD)})?.value ?? null`,
  );
  if (value === null) {
    throw new InvalidOperationError({ message: "the File field is not showing" });
  }
  return read(text({ max: 32_767 }), value, "the File field");
}

/**
 * Presses Browse and answers the save dialog it opens with `answer`; throws when the dialog was
 * not answered as asked.
 */
async function browse(
  app: RunningApp,
  layout: ScratchLayout,
  title: string,
  answer: SaveAnswer,
): Promise<void> {
  await app.page.reveal('[role="dialog"] button', "Browse");
  await app.page.press('[role="dialog"] button', "Browse");
  const outcome = await answerSaveDialog(layout, app.process.pid, title, answer);
  const problem = outcomeProblem(outcome, answer);
  if (problem !== null) throw new InvalidOperationError({ message: problem });
}

/**
 * The done lines on screen, and the export dialog's own error, as the page answers them.
 */
const EXPORT_SIGNS = fieldsOf({
  lines: list(text({ max: 10_000 }), { max: 100 }),
  error: nullable(text({ max: 10_000 })),
});

/**
 * The done lines and the export dialog's own error on screen now.
 */
async function exportSigns(page: PageDriver) {
  const signs = await page.evaluate(`(() => {
    const lines = [];
    for (const element of document.querySelectorAll('[role="status"], [role="alert"], .nui-toast')) {
      for (const line of (element.innerText ?? "").split("\\n")) {
        if (line.startsWith("Exported ")) lines.push(line.trim());
      }
    }
    const error = document.querySelector('[role="dialog"] .nui-field__error-text');
    return { lines, error: error === null ? null : error.innerText.trim() };
  })()`);
  return read(EXPORT_SIGNS, signs, "the export's signs");
}

/**
 * Exports the board on screen as a PNG through the dialog: PNG picture of `scope`, Browse, the
 * save dialog answered with `plan.typed` in the export folder (canceled once first when
 * `cancelFirst`, which must leave the File field as it was), Export, and answers the done line.
 * Throws the export dialog's own words when it refuses.
 */
export async function exportThroughDialog(
  app: RunningApp,
  layout: ScratchLayout,
  request: {
    readonly plan: ExportPlan;
    readonly boardName: string;
    readonly scope: "board" | "selection";
    readonly cancelFirst: boolean;
  },
): Promise<string> {
  const page = app.page;
  const title = `Export ${request.boardName}`;
  await openPictureExport(page, request.scope);
  // A person who cancels the save dialog keeps the file the field named.
  if (request.cancelFirst) {
    const before = await fileField(page);
    await browse(app, layout, title, { kind: "cancel" });
    const after = await fileField(page);
    if (after !== before) {
      throw new InvalidOperationError({
        message: `Cancel in the save dialog changed the file to ${after}`,
      });
    }
  }
  const path = join(layout.exports, request.plan.typed);
  await browse(app, layout, title, { kind: "save", path });
  await waitFor(
    "the chosen file in the File field",
    async () => (await fileField(page)) === path ? true : null,
  );
  // A done line already showing, from the export before, is not this one's.
  const seen = new Set((await exportSigns(page)).lines);
  await page.reveal('[role="dialog"] button', "Export");
  await page.press('[role="dialog"] button', "Export");
  return await waitFor(`the done line of ${request.plan.what}`, async () => {
    const signs = await exportSigns(page);
    if (signs.error !== null && signs.error !== "") {
      throw new InvalidOperationError({ message: `the export dialog says: ${signs.error}` });
    }
    return signs.lines.find((line) => !seen.has(line)) ?? null;
  }, EXPORT_TIMEOUT_MS);
}

/**
 * Imports the board of 10,000 stickies from a JSON Canvas file written into the scratch profile,
 * which makes a board of its own beside the one shown and opens it, and answers that board and
 * its blocks once the vault holds all of them.
 */
export async function importGrid(
  page: PageDriver,
  layout: ScratchLayout,
): Promise<{ readonly board: string; readonly blocks: readonly BlockRecord[] }> {
  const file = join(layout.home, "Documents", `${TEN_THOUSAND_NAME}.canvas`);
  await Deno.writeTextFile(file, tenThousandCanvas());
  await page.chooseFiles("#board-import", [file]);
  const board = await waitFor(`the board "${TEN_THOUSAND_NAME}" on screen`, async () => {
    const state = await appState(page);
    const shown = state.vault?.board ?? null;
    const named = state.entries.find((entry) =>
      entry.kind === "board" && entry.name === TEN_THOUSAND_NAME
    );
    return named !== undefined && named.documentId === shown ? shown : null;
  }, IMPORT_TIMEOUT_MS);
  const blocks = await waitFor(`all ${GRID_SIDE * GRID_SIDE} stickies on the board`, async () => {
    const found = await boardBlocks(page, board);
    return found.length === GRID_SIDE * GRID_SIDE ? found : null;
  }, IMPORT_TIMEOUT_MS);
  return { board, blocks };
}
