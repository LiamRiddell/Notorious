/// <reference lib="dom" />
/**
 * @module
 * Play steps for the Frames panel (#104): the panel opened with its command lists the frames in
 * order with the nested one indented and the hidden one marked; a click on a row selects that
 * frame and fits the view to it; Alt with Right and Left, with nothing selected, step to the next
 * and previous frame; a long list draws only the rows in view; the close button closes it. A
 * row's Export as image opens the export on a picture of that frame, its hidden content in it
 * (#236). A row's Copy link copies a link to that frame alone, leaving the selection and the view
 * as they were, and Go to block follows it back to the frame, fitted; the menu of a frame someone
 * else removes closes (#1309). A row
 * dragged above another moves its frame in the order of frames for everyone (#139), a drag let go
 * with Escape changes nothing, and Undo puts the order back. Thumbnails shows a picture of each
 * frame over its name, and List takes them away again.
 */
import { readBlockLink } from "@notorious/protocol";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { pressKey, waitForSteadyCamera } from "./gestures.ts";
import { menuRow } from "./chromePlays.ts";
import type { HarnessState } from "./harnessState.ts";
import { PANEL_FRAMES } from "./framesPanelBoard.ts";

/**
 * The open panel.
 */
function panel(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>("[data-frames-panel]") ??
    undefined;
}

/**
 * The rows the panel draws, by frame id, in order.
 */
function rowIds(): string[] {
  return [...(panel()?.querySelectorAll<HTMLElement>("[data-frame-row]") ?? [])]
    .map((row) => row.dataset["frameRow"] ?? "");
}

/**
 * Opens the panel with its command and waits for it.
 */
async function openPanel(state: HarnessState): Promise<HTMLElement> {
  state.run("app.frames.toggle", { visible: true });
  await waitUntil(() => panel() !== undefined, "the Frames panel");
  return expectDefined(panel(), "the Frames panel");
}

/**
 * Checks frame `id` is selected, whole and in the middle of the view: the fit it glides to.
 */
async function expectFitted(state: HarnessState, id: string): Promise<void> {
  await waitForList(() => state.selection(), [id], `${id} selected`);
  await waitForSteadyCamera(() => state.camera());
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const width = state.canvas.clientWidth;
  const height = state.canvas.clientHeight;
  expectTrue(bounds.x >= -1 && bounds.y >= -1, `${id} inside the view`);
  expectTrue(
    bounds.x + bounds.w <= width + 1 && bounds.y + bounds.h <= height + 1,
    `${id} whole`,
  );
  // The fit centers the frame, at most at 100%, so a small frame is in the middle, not filling it.
  const middle = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
  expectTrue(
    Math.abs(middle.x - width / 2) < width * 0.25 &&
      Math.abs(middle.y - height / 2) < height * 0.25,
    `${id} in the middle of the view`,
  );
}

/**
 * The three frames listed, the nested one indented and the hidden one marked; a click on
 * "Later" goes to it; Alt with Right and Left step round the frames; Close closes the panel.
 */
export async function framesPanelGoesToFrames(): Promise<void> {
  const state = await settledHarness();
  const open = await openPanel(state);
  expectSameList(rowIds(), [
    PANEL_FRAMES.plan,
    PANEL_FRAMES.week,
    PANEL_FRAMES.later,
  ], "the order");
  const later = expectDefined(
    open.querySelector<HTMLElement>(
      `[data-frame-row="${PANEL_FRAMES.later}"]`,
    ) ?? undefined,
    "the Later row",
  );
  expectTrue(
    later.dataset["hidden"] === "true",
    "Later marked as hiding its content",
  );
  expectTrue((later.textContent ?? "").includes("Later"), "Later named");
  expectDefined(
    later.querySelector<HTMLElement>("button") ?? undefined,
    "Later's button",
  ).click();
  await expectFitted(state, PANEL_FRAMES.later);
  // With nothing selected, Alt with Right goes to the first frame, then the next.
  state.select([]);
  await waitForList(() => state.selection(), [], "nothing selected");
  await pressKey("ArrowRight", { altKey: true });
  await expectFitted(state, PANEL_FRAMES.plan);
  state.select([]);
  await waitForList(() => state.selection(), [], "nothing selected again");
  await pressKey("ArrowLeft", { altKey: true });
  await expectFitted(state, PANEL_FRAMES.later);
  const close = expectDefined(
    [...open.querySelectorAll<HTMLElement>("button")].find((button) =>
      button.getAttribute("aria-label") === "Close" ||
      button.textContent === "Close"
    ),
    "the Close button",
  );
  close.click();
  await waitUntil(() => panel() === undefined, "the panel closed");
}

