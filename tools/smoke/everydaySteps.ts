/**
 * @module
 * The steps of the everyday run (#1379) on the built app's page, each made with the mouse and
 * the keyboard as a person would and each checked against the board the core then holds
 * (`everydayPlan.ts`). The first part makes the vault, the project, the board and the blocks,
 * works on them and leaves the camera somewhere new; `takeSnapshot` reads what it left; `quit`
 * ends the app through the main menu's Exit. A step that cannot find what it presses, or whose
 * check fails, throws with the reason.
 *
 * ```mermaid
 * flowchart LR
 *   Onboarding[makeVault, makeProject] --> Board[makeBoard] --> Blocks[placeBlocks, editNote]
 *   Blocks --> Work[moveEach, resizeEach, moveTogether] --> Camera[moveCamera]
 *   Camera --> Snapshot[takeSnapshot] --> Quit[quit]
 * ```
 */
import { read } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import {
  APP_RECORD,
  type AppRecord,
  type AppSnapshot,
  type BlockRecord,
  BOARD_RECORD,
  CAMERA_RECORD,
  type CameraRecord,
  sameCamera,
  snapshotOf,
  withCamera,
} from "./boardSnapshot.ts";
import {
  BLOCK_PLANS,
  blockById,
  type BlockPlan,
  BOARD_NAME,
  type BoardView,
  centerOf,
  cornerOf,
  editedText,
  FRAME_OFFSET,
  grewProblem,
  LAST_EDIT,
  madeProblem,
  MOVE,
  movedProblem,
  newBlock,
  NOTE_EDIT,
  pageOf,
  PROJECT_NAME,
  RESIZE,
  SCROLL,
  shifted,
  TOGETHER,
  toolSelectors,
  typedText,
  VAULT_NAME,
  viewFromCamera,
  viewFromPlacement,
  withText,
} from "./everydayPlan.ts";
import { BOARD_SWITCHER } from "./boardSwitcher.ts";
import { chooseFromMainMenu, type MenuPage } from "./mainMenu.ts";
import { MODIFIERS, type PageDriver, pause, type Point, waitFor } from "./pageDriver.ts";
import { outsideScratch, type ScratchLayout } from "./scratchFolders.ts";

/**
 * How long a step gives the board to show what it did before the run says it did not.
 */
export const BOARD_TIMEOUT_MS = 10_000;

/**
 * The zoom one press of Zoom in reaches from 100%, the ladder's next level.
 */
export const ZOOM_STEP = 1.25;

/**
 * How long the camera must stay still before it counts as kept: the page saves it at most every
 * half second while it moves.
 */
export const CAMERA_SETTLE_MS = 1_200;

/**
 * The board the run works on, and where it is on the page.
 */
export interface WorkingBoard {
  /**
   * The board's id.
   */
  readonly board: string;
  /**
   * Where the board is on the page while the camera has not moved.
   */
  readonly view: BoardView;
  /**
   * The note, the sticky and the shape, in `BLOCK_PLANS` order, as last checked.
   */
  readonly blocks: readonly BlockRecord[];
}

/**
 * The app's state, read.
 */
export async function appState(page: PageDriver): Promise<AppRecord> {
  return read(APP_RECORD, await page.request("app.state", {}), "app.state");
}

/**
 * The blocks on `board`, read.
 */
export async function boardBlocks(
  page: PageDriver,
  board: string,
): Promise<readonly BlockRecord[]> {
  return read(BOARD_RECORD, await page.request("board.open", { board }), "board.open").blocks;
}

/**
 * The camera kept for `board`, or null when none is kept yet.
 */
export async function keptCamera(page: PageDriver, board: string): Promise<CameraRecord | null> {
  const answer = await page.request("command.run", {
    command: "app.board.camera.read",
    input: { board },
  });
  return read(CAMERA_RECORD, answer, "app.board.camera.read").camera;
}

/**
 * Waits until the block with `id` passes `problem` (answers null), and answers it. Throws an
 * `InvalidOperationError` with the last problem seen when it never does.
 */
async function settledBlock(
  page: PageDriver,
  board: string,
  id: string,
  problem: (block: BlockRecord) => string | null,
): Promise<BlockRecord> {
  let last = `the block ${id} is not on the board`;
  const deadline = Date.now() + BOARD_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const block = blockById(await boardBlocks(page, board), id);
    const found = block === null ? last : problem(block);
    if (block !== null && found === null) return block;
    last = found ?? last;
    await pause(100);
  }
  throw new InvalidOperationError({ message: last });
}

