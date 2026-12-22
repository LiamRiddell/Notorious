/// <reference lib="dom" />
/**
 * @module
 * Play steps for the shape stories (`Blocks/Shape`, #49, #63, #131): every one of the 124 outlines
 * (the reference whiteboard's 21 basic and nine flowchart ones) is on the board, each card drawn by
 * the shape's view with its outline named and its text shown as text, a shape dragged moves by the
 * distance dragged, the rail's Shapes flyout lists the reference whiteboard's five and More shapes,
 * the library it opens finds the hexagon by "hex" and adds one, and O adds an oval.
 */
import { SHAPE_TYPES } from "@notorious/model/blocks";
import { SHAPE, shapeTypeOf } from "@notorious/plugin-shapes/model";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import {
  expectDefined,
  expectEqual,
  expectSameList,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { dragCardMovesIt, settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, doubleClickOnCanvas, pressKey } from "./gestures.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { expectAddedInView, expectInView, newBlockInView } from "./placementChecks.ts";
import { openFlyout, railButton, railReady } from "./railPlays.ts";

/**
 * How many frames a play waits for the shape cards to appear before it fails.
 */
const APPEAR_FRAMES = 120;

/**
 * The card the card layer drew for a block, once it is there.
 */
async function cardOf(id: string): Promise<HTMLElement> {
  for (let frame = 0; frame < APPEAR_FRAMES; frame++) {
    const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
    if (card instanceof HTMLElement) return card;
    await animationFrames(1);
  }
  throw new StoryCheckError(`expected the card of ${id} to appear`);
}

/**
 * Checks the board holds one shape of each outline, and that each card is the shape's view's,
 * naming its outline and showing its text.
 */
export async function everyShapeDrawn(): Promise<void> {
  const state = await settledHarness();
  for (const shape of SHAPE_TYPES) {
    const id = `shape-${shape}`;
    const block = expectDefined(state.block(id), `the ${shape} shape`);
    expectSameList([block.kind], ["shape"], `the kind of ${id}`);
    // The library holds more outlines than fit the screen at this zoom, and the card layer
    // draws only the cards in view, so each shape is brought to the middle of the view first.
    const { zoom } = state.camera();
    state.setCamera({
      x: block.x + block.w / 2 - state.canvas.clientWidth / zoom / 2,
      y: block.y + block.h / 2 - state.canvas.clientHeight / zoom / 2,
      zoom,
    });
    const card = await cardOf(id);
    expectSameList(
      [card.dataset["kind"]],
      ["shape"],
      `the view that drew ${id}`,
    );
    const drawn = expectDefined(
      card.querySelector("[data-shape]") ?? undefined,
      `the shape inside ${id}`,
    );
    expectSameList(
      [drawn.getAttribute("data-shape")],
      [shape],
      `the outline ${id} names`,
    );
    const words = block.text.slice(0, 20);
    expectTrue(
      card.textContent?.includes(words) === true,
      `${id} to show its text`,
    );
  }
}

/**
 * Clicks the empty corner of the oval, which falls through to the board and selects nothing, then
 * its middle, which selects it (#53).
 */
export async function ovalCornerFallsThrough(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-circle";
  const bounds = expectDefined(state.blockBounds(id), "the oval on screen");
  await clickOnCanvas(state.canvas, { x: bounds.x + 3, y: bounds.y + 3 });
  await animationFrames(2);
  expectSameList(state.selection(), [], "a click in the oval's corner");
  await clickOnCanvas(state.canvas, {
    x: bounds.x + bounds.w / 2,
    y: bounds.y + bounds.h / 2,
  });
  await animationFrames(2);
  expectSameList(state.selection(), [id], "a click in the oval's middle");
}

/**
 * Checks every shape is on the board at a zoom where the scene draws them as plain tiles.
 */
export async function everyShapeFarOut(): Promise<void> {
  const state = await settledHarness();
  expectTrue(state.camera().zoom < 0.35, "the board to be shown below 35%");
  for (const shape of SHAPE_TYPES) {
    expectDefined(
      state.blockOnScreen(`shape-${shape}`),
      `the ${shape} shape on screen`,
    );
  }
}

/**
 * Drags the rhombus and checks the board moved it by the distance dragged.
 */
export async function dragMovesAShape(): Promise<void> {
  await dragCardMovesIt("shape-rhombus", { x: 140, y: 70 });
}

/**
 * Checks the Shapes slot keeps the tool's own name whatever it shows (`named`, #2310, as the
 * reference whiteboard's rail does) and keeps the preset `choice` picked, which the next click on
 * the board places.
 */
function expectShapeSlotKeeps(choice: string): void {
  expectEqual(
    railButton(SHAPE.kind).getAttribute("aria-label"),
    "Shapes and lines",
    "the slot's name",
  );
  expectTrue(
    String(useBoardStore.getState().railChoices[SHAPE.kind]).includes(choice),
    `${choice} kept as the slot's choice`,
  );
}

/**
 * Presses O, clicks the empty board, and checks one oval was added there and selected, with the
 * tool back on Select and the Shapes slot showing Oval (#63).
 */
export async function ovalByItsKey(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const before = new Set(state.blocks().map((block) => block.id));
  await pressKey("o");
  await waitUntil(
    () => useBoardStore.getState().tool === SHAPE.kind,
    "the shape tool",
  );
  expectShapeSlotKeeps("circle");
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, at);
  await waitUntil(
    () => state.blocks().length === before.size + 1,
    "the oval added",
  );
  const added = state.blocks().filter((block) => !before.has(block.id));
  const oval = expectDefined(added[0], "the oval");
  expectAddedInView(state, oval.id, "the oval");
  expectSameList(
    [oval.kind, shapeTypeOf(oval)],
    [SHAPE.kind, "circle"],
    "what O added",
  );
  expectEqual(useBoardStore.getState().tool, "select", "the tool after adding");
  // The edit the new shape opens is closed, so the next story starts at rest.
  await pressKey("Escape");
}