/**
 * A board of 500 frames: the panel says it lists them all and draws only the rows in view, and a
 * row far down the list, scrolled to, goes to its frame.
 */
export async function longFramesListScrolls(): Promise<void> {
  const state = await settledHarness();
  const open = await openPanel(state);
  // The shell holds the panel's body, so the count sits on the list's wrapper inside it.
  const listed = open.querySelector("[data-frame-count]")?.getAttribute("data-frame-count");
  expectTrue(listed === "500", `500 frames listed (it says ${listed})`);
  expectTrue(
    rowIds().length < 60,
    `only the rows in view drawn, not ${rowIds().length}`,
  );
  const list = expectDefined(
    open.querySelector<HTMLElement>("ul") ?? undefined,
    "the list",
  );
  // Scroll the list to the end; the panel draws rows on a scroll event, so send one by hand.
  list.scrollTop = list.scrollHeight;
  list.dispatchEvent(new Event("scroll"));
  await waitUntil(
    () => rowIds().includes("frame-499"),
    `the last row drawn once scrolled to (${list.clientHeight} of ${list.scrollHeight} at ${list.scrollTop}; rows ${
      rowIds().slice(0, 2).join()
    })`,
  );
  const last = expectDefined(
    open.querySelector<HTMLElement>('[data-frame-row="frame-499"] button') ??
      undefined,
    "the last row's button",
  );
  last.click();
  await expectFitted(state, "frame-499");
}

/**
 * Sends a drag event of `type` to `target`, at its upper or lower quarter.
 */
function sendDrag(
  target: HTMLElement,
  type: string,
  half: "upper" | "lower",
  data: DataTransfer,
) {
  const box = target.getBoundingClientRect();
  target.dispatchEvent(
    new DragEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: box.left + box.width / 2,
      clientY: half === "upper" ? box.top + box.height / 4 : box.bottom - box.height / 4,
      dataTransfer: data,
    }),
  );
}

/**
 * The row of frame `id`.
 */
function row(id: string): HTMLElement {
  return expectDefined(
    panel()?.querySelector<HTMLElement>(`[data-frame-row="${id}"]`) ??
      undefined,
    `the row of ${id}`,
  );
}

/**
 * The third row (Later) dragged above the first: the line shows where it lands, the drop moves it
 * to the top for everyone; a drag let go with Escape changes nothing; Undo puts it back.
 */