/**
 * Waits until a heading reading `text` shows.
 */
async function heading(page: PageDriver, text: string): Promise<void> {
  await waitFor(`the "${text}" step`, async () => (await page.showing("h1", text)) ? true : null);
}

/**
 * Types `text` into the `index`th text field showing, replacing what it holds.
 */
async function fill(page: PageDriver, index: number, text: string): Promise<void> {
  if (!(await page.selectField(index))) {
    throw new InvalidOperationError({ message: `no text field ${index + 1} is showing` });
  }
  await page.type(text);
}

/**
 * Makes the vault from the onboarding's vault step with its name and its folder typed, and
 * stops the run at once if the app put it outside the scratch folder.
 */
export async function makeVault(page: PageDriver, layout: ScratchLayout): Promise<void> {
  await page.press("button", "Get started");
  await heading(page, "Create your vault");
  await fill(page, 0, VAULT_NAME);
  await fill(page, 1, layout.vaultLocation);
  await page.press("button", "Create vault");
  await heading(page, "Your first project");
  const state = await appState(page);
  const problems = [
    state.vault === null ? "no vault was made" : outsideScratch(layout, "vault", state.vault.path),
    outsideScratch(layout, "default vault place", state.defaultLocation),
  ].filter((problem) => problem !== null);
  if (problems.length > 0) throw new InvalidOperationError({ message: problems.join("; ") });
}

/**
 * Names the first project on the onboarding's project step and ends the onboarding with Skip for now, which
 * opens the project's first board.
 */
export async function makeProject(page: PageDriver): Promise<void> {
  await fill(page, 0, PROJECT_NAME);
  await page.press("button", "Continue");
  await heading(page, "Bring your agents");
  // Step 4 ends with Skip for now, which finishes onboarding and opens the first board; its primary,
  // Set up in Settings, would open Settings, Agents instead (#3257).
  await page.press("button", "Skip for now");
  await waitFor(
    "the first board",
    async () => (await page.showing(BOARD_SWITCHER, null)) ? true : null,
  );
}

/**
 * Makes a board from the main menu's File, New board, names it as it is made, and answers its id
 * once the vault holds it and shows it.
 */
export async function makeBoard(page: PageDriver): Promise<string> {
  // The island's pill opens the go-to surface now, so a board is made from the main menu's File.
  await chooseFromMainMenu(menuOf(page), "New board");
  await waitFor("the new board's name field", async () =>
    (await page.evaluate(
        'document.activeElement?.getAttribute("aria-label") === "Rename this board"',
      )) === true
      ? true
      : null);
  await page.type(BOARD_NAME);
  await page.key("Enter");
  return await waitFor(`the board "${BOARD_NAME}"`, async () => {
    const state = await appState(page);
    const named = state.entries.find((entry) =>
      entry.kind === "board" && entry.name === BOARD_NAME
    );
    const shown = state.vault?.board ?? null;
    const project = state.entries.some((entry) => entry.name === PROJECT_NAME);
    return named !== undefined && project && named.documentId === shown ? shown : null;
  });
}

/**
 * Whether the focus is in a block's text editor now.
 */
async function isEditing(page: PageDriver): Promise<boolean> {
  return (await page.evaluate(
    'document.activeElement?.classList.contains("cm-content") === true',
  )) ===
    true;
}

/**
 * Opens the text of a block placed selected, as a kind's row of the interaction model says it is
 * created (a sticky, a shape: `onCreate` "select"): Enter on the selected block edits it. A kind
 * that opened its editor on creation (the note, the text) is left as it is.
 */
async function openText(page: PageDriver, what: string): Promise<void> {
  await pause(500);
  if (!(await isEditing(page))) await page.key("Enter");
  await editing(page, what);
}

/**
 * Waits until the focus is in a block's text editor.
 */
async function editing(page: PageDriver, what: string): Promise<void> {
  await waitFor(
    `the ${what}'s editor`,
    async () =>
      (await page.evaluate('document.activeElement?.classList.contains("cm-content") === true')) ===
          true
        ? true
        : null,
  );
}

/**
 * Types `lines` where the focus is, Enter between them.
 */
async function typeLines(page: PageDriver, lines: readonly string[]): Promise<void> {
  for (const [index, line] of lines.entries()) {
    if (index > 0) await page.key("Enter");
    await page.type(line);
  }
}

