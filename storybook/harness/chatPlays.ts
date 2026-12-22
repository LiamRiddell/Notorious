/// <reference lib="dom" />
/**
 * @module
 * The checks of the agent chat stories (agent chat step 4): the bar at rest centered in the lane
 * with its inset registered, the bar growing into the panel with the composer the same element and
 * the same place, Escape and Ctrl+J and the title bar button, docking beside a board through its end
 * strip, the resize edge, full screen and back, the screens with no canvas, a layer that fails, the
 * shapes under reduced motion and the keys that reach every control. Each play reads only what a
 * person or a screen reader meets: the page's elements, their boxes and the focus.
 */
import { SIZE, SPACING } from "@notorious/ui";
import { useScreenFrameStore } from "../../packages/app/src/screenFrame.ts";
import { runChatCommand } from "../../packages/plugin-ai-agent/src/chatRun.ts";
import { chatStore } from "../../packages/plugin-ai-agent/src/chatStore.ts";
import { boardToScreen } from "@notorious/canvas";
import { boxesSettled } from "./boxesSettled.ts";
import { expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { expectFocusKept } from "./focusKept.ts";
import { waitForSteadyCamera } from "./gestures.ts";
import { readHarness } from "./harnessState.ts";
import type { PlayContext } from "./storyTypes.ts";
import { withReducedMotion } from "./storyMotion.ts";
import { panDrawsNoToolbar, selectNear } from "./toolbarPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";

type Context = PlayContext<ChatStoryArgs>;

/**
 * Waits until `check` holds or about two seconds have passed, since a shape settles over its motion.
 */
export async function until(check: () => boolean): Promise<boolean> {
  for (let tries = 0; tries < 40; tries++) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

/**
 * The chat's host, or null before it is drawn.
 */
export function host(context: Context): HTMLElement | null {
  return context.canvasElement.querySelector<HTMLElement>("[data-chat-host]");
}

/**
 * The composer's field, which is one element in every shape.
 */
export function field(context: Context): HTMLTextAreaElement | null {
  return context.canvasElement.querySelector<HTMLTextAreaElement>("[data-chat-composer] textarea");
}

/**
 * The shape the host says it is in.
 */
export function shapeOf(context: Context): string | null {
  return host(context)?.getAttribute("data-shape") ?? null;
}

/**
 * How long the board around the chat has to hear of its new shape before its boxes are watched, in
 * milliseconds: on a big board the toolbar has not begun to move in the first frames, and boxes
 * that have not begun look like boxes that have stopped.
 */
const SHAPE_HEARD_MS = 450;

/**
 * Waits for the chat to be in `shape`, for the board to hear of it, and then for the page's boxes to
 * stop moving: the same boxes, two frames in a row, within a limit, since a slow machine outran the
 * fixed time alone (#3936). Answers whether the chat is in `shape`.
 */
export async function settledIn(context: Context, shape: string): Promise<boolean> {
  const there = await until(() => shapeOf(context) === shape);
  await new Promise((resolve) => setTimeout(resolve, SHAPE_HEARD_MS));
  // A box that never stops ends the wait at its limit; the checks after the play judge it then.
  await boxesSettled();
  return there && shapeOf(context) === shape;
}

/**
 * The board's canvas in the window, or null for a screen without one.
 */
function canvas(context: Context): DOMRect | null {
  return context.canvasElement.querySelector(".nui-canvas")?.getBoundingClientRect() ?? null;
}

/**
 * Whether every block's box lies inside the board's canvas, so the leftmost and the rightmost are
 * neither under the docked column nor cut by its edge. A block is read from its card where cards
 * are drawn; zoomed out below the kit cards' level (a canvas of 200 pixels takes the board to a
 * third of its size) there is no card, and the scene's own blocks and camera say where each lies
 * (#3363). False while no block is drawn.
 */
function blocksInsideCanvas(context: Context): boolean {
  const area = canvas(context);
  if (area === null) return false;
  const boxes = [...context.canvasElement.querySelectorAll("[data-block]")].map((block) =>
    block.getBoundingClientRect()
  );
  if (boxes.length > 0) {
    return boxes.every((box) => box.left >= area.left - 1 && box.right <= area.right + 1);
  }
  const state = readHarness(globalThis);
  if (state === undefined || state.blocks().length === 0) return false;
  const camera = state.camera();
  const origin = state.canvas.getBoundingClientRect();
  return state.blocks().every((block) => {
    const left = origin.left + boardToScreen(camera, { x: block.x, y: block.y }).x;
    const right = origin.left + boardToScreen(camera, { x: block.x + block.w, y: block.y }).x;
    return left >= area.left - 1 && right <= area.right + 1;
  });
}

/**
 * The blocks on the board that lie outside the room beside the column by more than the kept margin
 * (`chrome-inset`, 8 pixels, ADR-0629), read from the scene's own blocks and camera, so a block the
 * board draws itself (a sticky, a frame) counts as well as the cards that are elements. Each is named
 * with how far it overhangs, in pixels; none when every block fits. Empty too while no block is drawn,
 * which the caller checks.
 */
function blocksOutsideRoom(context: Context): string[] {
  const area = canvas(context);
  const state = readHarness(globalThis);
  if (area === null || state === undefined) return ["no canvas or board"];
  const camera = state.camera();
  const origin = state.canvas.getBoundingClientRect();
  const margin = SPACING["chrome-inset"];
  const found: string[] = [];
  for (const block of state.blocks()) {
    const left = origin.left + boardToScreen(camera, { x: block.x, y: block.y }).x;
    const right = origin.left + boardToScreen(camera, { x: block.x + block.w, y: block.y }).x;
    const over = Math.max(area.left + margin - 1 - left, right - (area.right - margin + 1));
    if (over > 0) found.push(`${block.id} by ${Math.round(over)}`);
  }
  return found;
}

/**
 * Whether the drawn blocks, taken together, sit at the middle of the canvas beside the column to
 * within a tenth of its width (#3175): a board the camera refit from the canvas the strip had
 * narrowed sits half a strip off, far more than that. False while no block is drawn.
 */
function blocksCenteredInCanvas(context: Context): boolean {
  const area = canvas(context);
  if (area === null) return false;
  const boxes = [...context.canvasElement.querySelectorAll("[data-block]")].map((block) =>
    block.getBoundingClientRect()
  );
  if (boxes.length === 0) return false;
  const left = Math.min(...boxes.map((box) => box.left));
  const right = Math.max(...boxes.map((box) => box.right));
  const middle = (left + right) / 2;
  return Math.abs(middle - (area.left + area.right) / 2) <= area.width * 0.1;
}

/**
 * Presses `key` in the page the way a keyboard does, on `target`.
 */
function press(target: Element, key: string, modifiers: KeyboardEventInit = {}): void {
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }),
  );
}