/**
 * The labels of the items in the open flyout or library.
 */
export function flyoutLabels(menu: HTMLElement): string[] {
  return [...menu.querySelectorAll("[data-flyout-item]")].map((item) =>
    item.textContent?.trim() ?? ""
  );
}

/**
 * Opens the Shapes flyout from its slot and checks its rows: the reference whiteboard's five, then
 * More shapes.
 */
export async function shapesFlyoutOpens(): Promise<void> {
  await settledHarness();
  await railReady();
  railButton(SHAPE.kind).click();
  await waitUntil(() => openFlyout() !== null, "the Shapes flyout");
  const labels = flyoutLabels(
    expectDefined(openFlyout() ?? undefined, "the Shapes flyout"),
  );
  expectTrue(
    labels.some((label) => label.startsWith("Rectangle")),
    "Rectangle is listed",
  );
  expectTrue(
    labels.some((label) => label.startsWith("Oval")),
    "Oval is listed",
  );
  expectTrue(
    !labels.some((label) => label.startsWith("Cloud")),
    "Cloud is in the library",
  );
  expectEqual(labels.at(-1), "More shapes", "More shapes last");
}

/**
 * The open shape library, or null.
 */
export function openLibrary(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-rail-library]");
}

/**
 * Opens the Shapes flyout, then More shapes, and answers the library once it is drawn.
 */
export async function libraryFromRail(): Promise<HTMLElement> {
  await railReady();
  railButton(SHAPE.kind).click();
  await waitUntil(() => openFlyout() !== null, "the Shapes flyout");
  const menu = expectDefined(openFlyout() ?? undefined, "the Shapes flyout");
  const more = [...menu.querySelectorAll<HTMLElement>("[data-flyout-item]")]
    .find((item) => item.textContent?.trim() === "More shapes");
  expectDefined(more, "the More shapes row").click();
  await waitUntil(() => openLibrary() !== null, "the shape library");
  await animationFrames(3);
  return expectDefined(openLibrary() ?? undefined, "the shape library");
}

/**
 * More shapes opens the library beside the rail: its search field first, with the keyboard in
 * it, then Recent (the oval, used first), the category picker on Basic, and Basic's outlines,
 * each drawn as itself; the flowchart's wait behind the picker (#994). Left open for the picture.
 */