/**
 * Picks the plan's tool on the tool rail, or from the More tools panel when the rail does not pin
 * it; for a shape, the rectangle when the shapes menu opens.
 */
async function pickTool(page: PageDriver, plan: BlockPlan): Promise<void> {
  const { slot, more, row } = toolSelectors(plan.kind);
  if (await page.showing(slot, null)) await page.press(slot, null);
  else {
    // A fresh rail pins the reference whiteboard's seven tools (ADR-0256, #2310); any other, the
    // note among them, is armed from the More tools panel, whose row pins it on the rail as it arms
    // it.
    await page.press(more, null);
    // The panel's list scrolls, and the row may sit below its fold.
    await waitFor(`the ${plan.kind} row in the More tools panel`, async () => {
      return (await page.reveal(row, null)) ? true : null;
    });
    await page.press(row, null);
  }
  if (plan.drawTo === null) return;
  // The shapes button opens its menu the first time, and arms the last shape after that.
  await pause(400);
  if (await page.showing('[role="menuitemradio"]', "Rectangle")) {
    await page.press('[role="menuitemradio"]', "Rectangle");
  }
}

/**
 * Places one block of the plan, types its text, and answers it once the board holds it; the chat
 * stream run places its note with it (#3178).
 */
export async function placeBlock(
  page: PageDriver,
  board: string,
  plan: BlockPlan,
  canvas: Point,
): Promise<BlockRecord> {
  const known = new Set((await boardBlocks(page, board)).map((block) => block.id));
  await pickTool(page, plan);
  const place = shifted(canvas, plan.place);
  if (plan.drawTo === null) await page.click(place);
  else await page.drag(place, shifted(canvas, plan.drawTo));
  await openText(page, plan.kind);
  await typeLines(page, plan.lines);
  await page.key("Escape");
  const text = typedText(plan);
  const made = await waitFor(`the ${plan.kind} on the board`, async () => {
    const block = newBlock(await boardBlocks(page, board), known);
    return block !== null && block.text === text ? block : null;
  }, BOARD_TIMEOUT_MS);
  const problem = madeProblem(made, plan.kind, text);
  if (problem !== null) throw new InvalidOperationError({ message: problem });
  await page.key("Escape");
  return made;
}

/**
 * Places the note, the sticky and the shape and types into each, at 100%, and answers the
 * board with where it is on the page, learned from the note and checked against the sticky.
 */
export async function placeBlocks(page: PageDriver, board: string): Promise<WorkingBoard> {
  if (!(await page.showing("button", "100%"))) {
    throw new InvalidOperationError({ message: "the new board did not open at 100%" });
  }
  const bounds = await page.canvasBounds();
  const canvas = { x: bounds.x, y: bounds.y };
  const blocks: BlockRecord[] = [];
  for (const plan of BLOCK_PLANS) blocks.push(await placeBlock(page, board, plan, canvas));
  const [note, sticky] = blocks;
  const [notePlan, stickyPlan] = BLOCK_PLANS;
  if (note === undefined || sticky === undefined || notePlan === undefined || !stickyPlan) {
    throw new InvalidOperationError({ message: "the plan has no note or sticky" });
  }
  const view = viewFromPlacement(shifted(canvas, notePlan.place), note, 1);
  const stickyCenter = pageOf(view, centerOf(sticky));
  const expected = shifted(canvas, stickyPlan.place);
  if (Math.hypot(stickyCenter.x - expected.x, stickyCenter.y - expected.y) > 1) {
    throw new InvalidOperationError({
      message: "the sticky was not placed where the note's placement says the board is",
    });
  }
  return { board, view, blocks };
}

/**
 * Opens the note again with a double click, adds a line at its end, and answers the working
 * board with the note as edited.
 */
export async function editNote(page: PageDriver, working: WorkingBoard): Promise<WorkingBoard> {
  const [note, ...rest] = working.blocks;
  if (note === undefined) throw new InvalidOperationError({ message: "there is no note" });
  await page.click(pageOf(working.view, centerOf(note)), 2);
  await editing(page, "note");
  await page.key("End", MODIFIERS.control);
  await page.key("Enter");
  await page.type(NOTE_EDIT);
  await page.key("Escape");
  const text = editedText(note.text);
  const edited = await settledBlock(
    page,
    working.board,
    note.id,
    (block) =>
      block.text === text
        ? null
        : `the note holds ${JSON.stringify(block.text)}, not ${JSON.stringify(text)}`,
  );
  await page.key("Escape");
  return { ...working, blocks: [edited, ...rest] };
}

