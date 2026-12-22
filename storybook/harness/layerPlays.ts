/// <reference lib="dom" />
/**
 * @module
 * Play steps for drawing a board's layers (#135, ADR-0134): a sticky on "Review" draws over a
 * sticky on Default although its key is lower, and a frame on "Review" with the sticky it holds
 * draws over Default too. Hidden, "Review" leaves the screen, a click and Select all; locked, its
 * blocks are left out of Select all and refuse a drag; moved under Default, it draws under it,
 * and a reload keeps all of it. The Layers panel (#140) does the same by hand: its plus adds a
 * layer, its eye hides one and its lock locks another, Move to layer in the right-click menu puts
 * a sticky on "Review", a click on a row makes the layer new stickies go on, Alt with Down moves a
 * row down and a double click renames it.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import type { Layer } from "@notorious/model/blocks";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  dragOnCanvas,
  pressKey,
  rightClickOnCanvas,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { LAYERS_STORY_LAYERS } from "./fixtures/structureBoards.ts";
import { menuOpen, menuPanels } from "./menuPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";

const DEFAULT_STICKY = "sticky-default";
const REVIEW_STICKY = "sticky-review";
const REVIEW_FRAME = "frame-review";
const FRAMED_STICKY = "sticky-framed";
const ON_REVIEW = [REVIEW_FRAME, REVIEW_STICKY, FRAMED_STICKY];

/**
 * A point on the board both stickies cover.
 */
const OVERLAP: Point = { x: 160, y: 120 };

/**
 * The story's layers with "Review" changed by `change`, in the order `reviewOnTop` says.
 */
function layersWith(change: Partial<Layer>, reviewOnTop = true): Layer[] {
  const [bottom, review] = LAYERS_STORY_LAYERS;
  const base = expectDefined(bottom, "Default");
  const changed = { ...expectDefined(review, "Review"), ...change };
  return reviewOnTop ? [base, changed] : [changed, base];
}

/**
 * A board point on the screen now.
 */