export async function shapeLibraryOpens(): Promise<void> {
  await settledHarness();
  useBoardStore.getState().chooseVariant(SHAPE.kind, "circle");
  const library = await libraryFromRail();
  const search = library.querySelector("input[type='search']");
  expectTrue(search instanceof HTMLInputElement, "the search field");
  await waitUntil(
    () => document.activeElement === search,
    "the keyboard in the search field",
  );
  const text = library.textContent ?? "";
  for (const heading of ["Recent", "Basic"]) {
    expectTrue(text.includes(heading), `the ${heading} heading`);
  }
  const labels = flyoutLabels(library);
  expectEqual(labels[0], "Oval", "Recent first");
  expectEqual(
    labels.length,
    BASIC_OUTLINES + 1,
    "Basic's outlines, and the oval again",
  );
  expectTrue(
    !labels.includes("Decision"),
    "no flowchart tile until Flowchart is picked",
  );
  // The picker sits between Recent and the category's tiles.
  const picker = expectDefined(
    library.querySelector("[data-library-categories]") ?? undefined,
    "the category picker",
  );
  const tiles = [...library.querySelectorAll("[data-flyout-item]")];
  const [recent, first] = [tiles[0], tiles[1]];
  expectTrue(
    recent !== undefined && first !== undefined &&
      recent.getBoundingClientRect().bottom <=
        picker.getBoundingClientRect().top &&
      picker.getBoundingClientRect().bottom <=
        first.getBoundingClientRect().top,
    "Recent, then the picker, then the tiles",
  );
  // The search field sits above the tiles.
  const firstTile = expectDefined(
    library.querySelector("[data-flyout-item]") ?? undefined,
    "a tile",
  );
  expectTrue(
    search.getBoundingClientRect().bottom <=
      firstTile.getBoundingClientRect().top,
    "on top",
  );
}

/**
 * How many outlines are in the Basic category: the reference whiteboard's 21 basic shapes, but the
 * predefined process, which is listed with the flowchart.
 */
export const BASIC_OUTLINES = 20;

/**
 * How many outlines are in the Flowchart category: the reference whiteboard's 24, and the
 * predefined process.
 */
const FLOWCHART_OUTLINES = 25;

/**
 * The labels of the chosen category's tiles: the library's last flyout, under the picker, so
 * Recent's tiles are not counted.
 */
export function categoryLabels(library: HTMLElement): string[] {
  const flyouts = [
    ...library.querySelectorAll<HTMLElement>(".nui-tool-flyout"),
  ];
  return flyoutLabels(expectDefined(flyouts.at(-1), "the category's tiles"));
}

/**
 * Picks `category` from the library's picker (the rail's, or the shape type menu's, #1029): opens
 * its list, checks the option is drawn on top, then chooses it, and waits until a tile named
 * `shows` (one of the category's outlines) is listed.
 */
export async function pickCategory(
  library: HTMLElement,
  category: string,
  shows = "Decision",
): Promise<void> {
  const picker = expectDefined(
    library.querySelector<HTMLElement>("[data-library-categories]") ??
      undefined,
    "the category picker",
  );
  expectDefined(
    picker.querySelector<HTMLElement>("button") ?? undefined,
    "its trigger",
  ).click();
  const option = () =>
    [...picker.querySelectorAll<HTMLElement>(
      "[role='option'], [role^='menuitem']",
    )].find((each) => each.textContent?.trim() === category);
  await waitUntil(() => option() !== undefined, `the ${category} option`);
  const shown = expectDefined(option(), `the ${category} option`);
  // The open list is drawn over the tiles, so a person can see and press the option.
  const spot = shown.getBoundingClientRect();
  const top = document.elementFromPoint(
    spot.x + spot.width / 2,
    spot.y + spot.height / 2,
  );
  expectTrue(
    top !== null && shown.contains(top),
    `the ${category} option on top`,
  );
  shown.click();
  await waitUntil(
    () => categoryLabels(library).includes(shows),
    `${category}'s tiles`,
  );
}

/**
 * Picks Flowchart from the library's picker: its 25 outlines show and Basic's go; Database adds a
 * database where the board is clicked (#994).
 */
