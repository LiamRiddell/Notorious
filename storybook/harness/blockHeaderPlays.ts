/// <reference lib="dom" />
/**
 * @module
 * Play steps for the one block header (design specification §3.11): the header is drawn above
 * the block and outside it, 32 pixels high with its bottom 8 above the block's top edge and its
 * start on the block's start, its title in the 14 pixel label type, at every zoom; the kit
 * card draws no header row of its own; the 35% level of detail swap leaves it unchanged; and a
 * double click on the header renames the block where it is, with the caret at the click.
 */
import { expectDefined, expectNear, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, doubleClickOnCanvas } from "./gestures.ts";

/**
 * The header's pill height and its gap above the block, in screen pixels at every zoom.
 */
const PILL_PIXELS = 32;
const GAP_PIXELS = 8;

/**
 * The header's pill the board draws for block `id`, or null when it draws none.
 */
function headerOf(id: string): HTMLElement | null {
  const element = document.querySelector(
    `[data-name-of="${CSS.escape(id)}"][data-block-header="true"]`,
  );
  return element instanceof HTMLElement ? element : null;
}

/**
 * Block `id`'s header is the pill above it at one size on screen, showing `text` (or only its
 * icon when the block is too narrow for the title), and its card shows no header row.
 */
export async function blockHeaderIsScreenSized(
  id: string,
  text: string,
): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  const pill = expectDefined(headerOf(id) ?? undefined, `the header of ${id}`);
  const box = pill.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  const block = expectDefined(state.blockBounds(id), `${id} on screen`);
  expectNear(
    box.height,
    PILL_PIXELS,
    0.5,
    `the height of ${id}'s header on screen`,
  );
  // A header whose block's corner is off screen is pinned to the visible board instead.
  if (block.x >= 0 && block.y >= PILL_PIXELS + GAP_PIXELS) {
    expectNear(
      box.bottom - canvas.top,
      block.y - GAP_PIXELS,
      0.5,
      "8 pixels above the block",
    );
    expectNear(
      box.left - canvas.left,
      block.x,
      0.5,
      "the header's start on the block's",
    );
  }
  expectTrue(
    box.width <= Math.max(block.w, PILL_PIXELS) + 0.5,
    `no wider than ${id}`,
  );
  const title = expectDefined(
    pill.querySelector("[data-header-title]") ?? undefined,
    "the header's title",
  );
  expectSameList([title.textContent], [text], "the title drawn");
  expectSameList(
    [getComputedStyle(pill).fontSize],
    ["14px"],
    "the label type's size",
  );
  const kitHeader = document.querySelector(
    `[data-block="${CSS.escape(id)}"] .nui-item__header`,
  );
  expectTrue(
    kitHeader === null || getComputedStyle(kitHeader).display === "none",
    "the kit card's own header row hidden",
  );
}

/**
 * A double click inside block `id`'s header title, `named` today, opens its title field in the
 * header's place, with the caret where the click fell rather than at the end; typing a letter and
 * Escape keep it there, as one rename.
 */
export async function renameFromHeader(id: string, named: string): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  const pill = expectDefined(headerOf(id) ?? undefined, `the header of ${id}`);
  const title = expectDefined(
    pill.querySelector("[data-header-title]") ?? undefined,
    "the header's title",
  ).getBoundingClientRect();
  const before = pill.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  // Two characters into the title, well clear of either end.
  await doubleClickOnCanvas(state.canvas, {
    x: title.left - canvas.left + Math.min(16, title.width / 2),
    y: title.top - canvas.top + title.height / 2,
  });
  const view = await editorOf(id, "title");
  await waitUntil(() => view.hasFocus, "the title field focused");
  const field = expectDefined(
    view.dom.closest<HTMLElement>("[data-header-field]") ?? undefined,
    "the header's field",
  ).getBoundingClientRect();
  expectNear(field.top, before.top, 1, "the field where the header was, top");
  expectNear(field.left, before.left, 1, "the field where the header was, start");
  const caret = view.state.selection.main.head;
  expectTrue(caret > 0 && caret < named.length, `the caret at the click (${caret})`);
  typeText(view, "X");
  await pressOn(view, "Escape");
  await state.settled();
  const renamed = state.block(id)?.title ?? "";
  expectSameList([renamed.length], [named.length + 1], "one letter typed into the name");
  expectTrue(renamed.includes("X") && !renamed.endsWith("X"), `typed at the click (${renamed})`);
}

/**
 * The middle of block `id`'s header button `action` on the canvas, failing when it is not shown.
 */
function buttonOn(id: string, action: string, canvas: DOMRect): { x: number; y: number } {
  const button = document.querySelector<HTMLElement>(
    `[data-header-actions="${CSS.escape(id)}"] [data-header-action="${CSS.escape(action)}"]`,
  );
  const box = expectDefined(button ?? undefined, `the ${action} button of ${id}`)
    .getBoundingClientRect();
  expectTrue(box.width > 0, `the ${action} button of ${id} shown`);
  return { x: box.left - canvas.left + box.width / 2, y: box.top - canvas.top + box.height / 2 };
}

/**
 * Block `id` selected shows its header's action pill above its end corner; a press on the
 * chevron folds it and another unfolds it, and a press on More opens the block's menu.
 */
export async function headerActionsWork(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(4);
  const canvas = state.canvas.getBoundingClientRect();
  const block = expectDefined(state.blockBounds(id), `${id} on screen`);
  const more = buttonOn(id, "more", canvas);
  expectNear(more.y, block.y - 8 - 16, 1, "the action pill 8 above the block");
  expectTrue(more.x <= block.x + block.w, "the action pill no further than the block's end");
  await clickOnCanvas(state.canvas, buttonOn(id, "fold", canvas));
  await waitUntil(() => state.block(id)?.collapsed === true, `${id} folded by its chevron`);
  await animationFrames(4);
  await clickOnCanvas(state.canvas, buttonOn(id, "fold", canvas));
  await waitUntil(() => state.block(id)?.collapsed === false, `${id} unfolded by its chevron`);
  await animationFrames(4);
  await clickOnCanvas(state.canvas, buttonOn(id, "more", canvas));
  await waitUntil(() => document.querySelector('[role="menu"]') !== null, "the block's menu open");
}

/**
 * F2 with block `id` selected (`app.selection.rename`, §3.4) opens its title in the header's place
 * with the whole name, `named`, selected, so typing replaces it; Escape leaves it as it was.
 */
export async function renameByKey(id: string, named: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(4);
  state.run("app.selection.rename", {});
  const view = await editorOf(id, "title");
  await waitUntil(() => view.hasFocus, "the title field focused");
  const { from, to } = view.state.selection.main;
  expectSameList([from, to], [0, named.length], "the whole name selected");
  expectTrue(view.dom.closest("[data-header-field]") !== null, "the field in the header's place");
  await pressOn(view, "Escape");
  await state.settled();
  expectSameList([state.block(id)?.title ?? ""], [named], "the name kept");
}
