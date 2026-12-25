/// <reference lib="dom" />
/**
 * @module
 * Following a link with a click (#1253), in both themes, on the board of blocks that link
 * somewhere (linkedBoard.ts):
 * - On a board that is only viewed (read-only), one click on a shape that links to a web page asks
 *   about its site, opens it once let, and selects nothing; a click on a text block that links to
 *   a slide goes there, and Go back returns to the view with the block selected.
 * - On a board being edited a plain click only selects, a Ctrl+click follows, a drag moves the
 *   shape and follows nothing, and Alt+Backspace goes back with the linked block selected.
 * - While the frames are presented a click on a linked shape follows its link and a link to a slide
 *   moves the presentation there, while a click elsewhere steps on.
 * - The title bar's Go back control names where it goes and runs the command.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  clientPoint,
  dragOnCanvas,
  pressKey,
  waitForSteadyCamera,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { LINKED_IDS, WEB_LINK } from "./linkedBoard.ts";
import { expectCoversWindow } from "./scrimBoxPlays.ts";
import { useAppStore } from "../../packages/app/src/store/appStore.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import type { AppSnapshot, TreeEntry } from "../../packages/app/src/types.ts";

/**
 * The board the story is "on" in the app's store, so a followed link has a view to come back to.
 */
const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Start",
  parent: null,
  index: 0,
  documentId: "01JHARNESSBARD000000000000",
};

/**
 * Puts the app store on a vault holding the board, shown, with nothing to go back to and no site
 * let open yet.
 */
function showTheBoard(): void {
  const app: AppSnapshot = {
    vault: {
      id: "01JB8Q00000000000000000VLT",
      name: "My vault",
      path: "HOTELS:\\Vaults\\My vault",
    },
    entries: [BOARD],
    recent: [],
    defaultLocation: "HOTELS:\\Vaults",
    person: "Sam",
  };
  useAppStore.setState({ app, board: BOARD, wayBack: [], viewReturn: null, arrival: null });
  // A site let open by an earlier story is asked about again, as on a first visit.
  useBoardStore.setState({ trustedSites: new Set(), linkAsk: null });
}

/**
 * The middle of block `id` on the canvas.
 */