/**
 * The bar at rest on a board: a form with the one field, centered on the canvas within a pixel,
 * its foot `chrome-inset` above the canvas's, its rectangle registered as a bottom inset, no pills,
 * and the title bar's button named and not pressed.
 */
export async function barRestsOnTheBoard(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "bar"), "the chat rests as the bar");
  const box = host(context)?.getBoundingClientRect();
  // The frame the layer was given is the canvas the bar is placed on.
  const given = useScreenFrameStore.getState().frame?.canvas;
  expectTrue(box !== undefined && given !== undefined, "the bar and the canvas are drawn");
  if (box === undefined || given === undefined) return;
  const area = { left: given.x, bottom: given.y + given.h, width: given.w };
  expectNear(box.width, SIZE["ask-bar-width"], 1, "the bar is ask-bar-width wide");
  expectNear(box.left + box.width / 2, area.left + area.width / 2, 1, "centered on the canvas");
  expectNear(area.bottom - box.bottom, SPACING["chrome-inset"], 1, "a chrome-inset above the foot");
  expectEqual(host(context)?.getAttribute("role"), "form", "the bar is a form");
  expectTrue(
    context.canvasElement.querySelector("[data-chat-pills]") === null,
    "the bar has no pills",
  );
  const button = context.canvasElement.querySelector("[data-chat-button]");
  expectEqual(button?.getAttribute("aria-label"), "Agent chat", "the button's name");
  expectEqual(button?.getAttribute("aria-pressed"), "false", "the button is not pressed");
  const insets = useScreenFrameStore.getState().frame?.insets.list() ?? [];
  const mine = insets.find((one) => one.edge === "bottom" && Math.abs(one.rect.w - box.width) < 1);
  expectTrue(mine !== undefined, "the bar's rectangle is registered as a bottom inset");
}