function onScreen(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * Waits until the scene draws the blocks in `order`, the lowest first.
 */
async function expectDrawn(
  state: HarnessState,
  order: readonly string[],
): Promise<void> {
  await waitUntil(
    () => state.drawOrder().join() === order.join(),
    `the scene drawing ${order.join(", ")}`,
  );
}

/**
 * Clicks where both stickies overlap and checks the one on top is taken.
 */
async function expectTopAtOverlap(
  state: HarnessState,
  top: string,
): Promise<void> {
  await clickOnCanvas(state.canvas, onScreen(state, OVERLAP));
  await animationFrames(2);
  expectSameList(
    state.selection(),
    [top],
    `${top} taken where the stickies overlap`,
  );
}

/**
 * Presses Ctrl+A on the board and checks what Select all takes.
 */
async function expectSelectAll(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element")
    .focus();
  await pressKey("a", { ctrlKey: true });
  await waitUntil(() => state.selection().length > 0, "Select all");
  expectSameList(
    [...state.selection()].sort(),
    [...ids].sort(),
    "what Select all takes",
  );
  await pressKey("Escape");
}

/**
 * Locks the Review layer and checks it: drawn again, left out of Select all, and a drag moves
 * nothing on it.
 */
async function expectLockedLayerHolds(state: HarnessState): Promise<void> {
  state.setLayers(layersWith({ locked: true }));
  await waitUntil(
    () => ON_REVIEW.every((id) => state.locked(id)),
    "Review locked",
  );
  expectTrue(!state.locked(DEFAULT_STICKY), "Default is never locked");
  await expectDrawn(state, [
    DEFAULT_STICKY,
    REVIEW_FRAME,
    REVIEW_STICKY,
    FRAMED_STICKY,
  ]);
  await expectSelectAll(state, [DEFAULT_STICKY]);
  const before = expectDefined(state.block(REVIEW_STICKY), "the Review sticky");
  const from = onScreen(state, { x: 300, y: 220 });
  await dragOnCanvas(state.canvas, from, { x: from.x + 80, y: from.y + 60 });
  const after = expectDefined(state.block(REVIEW_STICKY), "the Review sticky");
  expectTrue(
    after.x === before.x && after.y === before.y,
    "the locked layer's sticky stays",
  );
}

/**
 * Stacked by layer, hidden, locked, moved under Default, and kept across a reload.
 */
export async function layersStackHideAndLock(): Promise<void> {
  const state = await settledHarness();
  // "Review" is above Default: its frame and both stickies draw over the Default sticky.
  await expectDrawn(state, [
    DEFAULT_STICKY,
    REVIEW_FRAME,
    REVIEW_STICKY,
    FRAMED_STICKY,
  ]);
  await expectTopAtOverlap(state, REVIEW_STICKY);
  // Hidden for everyone: off the screen, out of a click and of Select all, still on the board.
  state.setLayers(layersWith({ hidden: true }));
  await waitUntil(
    () => ON_REVIEW.every((id) => state.concealed(id)),
    "Review hidden",
  );
  expectSameList(
    state.selection(),
    [],
    "the hidden sticky leaves the selection",
  );
  await expectDrawn(state, [DEFAULT_STICKY]);
  expectTrue(
    ON_REVIEW.every((id) => state.block(id) !== undefined),
    "still on the board",
  );
  await expectTopAtOverlap(state, DEFAULT_STICKY);
  await expectSelectAll(state, [DEFAULT_STICKY]);
  await expectLockedLayerHolds(state);
  // Unlocked and moved under Default: everything on it draws under the Default sticky.
  state.setLayers(layersWith({}, false));
  await expectDrawn(state, [
    REVIEW_FRAME,
    REVIEW_STICKY,
    FRAMED_STICKY,
    DEFAULT_STICKY,
  ]);
  await expectTopAtOverlap(state, DEFAULT_STICKY);
  // A reload draws the board the same way.
  state.reload();
  await expectDrawn(state, [
    REVIEW_FRAME,
    REVIEW_STICKY,
    FRAMED_STICKY,
    DEFAULT_STICKY,
  ]);
}

/**
 * The open Layers panel, or a failed check.
 */
function layersPanel(): HTMLElement {
  const panel = document.querySelector<HTMLElement>("[data-layers-panel]");
  return expectDefined(panel ?? undefined, "the Layers panel");
}

/**
 * The panel's rows from the top down, by the names they show.
 */
function rowNames(): string[] {
  const panel = document.querySelector<HTMLElement>("[data-layers-panel]");
  if (panel === null) return [];
  return [...panel.querySelectorAll<HTMLElement>("[data-layer-row]")]
    .map((row) => (row.textContent ?? "").trim());
}

/**
 * Waits until the panel lists `names` from the top down.
 */
async function expectRows(names: readonly string[]): Promise<void> {
  await waitUntil(
    () => rowNames().join() === names.join(),
    `the rows ${names.join(", ")}`,
  );
}

/**
 * The panel's row showing `name`.
 */
function rowNamed(name: string): HTMLElement {
  const rows = [
    ...layersPanel().querySelectorAll<HTMLElement>("[data-layer-row]"),
  ];
  const row = rows.find((each) => (each.textContent ?? "").trim() === name);
  return expectDefined(row, `the ${name} row`);
}

/**
 * Clicks the panel's button named `label` (New layer, Hide Review, Lock Layer 2).
 */
async function pressPanelButton(label: string): Promise<void> {
  const button = layersPanel().querySelector<HTMLElement>(
    `button[aria-label="${label}"]`,
  );
  expectDefined(button ?? undefined, `the ${label} button`).click();
  await animationFrames(2);
}

/**
 * The layer named `name` as the board store holds it.
 */
function storeLayer(name: string): Layer {
  const layers = useBoardStore.getState().layers;
  return expectDefined(
    layers.find((layer) => layer.name === name),
    `the ${name} layer`,
  );
}

/**
 * The row labeled `label` in menu panel `panel` (0 the menu, 1 and 2 the submenus open from it).
 */
function menuRowIn(label: string, panel: number): HTMLElement {
  const rows = [
    ...(menuPanels()[panel]?.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]',
    ) ?? []),
  ];
  const row = rows.find((element) =>
    element.querySelector(".nui-menu__text")?.textContent?.trim() === label
  );
  return expectDefined(row, `the ${label} row`);
}

/**
 * Moves the Default sticky to "Review" by Arrange, Move to layer in its right-click menu, where
 * the locked "Layer 2" is dimmed and Default, its layer now, is checked.
 */
async function moveByTheMenu(state: HarnessState): Promise<void> {
  await rightClickOnCanvas(state.canvas, onScreen(state, { x: 40, y: 40 }));
  await waitUntil(menuOpen, "the menu of the Default sticky");
  expectSameList(
    state.selection(),
    [DEFAULT_STICKY],
    "the right-clicked sticky selected",
  );
  // Open the submenus one level at a time, then read the layers the last one offers.
  menuRowIn("Arrange", 0).click();
  await waitUntil(() => menuPanels().length === 2, "the Arrange submenu open");
  menuRowIn("Move to layer", 1).click();
  await waitUntil(
    () => menuPanels().length === 3,
    "the Move to layer submenu open",
  );
  const names = [
    ...(menuPanels()[2]?.querySelectorAll(".nui-menu__text") ?? []),
  ]
    .map((text) => (text.textContent ?? "").trim());
  expectSameList(
    names,
    ["Layer 2", "Review", "Default", "New layer"],
    "a row per layer",
  );
  expectTrue(
    menuRowIn("Layer 2", 2).getAttribute("aria-disabled") === "true",
    "locked dimmed",
  );
  expectTrue(
    menuRowIn("Default", 2).getAttribute("aria-checked") === "true",
    "Default checked",
  );
  menuRowIn("Review", 2).click();
  await waitUntil(() => !menuOpen(), "the menu closed");
  await waitUntil(
    () => state.block(DEFAULT_STICKY)?.layer === storeLayer("Review").id,
    "the Default sticky on Review",
  );
}