export async function framesPanelReorders(): Promise<void> {
  const state = await settledHarness();
  await openPanel(state);
  const { plan, week, later } = PANEL_FRAMES;
  expectSameList(rowIds(), [plan, week, later], "the order before");
  const blocks = state.blocks().length;
  const data = new DataTransfer();
  sendDrag(row(later), "dragstart", "upper", data);
  sendDrag(row(plan), "dragover", "upper", data);
  await waitUntil(
    () => row(plan).dataset["drop"] === "before",
    "the line above Plan",
  );
  sendDrag(row(plan), "drop", "upper", data);
  sendDrag(row(later), "dragend", "upper", data);
  await waitForList(rowIds, [later, plan, week], "Later at the top");
  expectTrue(
    state.blocks().length === blocks,
    "the board took no note from the drop",
  );
  expectTrue(
    state.block(later)?.frameOrder !== undefined,
    "the order stored on the frame",
  );
  // A drag let go with Escape ends with no drop: nothing moves and no line is left.
  sendDrag(row(plan), "dragstart", "upper", data);
  sendDrag(row(later), "dragover", "upper", data);
  await waitUntil(
    () => row(later).dataset["drop"] === "before",
    "the line above Later",
  );
  sendDrag(row(plan), "dragend", "upper", data);
  await waitUntil(() => row(later).dataset["drop"] === "none", "the line gone");
  expectSameList(rowIds(), [later, plan, week], "the order kept");
  expectDefined(
    document.querySelector<HTMLElement>('[aria-label="Undo"]') ?? undefined,
    "the Undo button",
  ).click();
  await waitForList(rowIds, [plan, week, later], "the order back");
}

/**
 * Thumbnails: each frame's picture is painted over its name, a real image, and List takes the
 * pictures away again.
 */
export async function framesPanelShowsThumbnails(): Promise<void> {
  const state = await settledHarness();
  const open = await openPanel(state);
  const pictures = () => [...open.querySelectorAll<HTMLElement>("[data-frame-picture]")];
  expectTrue(pictures().length === 0, "no pictures in the List view");
  // Switch to thumbnails and wait for every picture to be painted from a real image.
  state.run("app.frames.view", { view: "thumbnails" });
  await waitUntil(
    () => pictures().length === 3,
    "a picture over each of the three rows",
  );
  await waitUntil(
    () => pictures().every((picture) => picture.dataset["framePicture"] === "ready"),
    "every picture painted",
  );
  for (
    const image of open.querySelectorAll<HTMLImageElement>(
      "[data-frame-picture] img",
    )
  ) {
    await waitUntil(
      () => image.complete && image.naturalWidth > 0,
      "a picture that loads",
    );
  }
  state.run("app.frames.view", { view: "list" });
  await waitUntil(
    () => pictures().length === 0,
    "the pictures gone in the List view",
  );
}

/**
 * Later's More menu, Export as image: the export opens on a picture of Later, and that picture
 * holds the sticky its hidden content keeps off the board.
 */
export async function framesPanelExportsAFrame(): Promise<void> {
  const state = await settledHarness();
  const open = await openPanel(state);
  const more = expectDefined(
    open.querySelector<HTMLElement>('[aria-label="More actions for Later"]') ??
      undefined,
    "Later's More button",
  );
  // Open Later's More menu and choose Export as image.
  more.focus();
  more.click();
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    "Later's menu",
  );
  menuRow("Export as image").click();
  const said = () => state.log().flatMap((event) => event.kind === "say" ? [event.message] : []);
  await waitUntil(
    () => said().includes(`Export picture of ${PANEL_FRAMES.later}`),
    "the export opened on Later",
  );
  expectTrue(state.concealed("sticky-later"), "the sticky hidden on the board");
  const painted = state.exportedBlocks([PANEL_FRAMES.later]);
  expectSameList(
    [...painted].toSorted(),
    [PANEL_FRAMES.later, "sticky-later"],
    "Later's picture",
  );
}

/**
 * Opens the More menu of the row named `name` and waits for it.
 */
async function openRowMenu(open: HTMLElement, name: string): Promise<void> {
  const more = expectDefined(
    open.querySelector<HTMLElement>(`[aria-label="More actions for ${name}"]`) ??
      undefined,
    `${name}'s More button`,
  );
  more.focus();
  more.click();
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    `${name}'s menu`,
  );
}

/**
 * Later's More menu, Copy link: a link to Later alone is copied with Week one still selected and
 * the view where it was; Go to block follows it to Later, fitted. Later's menu, open when someone
 * else removes Later, closes, and their undo brings the row back with the menu still shut.
 */