/**
 * After the bar grew into the panel the composer is where it was: the same left edge, foot and
 * width. The panel's composer carries the chips above its field, so its top rises by exactly the strip
 * they take and the field itself, which is anchored to the foot, stays where it was. Answers the
 * composer's box now.
 */
function composerStayedPut(
  context: Context,
  before: HTMLTextAreaElement,
  placed: DOMRect,
  fieldBottom: number,
): DOMRect {
  const after =
    context.canvasElement.querySelector("[data-chat-composer]")?.getBoundingClientRect() ??
      before.getBoundingClientRect();
  expectNear(after.left, placed.left, 1, "the composer did not move across");
  expectNear(after.bottom, placed.bottom, 1, "the composer did not move down");
  expectNear(after.width, placed.width, 1, "the composer kept its width");
  // The strip and the gap that holds it are all the composer grew by.
  const strip = context.canvasElement.querySelector("[data-chip-strip]")?.getBoundingClientRect();
  expectNear(
    placed.top - after.top,
    (strip?.height ?? 0) + SPACING["space-1"],
    1,
    "the composer grew upward by the chip strip and no more",
  );
  expectNear(before.getBoundingClientRect().bottom, fieldBottom, 1, "the field did not move");
  return after;
}

/**
 * Pressing the title bar button grows the bar into the panel: the composer's field is the same
 * element, still holds the keyboard, its draft and its selection, and has not moved; the panel is
 * `chat-panel-width` wide with the composer `space-2` inside it; the button is pressed.
 */
export async function expandKeepsTheComposer(context: Context): Promise<void> {
  // Put a draft and a selection in the bar, then press the title bar button.
  expectTrue(await settledIn(context, "bar"), "starts as the bar");
  const before = field(context);
  expectTrue(before !== null, "the field is drawn");
  if (before === null) return;
  chatStore.setDraft("keep this thought");
  await until(() => before.value === "keep this thought");
  before.setSelectionRange(5, 9);
  const frame = context.canvasElement.querySelector("[data-chat-composer]");
  const placed = frame?.getBoundingClientRect() ?? before.getBoundingClientRect();
  const fieldBottom = before.getBoundingClientRect().bottom;
  const button = context.canvasElement.querySelector<HTMLElement>("[data-chat-button]");
  button?.focus();
  button?.click();
  expectTrue(await settledIn(context, "floating"), "the bar grew into the panel");
  expectTrue(field(context) === before, "the composer's field is the same element");
  expectTrue(
    before.ownerDocument.activeElement === before,
    "the keyboard is in the field",
  );
  expectEqual(before.value, "keep this thought", "the draft is kept");
  expectEqual(
    `${before.selectionStart}-${before.selectionEnd}`,
    "5-9",
    "the selection is kept",
  );
  const after = composerStayedPut(context, before, placed, fieldBottom);
  const panel = host(context)?.getBoundingClientRect();
  expectNear(panel?.width ?? 0, SIZE["chat-panel-width"], 1, "the panel's width");
  await new Promise((resolve) => setTimeout(resolve, 500));
  expectEqual(
    host(context)?.getBoundingClientRect().height,
    panel?.height,
    "the panel's height does not change",
  );
  expectNear(
    (panel?.bottom ?? 0) - after.bottom,
    SPACING["space-2"],
    1,
    "the panel's foot is space-2 below the composer's",
  );
  expectEqual(
    context.canvasElement.querySelector("[data-chat-button]")?.getAttribute("aria-pressed"),
    "true",
    "the button is pressed",
  );
  expectEqual(host(context)?.getAttribute("role"), "complementary", "the panel is a complement");
}

