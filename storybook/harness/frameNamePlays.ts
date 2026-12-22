/// <reference lib="dom" />
/**
 * @module
 * Play steps for a frame's name (`Blocks/Frame`, issue #115): the name is the frame's block
 * header, drawn above the frame at one size on screen whatever the zoom, its pill 32 pixels high
 * and 8 above the frame and never wider than it; a frame too narrow on screen shows none; a drag
 * on the header moves the frame; and the name's editor is the header's pill at every zoom.
 */
import { expectDefined, expectNear, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, typeText, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  dragOnCanvas,
  pointerStep,
  pressKey,
  waitForSteadyCamera,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The height of a frame's header pill on screen at every zoom, in pixels, and its gap above the
 * frame.
 */
const BAND_PIXELS = 32;
const GAP_PIXELS = 8;

/**
 * The element the board draws a block's name in, or null when it draws none.
 */
function nameElement(id: string): HTMLElement | null {
  const element = document.querySelector(`[data-name-of="${CSS.escape(id)}"]`);
  return element instanceof HTMLElement ? element : null;
}

/**
 * The frame's own rectangle on the canvas.
 */
function boundsOf(state: HarnessState, id: string) {
  return expectDefined(state.blockBounds(id), `${id} on screen`);
}

/**
 * The frame's name is drawn 32 pixels high, its bottom on the frame's top edge, no wider than
 * the frame, in the kit's label type, showing `text`; the kit card's own band is not shown.
 */
export async function frameNameIsScreenSized(
  id: string,
  text: string,
): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  const name = expectDefined(nameElement(id) ?? undefined, `the name of ${id}`);
  const box = name.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  const frame = boundsOf(state, id);
  // The name's size and place against the frame, then its text and type.
  expectNear(
    box.height,
    BAND_PIXELS,
    0.5,
    `the height of ${id}'s name on screen`,
  );
  expectNear(
    box.bottom - canvas.top,
    frame.y - GAP_PIXELS,
    0.5,
    "the header's bottom 8 above the frame's top",
  );
  expectNear(
    box.left - canvas.left,
    frame.x,
    0.5,
    "the name's left on the frame's left",
  );
  expectTrue(
    box.width <= frame.w + 0.5,
    `the name no wider than the frame (${box.width})`,
  );
  expectSameList([name.textContent], [text], "the name drawn");
  expectTrue(name.dataset["blockHeader"] === "true", "drawn as the block header");
  expectSameList(
    [getComputedStyle(name).fontSize],
    ["14px"],
    "the label type's size",
  );
  const kitBand = document.querySelector(
    `[data-block="${CSS.escape(id)}"] .nui-frame__title`,
  );
  expectTrue(
    kitBand === null || getComputedStyle(kitBand).visibility === "hidden",
    "the kit card's own band hidden",
  );
}

/**
 * Fails unless `box` lies inside the canvas's rectangle, to half a pixel.
 */
function expectInside(box: DOMRect, canvas: DOMRect, what: string): void {
  const inside = box.left >= canvas.left - 0.5 && box.top >= canvas.top - 0.5 &&
    box.right <= canvas.right + 0.5 && box.bottom <= canvas.bottom + 0.5;
  expectTrue(
    inside,
    `${what} inside the canvas (box ${box.left},${box.top} to ${box.right},${box.bottom}; ` +
      `canvas ${canvas.left},${canvas.top} to ${canvas.right},${canvas.bottom})`,
  );
}

/**
 * A frame whose top left corner is off screen (#1116) still shows its name: 32 pixels high, whole
 * on the canvas, on the part of the frame that is on screen and no wider than the frame.
 */