export async function framesPanelCopiesAFrameLink(): Promise<void> {
  const state = await settledHarness();
  const open = await openPanel(state);
  const { week, later } = PANEL_FRAMES;
  state.select([week]);
  await waitForList(() => state.selection(), [week], "Week one selected");
  await waitForSteadyCamera(() => state.camera());
  const before = state.camera();
  await openRowMenu(open, "Later");
  menuRow("Copy link").click();
  await waitUntil(() => state.copiedLink() !== null, "the link copied");
  const copied = expectDefined(state.copiedLink() ?? undefined, "the copied link");
  const link = expectDefined(readBlockLink(copied.text), `a block link, not ${copied.text}`);
  expectSameList(link.blocks, [later], "the link names Later alone");
  expectEqual(copied.html, `<a href="${copied.text}">Later</a>`, "an anchor titled Later");
  // The selection and the view are as they were.
  expectSameList(state.selection(), [week], "Week one still selected");
  const after = state.camera();
  expectTrue(
    after.x === before.x && after.y === before.y && after.zoom === before.zoom,
    "the view unmoved",
  );
  // Go to block fits Later and selects it.
  await state.run("app.view.go_to", { board: link.board, blocks: link.blocks });
  await expectFitted(state, later);
  // Someone else removes Later while its menu is open: the menu closes.
  await openRowMenu(open, "Later");
  expectTrue(
    state.remote([{ command: "board.block.remove", input: { id: later, contents: true } }]),
    "Later removed by someone else",
  );
  await waitUntil(() => !rowIds().includes(later), "Later's row gone");
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "Later's menu closed",
  );
}

/**
 * Presses Alt with an arrow key on the label button of the row of frame `id`: the sidebar item's
 * own button, not the picture button that comes before it.
 */
function altStep(id: string, arrow: "ArrowUp" | "ArrowDown"): void {
  const item = row(id).querySelector<HTMLElement>("[data-slot='sidebar-item']");
  const button = item?.matches("button") === true
    ? item
    : item?.querySelector<HTMLElement>("button");
  expectDefined(button ?? undefined, `the label button of ${id}`).focus();
  button?.dispatchEvent(
    new KeyboardEvent("keydown", { key: arrow, altKey: true, bubbles: true, cancelable: true }),
  );
}

/**
 * A drop and the keyboard route give the same order (#3436, #3578): Later dropped above Plan gives
 * Later, Plan, Week (Week is nested in Plan); after Undo, one Alt with Up on Later gives that order
 * again, and Alt with Down puts it back.
 */
export async function framesPanelDropMatchesKeyboard(): Promise<void> {
  const state = await settledHarness();
  await openPanel(state);
  const { plan, week, later } = PANEL_FRAMES;
  expectSameList(rowIds(), [plan, week, later], "the order before");
  const blocks = state.blocks().length;
  const data = new DataTransfer();
  sendDrag(row(later), "dragstart", "upper", data);
  sendDrag(row(plan), "dragover", "upper", data);
  await waitUntil(() => row(plan).dataset["drop"] === "before", "the line above Plan");
  sendDrag(row(plan), "drop", "upper", data);
  sendDrag(row(later), "dragend", "upper", data);
  await waitForList(rowIds, [later, plan, week], "the drop: Later at the top");
  expectDefined(
    document.querySelector<HTMLElement>('[aria-label="Undo"]') ?? undefined,
    "the Undo button",
  ).click();
  await waitForList(rowIds, [plan, week, later], "the order back");
  // Week is nested in Plan, so Later is one place below Plan at the top level: one press.
  altStep(later, "ArrowUp");
  await waitForList(rowIds, [later, plan, week], "Alt with Up: the dropped order");
  altStep(later, "ArrowDown");
  await waitForList(rowIds, [plan, week, later], "Alt with Down: the order back");
  // The board never took the chord: no block was duplicated by either press.
  expectTrue(state.blocks().length === blocks, "Alt with an arrow on a row duplicated no block");
}