/**
 * Escape inside the panel collapses it to the bar and gives the keyboard back to the button the
 * person pressed; the field is still the same element.
 */
export async function escapeCollapses(context: Context): Promise<void> {
  const button = context.canvasElement.querySelector<HTMLElement>("[data-chat-button]");
  expectTrue(await settledIn(context, "bar"), "starts as the bar");
  const before = field(context);
  button?.focus();
  button?.click();
  expectTrue(await settledIn(context, "floating"), "opened");
  const open = field(context);
  expectTrue(open !== null && open.ownerDocument.activeElement === open, "keyboard in the field");
  if (open !== null) press(open, "Escape");
  expectTrue(await settledIn(context, "bar"), "Escape collapsed the panel");
  expectTrue(field(context) === before, "the field is the same element after the round trip");
  if (button !== null) expectFocusKept(button, "the chat panel");
  expectTrue(
    button !== null && button.ownerDocument.activeElement === button,
    "the keyboard went back to the button",
  );
}

/**
 * The panel's pills dock it: the layout group is named, each button has its name, Dock docks.
 */
export async function pillsDockAndFloat(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "starts floating");
  // Pressing the canvas while the panel is open leaves it open (question 4 of the specification).
  const area = context.canvasElement.querySelector(".nui-canvas");
  const at = { bubbles: true, clientX: 300, clientY: 300 };
  area?.dispatchEvent(new PointerEvent("pointerdown", at));
  area?.dispatchEvent(new MouseEvent("mousedown", at));
  area?.dispatchEvent(new MouseEvent("mouseup", at));
  area?.dispatchEvent(new MouseEvent("click", at));
  await new Promise((resolve) => setTimeout(resolve, 250));
  expectEqual(shapeOf(context), "floating", "pressing the canvas leaves the panel open");
  // A person presses a pill with a pointer, so what is at its middle must be the pill itself.
  for (const pill of context.canvasElement.querySelectorAll("[data-chat-pill]")) {
    // The kit takes pointer events off a disabled button (New chat on an empty chat), by design.
    if (pill instanceof HTMLButtonElement && pill.disabled) continue;
    const box = pill.getBoundingClientRect();
    const hit = pill.ownerDocument.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    expectTrue(
      hit !== null && pill.contains(hit),
      `nothing covers the ${pill.getAttribute("data-chat-pill")} pill`,
    );
  }
  const groups = [...context.canvasElement.querySelectorAll("[data-pill-group]")];
  expectEqual(
    groups.map((group) => group.getAttribute("aria-label")).join(", "),
    "Chat, Chat layout",
    "the groups' names",
  );
  const names = [...context.canvasElement.querySelectorAll("[data-chat-pill]")].map((one) =>
    one.getAttribute("aria-label")
  );
  expectEqual(
    names.join(", "),
    "New chat, Dock to the side, Full screen, Collapse",
    "the panel's buttons",
  );
  // Escape on a focused pill leaves the chat as it does from the field.
  const collapse = context.canvasElement.querySelector<HTMLElement>("[data-chat-pill='collapse']");
  collapse?.focus();
  if (collapse !== null) press(collapse, "Escape");
  expectTrue(await settledIn(context, "bar"), "Escape on a pill collapsed the panel");
  runChatCommand("app.chat.expand", {});
  expectTrue(await settledIn(context, "floating"), "opened again");
  context.canvasElement.querySelector<HTMLElement>("[data-chat-pill='dock']")?.click();
  expectTrue(await settledIn(context, "docked"), "Dock docked the chat");
  const names2 = [...context.canvasElement.querySelectorAll("[data-chat-pill]")].map((one) =>
    one.getAttribute("aria-label")
  );
  expectEqual(
    names2.join(", "),
    "New chat, Float over the board, Full screen, Close",
    "the column's buttons",
  );
  context.canvasElement.querySelector<HTMLElement>("[data-chat-pill='float']")?.click();
  expectTrue(await settledIn(context, "floating"), "Float floated it again");
}