export async function databaseFromFlowchart(): Promise<void> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  const library = await libraryFromRail();
  await pickCategory(library, "Flowchart");
  // The picker now lists the flowchart's outlines and none of Basic's.
  const labels = categoryLabels(library);
  expectEqual(labels.length, FLOWCHART_OUTLINES, "the flowchart's outlines");
  expectTrue(!labels.includes("Hexagon"), "no Basic tile");
  // Picking the Database tile closes the library and arms the placement click.
  const database = [
    ...library.querySelectorAll<HTMLElement>("[data-flyout-item]"),
  ].find((each) => each.textContent?.includes("Database"));
  expectDefined(database, "the Database tile").click();
  await waitUntil(() => openLibrary() === null, "the library closed");
  // A click on the empty board drops the database there, and only one block is added.
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, at);
  await waitUntil(
    () => state.blocks().length === before.size + 1,
    "the database added",
  );
  const added = newBlockInView(state, before, "the database");
  expectSameList([added.kind, shapeTypeOf(added)], [
    SHAPE.kind,
    "flow_chart_magnetic_disk",
  ], "it");
  await pressKey("Escape");
}

/**
 * Searches the library for "hex", which finds the hexagon and the preparation, picks the hexagon,
 * and clicks the empty board, which adds a hexagon there with the tool back on Select (#131).
 */
export async function hexagonFromLibrary(): Promise<void> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  const library = await libraryFromRail();
  const search = library.querySelector("input[type='search']");
  expectTrue(search instanceof HTMLInputElement, "the search field");
  typeInto(search, "hex");
  await waitUntil(
    () => flyoutLabels(library).length === 2,
    "two outlines found",
  );
  expectSameList(
    flyoutLabels(library),
    ["Hexagon", "Preparation"],
    "what hex finds",
  );
  // A key typed in the search picks no tool: H is the hand only on the board.
  search.dispatchEvent(
    new KeyboardEvent("keydown", { key: "h", code: "KeyH", bubbles: true }),
  );
  await animationFrames(2);
  expectEqual(
    useBoardStore.getState().tool,
    SHAPE.kind,
    "the tool while typing",
  );
  const hexagon = [...library.querySelectorAll<HTMLElement>("[data-flyout-item]")][0];
  expectDefined(hexagon, "the Hexagon tile").click();
  await waitUntil(() => openLibrary() === null, "the library closed");
  await waitUntil(
    () => useBoardStore.getState().tool === SHAPE.kind,
    "the shape tool",
  );
  expectShapeSlotKeeps("hexagon");
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, at);
  await waitUntil(
    () => state.blocks().length === before.size + 1,
    "the hexagon added",
  );
  const added = newBlockInView(state, before, "the hexagon");
  expectSameList(
    [added.kind, shapeTypeOf(added)],
    [SHAPE.kind, "hexagon"],
    "what was added",
  );
  expectEqual(
    useBoardStore.getState().railRecent[SHAPE.kind]?.[0],
    "hexagon",
    "Recent",
  );
  await pressKey("Escape");
}

/**
 * Selects the rectangle, types "Hello" over its text, presses Escape, and checks the shape holds
 * "Hello" and is still selected (#68).
 */
export async function helloInARectangle(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-rectangle";
  expectInView(state, id, "the rectangle the story types over");
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id} on screen`),
  );
  expectSameList(state.selection(), [id], "the rectangle selected");
  await pressKey("H");
  const view = await editorOf(id);
  typeText(view, "ello");
  expectSameList([view.state.doc.toString()], ["Hello"], "the edit");
  await pressOn(view, "Escape");
  await state.settled();
  expectSameList([state.block(id)?.text], ["Hello"], "the rectangle's text");
  expectSameList(state.selection(), [id], "the rectangle still selected");
}

/**
 * A double click in the oval opens its text in the oval's text box, inside its outline (#68).
 */
export async function ovalEditsInItsTextBox(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-circle";
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await doubleClickOnCanvas(state.canvas, middle);
  const view = await editorOf(id);
  const bounds = expectDefined(state.blockBounds(id), `${id}'s bounds`);
  const editor = view.dom.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  // The editor sits inside the oval's box, narrower than it, as its text box is.
  expectTrue(editor.width < bounds.w, "the editor narrower than the oval");
  expectTrue(
    editor.left - canvas.left >= bounds.x,
    "the editor inside the oval's left edge",
  );
  await pressOn(view, "Escape");
  await state.settled();
}