/**
 * Drags each block by `MOVE`, one at a time, and answers the working board with each moved.
 */
export async function moveEach(page: PageDriver, working: WorkingBoard): Promise<WorkingBoard> {
  const moved: BlockRecord[] = [];
  for (const block of working.blocks) {
    await page.key("Escape");
    const from = pageOf(working.view, centerOf(block));
    await page.drag(from, shifted(from, MOVE));
    moved.push(
      await settledBlock(
        page,
        working.board,
        block.id,
        (after) => movedProblem(block, after, MOVE, working.view.zoom),
      ),
    );
  }
  await page.key("Escape");
  return { ...working, blocks: moved };
}

/**
 * Selects each block with a click and pulls its bottom right corner by `RESIZE`, and answers
 * the working board with each resized.
 */
export async function resizeEach(page: PageDriver, working: WorkingBoard): Promise<WorkingBoard> {
  const resized: BlockRecord[] = [];
  for (const block of working.blocks) {
    await page.key("Escape");
    await page.click(pageOf(working.view, centerOf(block)));
    await pause(300);
    // A drawn kind's handles sit on its selection frame, which stands off what is drawn; a card's
    // (the note) sit on its corner.
    const frame = block.kind === "note" ? { x: 0, y: 0 } : FRAME_OFFSET;
    const corner = shifted(pageOf(working.view, cornerOf(block)), frame);
    await page.drag(corner, shifted(corner, RESIZE));
    resized.push(
      await settledBlock(
        page,
        working.board,
        block.id,
        (after) => grewProblem(block, after, RESIZE, working.view.zoom),
      ),
    );
  }
  await page.key("Escape");
  return { ...working, blocks: resized };
}

/**
 * Selects all three blocks, the first with a click and the others with Shift held, drags the
 * last by `TOGETHER`, and answers the working board with all three moved by it.
 */
export async function moveTogether(page: PageDriver, working: WorkingBoard): Promise<WorkingBoard> {
  await page.key("Escape");
  for (const [index, block] of working.blocks.entries()) {
    const modifiers = index === 0 ? MODIFIERS.none : MODIFIERS.shift;
    await page.click(pageOf(working.view, centerOf(block)), 1, modifiers);
    await pause(200);
  }
  const last = working.blocks.at(-1);
  if (last === undefined) throw new InvalidOperationError({ message: "there are no blocks" });
  const from = pageOf(working.view, centerOf(last));
  await page.drag(from, shifted(from, TOGETHER));
  const moved: BlockRecord[] = [];
  for (const block of working.blocks) {
    moved.push(
      await settledBlock(
        page,
        working.board,
        block.id,
        (after) => movedProblem(block, after, TOGETHER, working.view.zoom),
      ),
    );
  }
  await page.key("Escape");
  return { ...working, blocks: moved };
}

/**
 * Answers the camera the app keeps for `board` once it has stayed exactly still for
 * `CAMERA_SETTLE_MS`: the view the person has last seen, after any glide or reveal has ended.
 */
export async function settledCamera(page: PageDriver, board: string): Promise<CameraRecord> {
  return await waitFor("the camera kept where it was left", async () => {
    const first = await keptCamera(page, board);
    await pause(CAMERA_SETTLE_MS);
    const second = await keptCamera(page, board);
    return sameCamera(first, second) ? second : null;
  }, BOARD_TIMEOUT_MS * 2);
}

/**
 * Zooms in with the zoom bar and scrolls with the mouse wheel, and answers the camera once the
 * app keeps it and it has stayed still for `CAMERA_SETTLE_MS`.
 */
export async function moveCamera(page: PageDriver, working: WorkingBoard): Promise<CameraRecord> {
  await page.press("button", "Zoom in");
  // A person waits for the step to land before scrolling; a scroll during the glide stops it
  // where it is, which the Board/Chrome story Zoom step cut short covers (#1405).
  await waitFor("the zoom step landing", async () => {
    const camera = await keptCamera(page, working.board);
    return camera !== null && Math.abs(camera.zoom / ZOOM_STEP - 1) < 0.001 ? camera : null;
  }, BOARD_TIMEOUT_MS);
  const bounds = await page.canvasBounds();
  const middle = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  await page.wheel(middle, SCROLL);
  return await waitFor("the camera kept where it was left", async () => {
    const first = await keptCamera(page, working.board);
    await pause(CAMERA_SETTLE_MS);
    const second = await keptCamera(page, working.board);
    const still = first !== null && second !== null && first.x === second.x &&
      first.y === second.y && first.zoom === second.zoom;
    return still && second.zoom !== working.view.zoom ? second : null;
  }, BOARD_TIMEOUT_MS * 2);
}