/**
 * Docked on a board: the column fills the window's end from under the title bar at the inspector's
 * width, the board's canvas ends where the column starts, the resize edge is a separator with its
 * values and steps by space-8 with the arrow keys, and full height.
 */
export async function dockedBesideTheBoard(context: Context): Promise<void> {
  // The column sits at the window's end, from the window's top to its foot, with the title bar
  // beside it (ADR-0631), and the canvas gives it room.
  expectTrue(await settledIn(context, "docked"), "the chat is docked");
  const column = host(context)?.getBoundingClientRect();
  const page = context.canvasElement.ownerDocument.documentElement;
  const mirrored = context.canvasElement.ownerDocument.dir === "rtl";
  expectNear(column?.width ?? 0, SIZE["inspector-width"], 1, "the column's default width");
  expectNear(
    mirrored ? column?.left ?? 1 : (column?.right ?? 0) - page.clientWidth,
    0,
    1,
    "the column is at the window's end",
  );
  expectNear(column?.top ?? Number.NaN, 0, 1, "the column starts at the window's top");
  expectNear(column?.bottom ?? 0, page.clientHeight, 1, "and runs to the window's foot");
  // The bar gives the strip up once the dock settles, so its end edge is waited for.
  const barEnd = () => {
    const box = context.canvasElement.querySelector("[data-titlebar]")?.getBoundingClientRect();
    return box === undefined ? Number.NaN : box.right;
  };
  const columnEdge = column?.left ?? Number.NaN;
  // A story that names a screen size draws the page in a smaller body inside the real window (the
  // column is placed in the window), so the bar's edge is only read where the body is the window.
  const body = context.canvasElement.ownerDocument.body;
  if (body.clientWidth === page.clientWidth) {
    expectTrue(
      await until(() => Math.abs(barEnd() - columnEdge) <= 1),
      "the title bar ends at the column's edge",
    );
  }
  const area = canvas(context);
  expectTrue(
    await until(() =>
      mirrored
        ? (canvas(context)?.left ?? 0) >= (column?.right ?? 0) - 1
        : (canvas(context)?.right ?? Infinity) <= (column?.left ?? 0) + 1
    ),
    "the board's canvas shrank to the room beside the column",
  );
  expectTrue(area !== null, "the canvas is drawn");
  expectTrue(
    await until(() => blocksInsideCanvas(context)),
    "every block that was in view stays inside the canvas after the dock, at either side (#3095)",
  );
  const edge = context.canvasElement.querySelector<HTMLElement>("[data-chat-resize]");
  expectEqual(edge?.getAttribute("role"), "separator", "the edge is a separator");
  expectEqual(edge?.getAttribute("aria-valuenow"), String(SIZE["inspector-width"]), "its value");
  expectEqual(edge?.getAttribute("aria-valuemin"), String(SIZE["comments-panel-width"]), "min");
  expectEqual(edge?.getAttribute("aria-valuemax"), String(SIZE["inspector-width-max"]), "max");
  if (edge !== null && edge !== undefined) press(edge, mirrored ? "ArrowRight" : "ArrowLeft");
  expectTrue(
    await until(() => edge?.getAttribute("aria-valuenow") === String(SIZE["inspector-width"] + 32)),
    "an arrow key widens the column by space-8",
  );
  expectEqual(runChatCommand("app.chat.resize", { reset: true }).width, SIZE["inspector-width"]);
}

/**
 * The docked chat as above, and then the board centered in the room beside the column (#3175). Not
 * for the zoomed window, whose board is not fit to the room.
 */