/**
 * Opens the panel, adds a layer, hides "Review" and shows it again, and locks the new layer.
 */
async function addHideAndLock(state: HarnessState): Promise<void> {
  state.run("app.layers.toggle", {});
  await expectRows(["Review", "Default"]);
  await pressPanelButton("New layer");
  await expectRows(["Layer 2", "Review", "Default"]);
  await pressPanelButton("Hide Review");
  await waitUntil(
    () => ON_REVIEW.every((id) => state.concealed(id)),
    "Review hidden",
  );
  await expectDrawn(state, [DEFAULT_STICKY]);
  await pressPanelButton("Show Review");
  await expectDrawn(state, [
    DEFAULT_STICKY,
    REVIEW_FRAME,
    REVIEW_STICKY,
    FRAMED_STICKY,
  ]);
  await pressPanelButton("Lock Layer 2");
  await waitUntil(() => storeLayer("Layer 2").locked, "Layer 2 locked");
}

/**
 * Makes "Layer 2" the active layer by its row and adds a sticky with the sticky tool, which goes
 * on it.
 */
async function addOnTheActiveLayer(state: HarnessState): Promise<void> {
  await pressPanelButton("Unlock Layer 2");
  const id = storeLayer("Layer 2").id;
  const button = rowNamed("Layer 2").querySelector<HTMLElement>("button");
  expectDefined(button ?? undefined, "the Layer 2 row's button").click();
  await waitUntil(
    () => useBoardStore.getState().activeLayer === id,
    "Layer 2 active",
  );
  const count = state.blocks().length;
  // The sticky tool, as N or the rail picks it, then a click on empty board.
  await pressKey("Escape");
  state.run("app.tool.set", { tool: "sticky" });
  await animationFrames(2);
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.emptyPoint(), "an empty point"),
  );
  await waitUntil(() => state.blocks().length === count + 1, "a sticky added");
  const added = expectDefined(state.blocks().at(-1), "the added sticky");
  expectTrue(
    added.layer === id,
    `the new sticky on Layer 2, not ${added.layer ?? "Default"}`,
  );
  await pressKey("Escape");
}

/**
 * Moves "Layer 2" down a row with Alt and Down, and renames it by a double click.
 */
async function moveAndRename(): Promise<void> {
  const button = expectDefined(
    rowNamed("Layer 2").querySelector<HTMLElement>("button") ?? undefined,
    "the Layer 2 row's button",
  );
  // Alt and Down moves the row; a double click on it opens the rename field, and Enter keeps it.
  button.focus();
  button.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "ArrowDown",
      altKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  await expectRows(["Review", "Layer 2", "Default"]);
  rowNamed("Layer 2").dispatchEvent(
    new MouseEvent("dblclick", { bubbles: true, detail: 2 }),
  );
  const field = await waitForField();
  typeInto(field, "Notes");
  field.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
  await expectRows(["Review", "Notes", "Default"]);
}

/**
 * The rename field open in a row.
 */
async function waitForField(): Promise<HTMLInputElement> {
  await waitUntil(
    () => layersPanel().querySelector("[data-layer-row] input") !== null,
    "the rename field",
  );
  const field = layersPanel().querySelector<HTMLInputElement>(
    "[data-layer-row] input",
  );
  return expectDefined(field ?? undefined, "the rename field");
}

/**
 * The Layers panel: a new layer, one hidden and shown, one locked, a sticky moved by Move to
 * layer, a sticky added on the active layer, a row moved down and renamed, and the panel closed.
 */
export async function layersPanelByHand(): Promise<void> {
  const state = await settledHarness();
  await addHideAndLock(state);
  await moveByTheMenu(state);
  // All on Review now, the Default sticky's key is the highest, so it draws and hits on top.
  await expectDrawn(state, [
    REVIEW_FRAME,
    REVIEW_STICKY,
    FRAMED_STICKY,
    DEFAULT_STICKY,
  ]);
  await expectTopAtOverlap(state, DEFAULT_STICKY);
  await pressKey("Escape");
  await addOnTheActiveLayer(state);
  await moveAndRename();
  await pressPanelButton("Close");
  await waitUntil(
    () => document.querySelector("[data-layers-panel]") === null,
    "panel closed",
  );
  expectTrue(
    !useBoardStore.getState().layersOpen,
    "the store says the panel is closed",
  );
}