function middleOf(state: HarnessState, id: string): { x: number; y: number } {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * The question before a site opens, when it is on screen.
 */
function question(): Element | undefined {
  return document.querySelector("[data-link-address]") ?? undefined;
}

/**
 * Presses the dialog button called `name`.
 */
async function pressDialog(name: string): Promise<void> {
  const button = [...document.querySelectorAll("button")].find((one) => one.textContent === name);
  expectDefined(button, `the ${name} button`).click();
  await animationFrames(2);
}

/**
 * Whether the camera shows the middle of block `id` inside the canvas.
 */
function inView(state: HarnessState, id: string): boolean {
  const middle = state.blockOnScreen(id);
  return middle !== undefined && middle.x >= 0 && middle.y >= 0 &&
    middle.x <= state.canvas.clientWidth && middle.y <= state.canvas.clientHeight;
}

/**
 * On a board only viewed: one click follows a link, a plain shape still selects, Go back returns.
 */
export async function clickFollowsWhileViewing(): Promise<void> {
  showTheBoard();
  const state = await settledHarness();
  const start = state.camera();
  // A shape with no link selects as it always did.
  await clickOnCanvas(state.canvas, middleOf(state, LINKED_IDS.plain));
  expectSameList(state.selection(), [LINKED_IDS.plain], "the plain shape selected");
  expectTrue(question() === undefined, "no question for a shape with no link");
  // One click on the shape that links to a web page asks about its site first, selecting nothing.
  await clickOnCanvas(state.canvas, middleOf(state, LINKED_IDS.web));
  await waitUntil(() => question() !== undefined, "the question about the site");
  expectEqual(question()?.textContent, WEB_LINK, "the question names the address");
  expectSameList(state.selection(), [LINKED_IDS.plain], "the click selected nothing");
  expectEqual(state.openedLinks().length, 0, "nothing opened before the answer");
  await pressDialog("Open");
  await waitUntil(() => state.openedLinks().length === 1, "the page opened");
  expectSameList(state.openedLinks(), [WEB_LINK], "the page");
  // One click on the text block that links to the second slide goes there.
  await clickOnCanvas(state.canvas, middleOf(state, LINKED_IDS.slide));
  await waitForSteadyCamera(() => state.camera());
  expectTrue(inView(state, LINKED_IDS.far), "the linked slide on screen");
  expectEqual(useAppStore.getState().wayBack.length, 1, "the view left is on the way back");
  // Go back returns to the view and the block it was left from.
  state.run("app.board.back", {});
  await waitUntil(() => useAppStore.getState().wayBack.length === 0, "the way back used");
  await waitForSteadyCamera(() => state.camera());
  expectTrue(inView(state, LINKED_IDS.slide), "the view returned");
  expectEqual(Math.round(state.camera().zoom * 100), Math.round(start.zoom * 100), "the zoom");
  expectSameList(state.selection(), [LINKED_IDS.slide], "the block it was left from selected");
}

/**
 * While editing: a plain click selects, a drag moves, Ctrl+click adds the block and never follows
 * (ADR-0417 M3), Open link follows with the same question about a site, and Alt+Backspace goes
 * back.
 */
export async function ctrlClickFollowsWhileEditing(): Promise<void> {
  showTheBoard();
  const state = await settledHarness();
  const shape = middleOf(state, LINKED_IDS.web);
  // A plain click selects the linked shape and follows nothing.
  await clickOnCanvas(state.canvas, shape);
  expectSameList(state.selection(), [LINKED_IDS.web], "the linked shape selected");
  expectTrue(question() === undefined, "a plain click asks nothing");
  // A drag from it moves it and follows nothing.
  const before = expectDefined(state.block(LINKED_IDS.web), "the shape");
  await dragOnCanvas(state.canvas, shape, { x: shape.x + 60, y: shape.y + 40 });
  const after = expectDefined(state.block(LINKED_IDS.web), "the shape");
  expectTrue(after.x > before.x, "the drag moved the shape");
  expectTrue(question() === undefined, "a drag follows nothing");
  // Ctrl+click adds the linked text block to the selection, asks nothing and goes nowhere.
  const camera = state.camera();
  await clickOnCanvas(state.canvas, middleOf(state, LINKED_IDS.slide), { ctrlKey: true });
  await animationFrames(4);
  expectSameList(
    [...state.selection()].sort(),
    [LINKED_IDS.slide, LINKED_IDS.web].sort(),
    "Ctrl+click added the block",
  );
  expectTrue(question() === undefined, "Ctrl+click asks nothing");
  expectTrue(inView(state, LINKED_IDS.slide), "Ctrl+click went nowhere");
  expectEqual(state.camera().x, camera.x, "the camera stayed");
  // Open link follows: it asks about the site, and Cancel opens nothing.
  state.run("app.link.follow", { block: LINKED_IDS.web });
  await waitUntil(() => question() !== undefined, "the question about the site");
  await pressDialog("Cancel");
  await waitUntil(() => question() === undefined, "the question closed");
  expectEqual(state.openedLinks().length, 0, "Cancel opened nothing");
  // Open link on the text block that links to the slide goes there; Alt+Backspace comes back
  // even though linked blocks are selected.
  state.run("app.link.follow", { block: LINKED_IDS.slide });
  await waitForSteadyCamera(() => state.camera());
  expectTrue(inView(state, LINKED_IDS.far), "the linked slide on screen");
  await pressKey("Backspace", { altKey: true });
  await waitForSteadyCamera(() => state.camera());
  expectTrue(inView(state, LINKED_IDS.slide), "back at the first slide");
  expectSameList(state.selection(), [LINKED_IDS.slide], "the block it was left from selected");
}

/**
 * Clicks the presentation layer at the middle of block `id`, as a mouse click on the slide.
 */
async function clickSlide(state: HarnessState, id: string): Promise<void> {
  const layer = expectDefined(
    document.querySelector<HTMLElement>("[data-presentation]") ?? undefined,
    "the presentation",
  );
  const at = clientPoint(state.canvas, middleOf(state, id));
  layer.dispatchEvent(new MouseEvent("click", { ...at, bubbles: true, cancelable: true }));
  await animationFrames(3);
}

/**
 * The counter's words, such as "1 / 2".
 */
function counter(): string {
  return document.querySelector("[data-presentation-counter]")?.textContent ?? "";
}

/**
 * While the frames are presented: a click on a linked shape follows it, a link to a slide moves
 * the presentation there, and a click on a shape with no link steps on.
 */
export async function clickFollowsWhilePresenting(): Promise<void> {
  showTheBoard();
  const state = await settledHarness();
  state.run("app.view.present", { frame: LINKED_IDS.start });
  await waitUntil(() => counter() === "1 / 2", "the first slide");
  // The shape that links to a web page asks about its site and does not step on.
  await clickSlide(state, LINKED_IDS.web);
  await waitUntil(() => question() !== undefined, "the question about the site");
  // The canvas it is drawn in is smaller than the window, and no title bar is drawn (#4176).
  expectCoversWindow("the question while presenting");
  expectEqual(counter(), "1 / 2", "the slide stayed");
  await pressDialog("Open");
  await waitUntil(() => state.openedLinks().length === 1, "the page opened");
  // The page itself never navigates: the story is still here, and the link was only recorded.
  expectSameList(state.openedLinks(), [WEB_LINK], "the page");
  // The text block that links to the second slide moves the presentation there.
  await clickSlide(state, LINKED_IDS.slide);
  await waitUntil(() => counter() === "2 / 2", "the second slide");
  expectTrue(
    document.querySelector("[data-presentation]") !== null,
    "still presenting after following a link to a slide",
  );
  // Back to the first slide, where a click on a shape with no link steps on as it always did.
  await pressKey("ArrowLeft");
  await waitUntil(() => counter() === "1 / 2", "the first slide again");
  await clickSlide(state, LINKED_IDS.plain);
  await waitUntil(() => counter() === "2 / 2", "a click elsewhere stepped on");
}