export async function dockedAndCenteredBesideTheBoard(context: Context): Promise<void> {
  await dockedBesideTheBoard(context);
  expectTrue(
    await until(() => blocksCenteredInCanvas(context)),
    "the board is centered in the room beside the column, not left at half of it (#3175)",
  );
  await expectBoardKeepsToTheRoom(context);
}

/**
 * Waits for the board's camera to rest and for every block, read from the scene, to keep the
 * margin from the edges of the room beside the column (ADR-0629). A sticky or a frame is drawn by
 * the board, not an element, so the scene's own blocks are read.
 */
export async function expectBoardKeepsToTheRoom(context: Context): Promise<void> {
  const state = readHarness(globalThis);
  if (state !== undefined) await waitForSteadyCamera(() => state.camera());
  let outside: string[] = ["not read"];
  await until(() => (outside = blocksOutsideRoom(context)).length === 0);
  expectEqual(
    outside.join(", "),
    "",
    "no block reaches past the kept margin of the room beside the column (ADR-0629)",
  );
}

/**
 * Full screen: Ctrl+Shift+Enter in the chat fills everything under the title bar with the composer
 * the same element in a column no wider than `prompt-box-width`, and Escape returns to the panel.
 */
export async function fullScreenAndBack(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "starts floating");
  const before = field(context);
  before?.focus();
  if (before !== null) press(before, "Enter", { ctrlKey: true, shiftKey: true });
  expectTrue(await settledIn(context, "fullScreen"), "Ctrl+Shift+Enter went full screen");
  expectTrue(field(context) === before, "the composer is the same element in full screen");
  const area = host(context)?.getBoundingClientRect();
  const bar = context.canvasElement.querySelector("[data-titlebar]")?.getBoundingClientRect();
  const page = context.canvasElement.ownerDocument.documentElement;
  expectNear(area?.top ?? 0, bar?.bottom ?? 0, 2, "full screen starts under the title bar");
  expectNear(area?.width ?? 0, page.clientWidth, 2, "and fills the width");
  const composer = context.canvasElement.querySelector("[data-chat-composer]")
    ?.getBoundingClientRect();
  expectTrue(
    (composer?.width ?? Infinity) <= SIZE["prompt-box-width"] + 1,
    "the column is no wider than prompt-box-width",
  );
  expectTrue(before?.ownerDocument.activeElement === before, "the keyboard stays in the field");
  if (before !== null) press(before, "Escape");
  expectTrue(await settledIn(context, "floating"), "Escape returned to the panel");
  expectTrue(field(context) === before, "still the same element");
}

/**
 * A screen with no canvas in the mirrored language, the chat docked: the column is at the window's
 * left, its end, the screen's own content starts where the column ends, and the navigation panel
 * stays at the right edge, so the column never covers the page's start (#3117).
 */
export async function dockedMirroredBesideThePage(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the column is drawn");
  expectEqual(context.canvasElement.ownerDocument.dir, "rtl", "the page is written right to left");
  // The screen is looked up inside the wait, so a late mount is retried and not a timeout.
  expectTrue(
    await until(() => {
      const column = host(context)?.getBoundingClientRect();
      const screen = context.canvasElement.querySelector(".nui-dock__content")
        ?.getBoundingClientRect();
      return column !== undefined && screen !== undefined && column.left <= 1 &&
        screen.left >= column.right - 1;
    }),
    "the column is at the window's left edge and the screen starts where it ends",
  );
}

/**
 * A screen with no canvas: the chat is closed and draws nothing, the title bar button opens the
 * docked column beside the screen, Ctrl+J closes it, and the screen is laid out beside the column.
 */