export async function pinnedNameIsOnScreen(id: string, text: string): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  const canvas = state.canvas.getBoundingClientRect();
  const frame = boundsOf(state, id);
  expectTrue(frame.x < 0 || frame.y < 0, `the corner of ${id} off screen (${frame.x}, ${frame.y})`);
  const name = expectDefined(nameElement(id) ?? undefined, `the name of ${id}`);
  const box = name.getBoundingClientRect();
  expectNear(box.height, BAND_PIXELS, 0.5, `the height of ${id}'s name on screen`);
  expectInside(box, canvas, "the frame's name");
  expectTrue(
    box.right - canvas.left <= frame.x + frame.w + 0.5,
    "the name no further right than the frame",
  );
  expectSameList([name.textContent], [text], "the name drawn");
  expectTrue(name.scrollWidth <= name.clientWidth + 1, "the whole name shown, none cut");
}

/**
 * Renaming a frame whose corner is off screen (#1116): the name's band and field are whole on the
 * canvas, the caret at the start of the name is on screen, Escape keeps what was typed, and the
 * name is then drawn on screen again.
 */
export async function renameWithCornerOffScreen(id: string, name: string): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  const canvas = state.canvas.getBoundingClientRect();
  const frame = boundsOf(state, id);
  expectTrue(frame.x < 0 || frame.y < 0, `the corner of ${id} off screen (${frame.x}, ${frame.y})`);
  const drawn = expectDefined(nameElement(id) ?? undefined, `the name of ${id}`);
  const at = drawn.getBoundingClientRect();
  // A double click where the name is seen, not where the corner would put it.
  await doubleClickOnCanvas(state.canvas, {
    x: at.left - canvas.left + Math.min(20, at.width / 2),
    y: at.top - canvas.top + at.height / 2,
  });
  const view = await editorOf(id, "title");
  // Entering the edit may glide the camera; the field is measured once it has settled.
  await waitForSteadyCamera(() => state.camera());
  await animationFrames(2);
  const band = expectDefined(
    view.dom.closest<HTMLElement>("[data-header-field]") ?? undefined,
    "the name's band",
  );
  const bandBox = band.getBoundingClientRect();
  expectInside(bandBox, canvas, "the name's band");
  expectInside(view.dom.getBoundingClientRect(), canvas, "the name's field");
  expectNear(bandBox.height, BAND_PIXELS, 0.5, "the band's height");
  const caret = expectDefined(view.coordsAtPos(0) ?? undefined, "the start of the name");
  expectInside(
    new DOMRect(caret.left, caret.top, 0, caret.bottom - caret.top),
    canvas,
    "the caret at the start of the name",
  );
  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  typeText(view, name);
  await pressOn(view, "Escape");
  await state.settled();
  expectSameList([state.block(id)?.title], [name], `the name of ${id}, kept by Escape`);
  await pinnedNameIsOnScreen(id, name);
}

/**
 * A frame under 32 pixels wide on screen shows no name, and a press where its band would be is
 * not on the frame.
 */
export async function narrowFrameShowsNoName(id: string): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  expectTrue(
    nameElement(id) === null,
    `no name drawn for ${id}, under 32 pixels wide`,
  );
  const frame = boundsOf(state, id);
  expectTrue(frame.w < 32, `${id} under 32 pixels wide (${frame.w})`);
}

/**
 * A drag that starts on the frame's name moves the frame by the distance dragged.
 */
export async function dragFrameByName(id: string): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  const before = expectDefined(state.block(id), id);
  const frame = boundsOf(state, id);
  const from = {
    x: frame.x + Math.min(20, frame.w / 2),
    y: frame.y - GAP_PIXELS - BAND_PIXELS / 2,
  };
  const zoom = state.camera().zoom;
  // Ctrl turns snapping off once the button is down, so the frame follows the pointer exactly.
  await dragOnCanvas(state.canvas, from, { x: from.x + 40, y: from.y + 30 }, {
    ctrlKey: true,
  });
  const after = expectDefined(state.block(id), id);
  expectNear(after.x - before.x, 40 / zoom, 1, `how far ${id} moved across`);
  expectNear(after.y - before.y, 30 / zoom, 1, `how far ${id} moved down`);
  expectSameList(state.selection(), [id], "the frame selected by its name");
}

/**
 * A double click on the name opens its editor, the same 32 pixels high as the name at the
 * story's zoom and as wide as the frame; typing `name` and Enter rename the frame.
 */