/**
 * Reads the vault, the board on screen, its blocks and its kept camera, and whether the app
 * says its last run ended in a crash.
 */
export async function takeSnapshot(
  page: PageDriver,
): Promise<{ readonly snapshot: AppSnapshot; readonly crashed: boolean }> {
  const state = await page.request("app.state", {});
  const board = read(APP_RECORD, state, "app.state").vault?.board ?? null;
  if (board === null) throw new InvalidOperationError({ message: "no board is on screen" });
  const blocks = await page.request("board.open", { board });
  const camera = await page.request("command.run", {
    command: "app.board.camera.read",
    input: { board },
  });
  return {
    snapshot: snapshotOf(state, blocks, camera),
    crashed: (read(APP_RECORD, state, "app.state").crash ?? null) !== null,
  };
}

/**
 * What the screen does not show as left: the vault's, the project's and the board's names in the
 * title bar, and the zoom of `camera` on the zoom bar. The page eases into a reopened board from
 * its kept picture, so the screen is given `BOARD_TIMEOUT_MS` to settle before anything is
 * reported missing.
 */
export async function screenProblems(
  page: PageDriver,
  camera: CameraRecord | null,
): Promise<string[]> {
  const zoom = camera === null ? "100%" : `${Math.round(camera.zoom * 100)}%`;
  let missing = [VAULT_NAME, PROJECT_NAME, BOARD_NAME, zoom];
  const deadline = Date.now() + BOARD_TIMEOUT_MS;
  while (missing.length > 0 && Date.now() < deadline) {
    const shown = await Promise.all(missing.map((name) => page.showing("button", name)));
    missing = missing.filter((_name, index) => !shown[index]);
    if (missing.length > 0) await pause(100);
  }
  return missing.map((name) => `the screen does not show ${name}`);
}

/**
 * Waits for the board on screen after a start, by its name in the title bar.
 */
export async function boardShown(page: PageDriver): Promise<void> {
  await waitFor(
    `the board "${BOARD_NAME}" after the start`,
    async () => (await page.showing("button", BOARD_NAME)) ? true : null,
  );
}

/**
 * Opens the sticky again, adds `LAST_EDIT` at its end, waits for the view to settle (typing pans
 * it a little to keep the caret in sight) and chooses Exit before the run reads the board.
 * Answers what must come back: `left` with the sticky holding the edit and the camera the edit
 * settled on.
 */
export async function editAndQuit(
  page: PageDriver,
  working: WorkingBoard,
  left: AppSnapshot,
): Promise<AppSnapshot> {
  const sticky = working.blocks[1];
  if (sticky === undefined || left.camera === null) {
    throw new InvalidOperationError({ message: "there is no sticky or no kept camera" });
  }
  const view = viewFromCamera(left.camera, await page.canvasBounds());
  await page.click(pageOf(view, centerOf(sticky)), 2);
  await editing(page, "sticky");
  await page.key("End", MODIFIERS.control);
  await page.type(LAST_EDIT);
  // Typing at the caret pans the view a little to keep the caret in sight, and the app keeps the
  // view the person last saw, so the camera expected back is the one the edit has settled on.
  const settled = await settledCamera(page, working.board);
  await quit(page);
  return withCamera(withText(left, sticky.id, `${sticky.text}${LAST_EDIT}`), settled);
}

/**
 * Ends the app as a person does: the main menu, File, Exit.
 */
export async function quit(page: PageDriver): Promise<void> {
  await page.key("Escape");
  await page.press("button", "Main menu");
  await page.press('[role="menuitem"]', "File");
  await page.press('[role="menuitem"]', "Exit");
}

/**
 * The page driver as the main menu's steps use it.
 */
export function menuOf(page: PageDriver): MenuPage {
  return {
    key: (name) => page.key(name),
    press: (selector, name) => page.press(selector, name),
    showing: (selector, name) => page.showing(selector, name),
    pause,
  };
}