export async function plainScreenDocks(context: Context): Promise<void> {
  // Closed draws nothing; the button opens the column; Ctrl+J closes and opens it again.
  const page = context.canvasElement.ownerDocument;
  expectTrue(
    await until(() => host(context) !== null),
    "the host is in the page",
  );
  expectEqual(getComputedStyle(host(context) ?? page.body).display, "none", "closed draws nothing");
  expectEqual(
    host(context)?.getAttribute("data-visible"),
    "false",
    "a region the ring passes over",
  );
  const button = context.canvasElement.querySelector<HTMLElement>("[data-chat-button]");
  button?.focus();
  button?.click();
  expectTrue(await settledIn(context, "docked"), "the button opened the docked chat");
  const column = host(context)?.getBoundingClientRect();
  const content = context.canvasElement.querySelector(".nui-dock__content")
    ?.getBoundingClientRect();
  const mirrored = page.dir === "rtl";
  expectTrue(
    mirrored
      ? Math.abs((content?.left ?? 0) - (column?.right ?? 1)) <= 1
      : Math.abs((content?.right ?? 0) - (column?.left ?? 1)) <= 1,
    `the screen ends where the column starts (screen ${content?.left}-${content?.right}, column ${column?.left}-${column?.right}, strip ${
      context.canvasElement.querySelector("[data-window-dock]")?.getBoundingClientRect().left
    })`,
  );
  expectEqual(
    context.canvasElement.querySelector("[data-chat-pill='float']"),
    null,
    "no Float without a canvas",
  );
  press(page.body, "j", { ctrlKey: true });
  expectTrue(await settledIn(context, "closed"), "Ctrl+J closed the chat");
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-window-dock]") === null),
    "the strip is given back",
  );
  press(page.body, "j", { ctrlKey: true });
  expectTrue(await settledIn(context, "docked"), "Ctrl+J opened it again");
}

/**
 * The layer that throws is replaced by its own card, the screen and the chat's strip are given
 * back, the keyboard is not dropped, and Try again draws the chat anew with its draft.
 */
export async function aFailedChatReleasesTheStrip(context: Context): Promise<void> {
  // Dock the chat with a draft, break the layer, and read what the window did about it.
  expectTrue(await settledIn(context, "bar"), "starts as the bar");
  chatStore.setDraft("not lost");
  runChatCommand("app.chat.dock", {});
  expectTrue(await settledIn(context, "docked"), "docked");
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-window-dock]") !== null),
    "the column holds the strip",
  );
  const page = context.canvasElement.ownerDocument;
  field(context)?.focus();
  const breakIt = Reflect.get(globalThis, "notoriousBreakChat");
  expectTrue(typeof breakIt === "function", "the story can break the layer");
  if (typeof breakIt === "function") breakIt();
  expectTrue(
    await until(() => context.canvasElement.querySelector("[role='alert']") !== null),
    "the card replaces the chat",
  );
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-window-dock]") === null),
    "the strip was given back",
  );
  expectTrue(
    page.activeElement !== null && page.activeElement !== page.body,
    "the keyboard is not dropped to the body",
  );
  expectTrue(
    context.canvasElement.querySelector("[data-titlebar]") !== null &&
      context.canvasElement.querySelector(".nui-canvas") !== null,
    "the title bar and the board still work",
  );
  const again = [...page.querySelectorAll("button")].find((one) =>
    one.textContent?.trim() === "Try again"
  );
  again?.click();
  expectTrue(await until(() => host(context) !== null), "Try again draws the chat anew");
  expectEqual(chatStore.snapshot().draft, "not lost", "the draft was kept");
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-window-dock]") !== null),
    "the docked column holds the strip again",
  );
}

/**
 * Under reduced motion every shape change is at its end state at once: no animation is running on
 * the host or its backplate a frame after the request.
 */
export async function reducedMotionJumps(context: Context): Promise<void> {
  await withReducedMotion(async () => {
    expectTrue(await settledIn(context, "bar"), "starts as the bar");
    const element = host(context);
    for (const command of ["app.chat.expand", "app.chat.dock", "app.chat.full_screen"]) {
      runChatCommand(command, {});
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      const running = (element?.getAnimations({ subtree: true }) ?? []).filter((one) =>
        one.playState === "running"
      );
      expectEqual(running.length, 0, `nothing animates after ${command}`);
    }
    expectEqual(shapeOf(context), "fullScreen", "and the chat is where it was asked to go");
  });
}