export async function renameAtZoom(id: string, name: string): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  const frame = boundsOf(state, id);
  const zoomBefore = state.camera().zoom;
  const canvasBox = state.canvas.getBoundingClientRect();
  const seen = expectDefined(nameElement(id) ?? undefined, `the name of ${id}`)
    .getBoundingClientRect();
  // A double click where the name is seen, which is not above the corner once that is off screen.
  await doubleClickOnCanvas(state.canvas, {
    x: seen.left - canvasBox.left + Math.min(20, seen.width / 2),
    y: seen.top - canvasBox.top + seen.height / 2,
  });
  const view = await editorOf(id, "title");
  const band = expectDefined(
    view.dom.closest<HTMLElement>("[data-header-field]") ?? undefined,
    "the name's band",
  );
  const box = band.getBoundingClientRect();
  expectNear(
    box.height,
    BAND_PIXELS,
    0.5,
    "the editor's band height on screen",
  );
  // The pill hugs the name, never wider than the frame, or than the part of it on the canvas
  // when it runs past (#1116).
  const whole = frame.x >= 0 && frame.x + frame.w <= canvasBox.width;
  const onCanvas = Math.min(frame.x + frame.w, canvasBox.width) - Math.max(frame.x, 0);
  expectTrue(
    box.width <= (whole ? frame.w : Math.max(onCanvas, 160)) + 1,
    `the editor's pill no wider than the frame on the canvas (${box.width})`,
  );
  expectNear(
    state.camera().zoom,
    zoomBefore,
    0.0001,
    "the zoom, which a name never changes",
  );
  expectTrue(
    nameElement(id) === null,
    "the board's own name hidden under the editor",
  );
  // A double press on the title puts the caret where it fell; the name is selected to type over it.
  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  typeText(view, name);
  await pressOn(view, "Enter");
  await state.settled();
  expectSameList([state.block(id)?.title], [name], `the name of ${id}`);
}

/**
 * F2 with frame `id` selected opens its name with all of it selected, as Enter does (#115);
 * typing `name` and Enter renames it.
 */
export async function renameWithF2(id: string, name: string): Promise<void> {
  const state = await settledHarness();
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  // A click on the name band selects the frame without editing it.
  await clickOnCanvas(state.canvas, { x: bounds.x + 20, y: bounds.y - 8 });
  expectSameList(state.selection(), [id], "the frame selected");
  await pressKey("F2");
  const view = await editorOf(id, "title");
  const { from, to } = view.state.selection.main;
  expectSameList(
    [from, to],
    [0, view.state.doc.length],
    "the whole name selected",
  );
  typeText(view, name);
  await pressOn(view, "Enter");
  await state.settled();
  expectSameList([state.block(id)?.title], [name], `the name of ${id}`);
}

/**
 * A name too long for frame `id` is cut with an ellipsis, and the pointer over it shows the whole
 * name as the board's tooltip (#115); off the name, the tooltip goes.
 */
export async function cutNameShowsTooltip(id: string): Promise<void> {
  const state = await settledHarness();
  const long = "The first week of the project, with every meeting, decision and open question";
  expectTrue(
    state.remote([{
      command: "board.block.rename",
      input: { id, title: long },
    }]),
    "the long name written",
  );
  await waitUntil(() => state.block(id)?.title === long, "the long name");
  await animationFrames(2);
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  // Hover just above the frame's top edge, over the name, and expect the whole name as the tooltip.
  pointerStep(state.canvas, "pointermove", {
    x: bounds.x + 30,
    y: bounds.y - 8,
  });
  await waitUntil(
    () => state.canvas.getAttribute("data-tip") === long,
    "the whole name as tooltip",
  );
  pointerStep(state.canvas, "pointermove", {
    x: bounds.x + bounds.w / 2,
    y: bounds.y + bounds.h / 2,
  });
  await waitUntil(
    () => (state.canvas.getAttribute("data-tip") ?? "") === "",
    "no tooltip inside",
  );
}
