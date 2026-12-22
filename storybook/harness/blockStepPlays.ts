/// <reference lib="dom" />
/**
 * @module
 * Moving between blocks from the keyboard (#190), on the whole chrome over the small board (one
 * frame holding the rest): with the keyboard on the board, Tab selects the frame, Ctrl+Shift+Down
 * its children in reading order, Tab wraps to the first, a further Tab goes into that block's
 * header buttons and Escape back, Ctrl with an arrow steps among them and Shift+Enter goes back to
 * the frame, the keyboard staying on the board throughout. Tab anywhere else is the page's.
 */
import { readingOrder } from "@notorious/commands";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { railButtons, railReady } from "./railPlays.ts";
import { pressOnFocus } from "./regionPlays.ts";

/**
 * The small board's frame.
 */
const FRAME = "frame-trip";

/**
 * Whether the keyboard is on the board's own stop.
 */
const onBoard = () => document.activeElement?.hasAttribute("data-board-focus") === true;

/**
 * Tab on one selected block goes into its header's buttons, the block staying selected (design
 * 3.4); Escape goes back to the block, with the keyboard on the board.
 */
async function intoTheHeaderAndBack(
  state: Awaited<ReturnType<typeof settledHarness>>,
  block: readonly string[],
): Promise<void> {
  await pressOnFocus("Tab");
  expectSameList(state.selection(), block, "Tab into the header keeps the block selected");
  expectTrue(
    document.activeElement?.hasAttribute("data-header-button") === true,
    "the keyboard on one of the block's header buttons",
  );
  await pressOnFocus("Escape");
  expectTrue(onBoard(), "Escape gives the keyboard back to the board");
  expectSameList(state.selection(), block, "the block still selected");
}

/**
 * Tab, Ctrl+Shift+Down, Tab, Ctrl+Left and Shift+Enter on the board; Tab on the rail.
 */
export async function stepsByKeyboard(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const stop = expectDefined(
    document.querySelector<HTMLElement>("[data-board-focus]") ?? undefined,
    "the board's stop",
  );
  stop.focus();
  // Tab from nothing selects the top of the board's first block: the frame.
  expectTrue(await pressOnFocus("Tab"), "Tab taken on the board");
  expectSameList(state.selection(), [FRAME], "Tab selects the frame");
  // Into the frame: its children, in reading order.
  const children = readingOrder(
    state.blocks().filter((block) => block.parent === FRAME).map((block) => ({
      id: block.id,
      place: {
        x: block.x,
        y: block.y,
        w: block.w,
        h: block.h,
        parent: FRAME,
        z: block.z,
      },
    })),
  ).map((block) => block.id);
  await pressOnFocus("ArrowDown", { ctrlKey: true, shiftKey: true });
  expectSameList(
    state.selection(),
    children,
    "Ctrl+Shift+Down selects the children",
  );
  // Tab goes on from the last of them, wrapping to the first, then the second.
  await pressOnFocus("Tab");
  expectSameList(
    state.selection(),
    children.slice(0, 1),
    "Tab wraps to the first child",
  );
  await intoTheHeaderAndBack(state, children.slice(0, 1));
  // Ctrl with an arrow stays among the frame's children.
  await pressOnFocus("ArrowLeft", { ctrlKey: true });
  const [left] = state.selection();
  expectTrue(
    state.block(left ?? "")?.parent === FRAME,
    `Ctrl+Left stays in the frame: ${left}`,
  );
  // Shift+Enter goes back out to the frame, and the keyboard never left the board.
  await pressOnFocus("Enter", { shiftKey: true });
  expectSameList(state.selection(), [FRAME], "Shift+Enter selects the frame");
  expectTrue(onBoard(), "the keyboard stays on the board");
  // On the rail Tab is the page's: nothing is selected by it.
  expectDefined(railButtons()[0], "a rail button").focus();
  expectTrue(!(await pressOnFocus("Tab")), "Tab on the rail left to the page");
  expectSameList(state.selection(), [FRAME], "the selection kept");
}