/**
 * Tab reaches every control of the shape in a sensible order, and F6's ring includes the chat as the
 * region named Chat when it is shown: its pills, the field; and the skip link goes to the field.
 */
export async function keyboardReachesEverything(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "starts floating");
  const region = context.canvasElement.querySelector("[data-region='chat']");
  expectTrue(region !== null && region.getAttribute("data-visible") !== "false", "a shown region");
  // A control that is disabled takes no keyboard: Send is one while the field is empty.
  const all = [
    ...(region?.querySelectorAll<HTMLElement>("button, textarea, [tabindex='0']") ?? []),
  ].filter((one) => !(one instanceof HTMLButtonElement && one.disabled));
  // The chip row is one stop with arrow keys, Delete and P inside it (composer stories play it),
  // so its other buttons are left out of the tab order on purpose and counted once here.
  const stops = all.filter((one) => one.closest("[data-chip-row]") === null);
  expectTrue(stops.length >= 4, "the three pills and the field are stops");
  expectTrue(stops.every((one) => one.tabIndex >= 0), "every control takes the keyboard");
  expectEqual(
    all.filter((one) => one.closest("[data-chip-row]") !== null && one.tabIndex >= 0).length,
    1,
    "the chip row is one stop",
  );
  const last = stops.at(-1);
  expectTrue(last?.tagName === "TEXTAREA", "the field comes after the pills");
  // With words in the field Send is the stop after it, so Tab then Enter sends from the keyboard.
  chatStore.setDraft("Hello");
  const send = () => region?.querySelector<HTMLButtonElement>("[data-chat-send]");
  expectTrue(
    await until(() => send()?.disabled === false),
    "Send takes the keyboard once there is something to send",
  );
  chatStore.setDraft("");
  const skip = context.canvasElement.querySelector<HTMLElement>("[data-skip-to-chat]");
  expectEqual(skip?.textContent?.trim(), "Skip to the agent chat", "the skip link's words");
  skip?.click();
  expectTrue(
    skip?.ownerDocument.activeElement === field(context),
    "the skip link puts the keyboard in the field",
  );
}

/**
 * The 10,000 block board with the chat in `shape`: the board is zoomed in to a block and the block
 * selected with the toolbar shown, as the toolbar's own story does, so the performance probe reads the
 * toolbar's placement with the chat present. A docked chat is waited for until the canvas has given
 * it room.
 */
export async function toolbarWithTheChat(context: Context, shape: string): Promise<void> {
  expectTrue(await settledIn(context, shape), `the chat is ${shape}`);
  if (shape === "docked") {
    const column = host(context)?.getBoundingClientRect();
    expectTrue(
      await until(() => (canvas(context)?.right ?? Infinity) <= (column?.left ?? 0) + 1),
      "the canvas has given the column its room",
    );
  }
  // An open panel covers the middle of the board and keeps the toolbar clear of it, so a block is
  // selected first and the panel opened after it; the probe then reads where the toolbar goes.
  if (shape === "floating") {
    runChatCommand("app.chat.collapse", {});
    expectTrue(await settledIn(context, "bar"), "the bar is at rest while a block is picked");
    await selectNear({ x: 0.5, y: 0.5 });
    runChatCommand("app.chat.expand", {});
    expectTrue(await settledIn(context, "floating"), "the panel opens over the selection");
    keyboardToTheBoard(context);
    return;
  }
  await panDrawsNoToolbar();
  keyboardToTheBoard(context);
}

/**
 * Gives the keyboard back to the board, as a person does after a look at the chat: the probe types
 * into the selected block, which a field in the chat would take instead.
 */
function keyboardToTheBoard(context: Context): void {
  const page = context.canvasElement.ownerDocument;
  if (page.activeElement instanceof HTMLElement && host(context)?.contains(page.activeElement)) {
    page.activeElement.blur();
  }
}
