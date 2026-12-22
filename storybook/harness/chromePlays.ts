/// <reference lib="dom" />
/**
 * @module
 * The board chrome's plays (ADR-0046, ADR-0076), on the chrome story (chromeStory.tsx): the title
 * bar names the vault, the project and the board with More after them and no board pill on the
 * canvas; the rail, who else is here and the zoom card with its minimap float 12 pixels in from
 * the board's edges; the zoom card's tools, its menu above it and the minimap's toggle run their
 * view commands (the board menu has its own plays, boardMenuPlays.ts);
 * and a part of the path opens the list of boards under it.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { CHROME_ASKS } from "./chromeStory.tsx";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clientPoint, pressKey, waitForSteadyCamera } from "./gestures.ts";
import { railButtons, railReady } from "./railPlays.ts";

/**
 * The element with `id` on the page, or a failed check naming it.
 */
export function byId(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) throw new StoryCheckError(`no #${id} on the page`);
  return found;
}

/**
 * The element `selector` finds, or a failed check naming `what`.
 */
function found(selector: string, what: string): HTMLElement {
  const element = document.querySelector(selector);
  if (!(element instanceof HTMLElement)) {
    throw new StoryCheckError(`no ${what} on the page`);
  }
  return element;
}

/**
 * The board's canvas region.
 */
export function canvasRegion(): HTMLElement {
  return found("[data-harness-ready]", "board");
}

/**
 * The open menu named `label`, or null.
 */
export function menuNamed(label: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[role='menu'][aria-label='${label}']`,
  );
}

/**
 * A row of an open menu by its words, or a failed check.
 */
export function menuRow(words: string): HTMLElement {
  const rows = [
    ...document.querySelectorAll<HTMLElement>("[role^='menuitem']"),
  ];
  const row = rows.find((each) => (each.textContent ?? "").trim().startsWith(words));
  if (row === undefined) throw new StoryCheckError(`no menu row "${words}"`);
  return row;
}

/**
 * Presses a button as a mouse does: the press, the release and the click.
 */
export async function pressWithMouse(element: HTMLElement): Promise<void> {
  const box = element.getBoundingClientRect();
  const at = {
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  };
  const fields = {
    bubbles: true,
    cancelable: true,
    button: 0,
    detail: 1,
    ...at,
  };
  element.dispatchEvent(
    new PointerEvent("pointerdown", { ...fields, pointerType: "mouse" }),
  );
  element.dispatchEvent(new MouseEvent("mousedown", fields));
  element.dispatchEvent(
    new PointerEvent("pointerup", { ...fields, pointerType: "mouse" }),
  );
  element.dispatchEvent(new MouseEvent("mouseup", fields));
  element.dispatchEvent(new MouseEvent("click", fields));
  await animationFrames(2);
}

/**
 * The zoom card's level as it reads.
 */
function levelText(): string {
  return (byId("board-zoom-level").textContent ?? "").trim();
}

/**
 * Waits for the board and its chrome.
 */
export async function chromeReady(): Promise<void> {
  await settledHarness();
  await railReady();
  await waitUntil(
    () => document.getElementById("board-zoom-level") !== null,
    "the zoom card",
  );
  await waitUntil(
    () => document.getElementById("board-island-menu") !== null,
    "the path",
  );
}

/**
 * At rest: the path and More in the title bar, no pill on the canvas, and the rail, who else is
 * here and the zoom card with the minimap 12 pixels in from the board's edges.
 */
export async function chromeAtRest(): Promise<void> {
  await chromeReady();
  // Home and the board's name alone (ADR-0416), and the board menu offers a menu.
  expectTrue(document.getElementById("titlebar-path-vault") === null, "no vault crumb");
  expectTrue(
    (byId("board-island-path").textContent ?? "").includes("Trip budget"),
    "the board",
  );
  expectEqual(
    byId("board-island-menu").getAttribute("aria-haspopup"),
    "menu",
    "More's menu",
  );
  const canvas = canvasRegion();
  expectEqual(
    canvas.querySelector(".nui-board-bar"),
    null,
    "no board pill on the canvas",
  );
  expectEqual(
    railButtons().map((button) => button.dataset["tool"]).join(" "),
    "select sticky textBlock shape stroke frame comment",
    "the rail's slots: the seven a fresh rail pins",
  );
  const zoom = Math.round(
    (useBoardStore.getState().camera?.zoom ?? Number.NaN) * 100,
  );
  expectEqual(levelText(), `${zoom}%`, "the level is the board's zoom");
  expectTrue(
    found("[data-board-zoom] [data-board-minimap]", "minimap") !== null,
    "the minimap",
  );
  expectTrue(
    document.getElementById("board-zoom-minimap") === null,
    "no minimap button in the card",
  );
  const people = found(
    "[data-board-presence] [data-slot='people-bar']",
    "who else is here",
  );
  expectTrue(people.innerHTML.includes("Ayo"), "Ayo is here");
  expectChromeInset(canvas, people);
}

/**
 * Each part floats `chrome-inset` (8) pixels in from the board's edges, as the reference whiteboard's islands sit (ADR-0462).
 */
function expectChromeInset(canvas: HTMLElement, people: HTMLElement): void {
  // Measure each part against the board's edge it floats from.
  const board = canvas.getBoundingClientRect();
  const rail = found("[data-slot='tool-rail']", "rail").getBoundingClientRect();
  const card = found("[data-board-zoom]", "zoom card").getBoundingClientRect();
  const group = people.getBoundingClientRect();
  expectNear(rail.left - board.left, 8, 1, "the rail from the left edge");
  expectNear(
    board.right - card.right,
    8,
    1,
    "the zoom card from the right edge",
  );
  expectNear(
    board.bottom - card.bottom,
    8,
    1,
    "the zoom card from the bottom edge",
  );
  expectNear(
    board.right - group.right,
    8,
    1,
    "who is here from the right edge",
  );
  expectNear(group.top - board.top, 8, 1, "who is here from the top edge");
}

/**
 * Nobody else on the board: the top end is empty.
 */
export async function nobodyElseHere(): Promise<void> {
  await chromeReady();
  expectEqual(
    document.querySelector("[data-board-presence]"),
    null,
    "no group while alone",
  );
}

/**
 * The zoom card: Zoom in steps the zoom, the level opens the zoom menu above the card, Zoom to
 * 100% from it sets 100%, and the minimap's toggle hides and shows the map.
 */
export async function zoomCardRuns(): Promise<void> {
  await chromeReady();
  // Zoom in from the card, then the menu from the level, then the minimap's toggle twice.
  const before = useBoardStore.getState().camera?.zoom ?? Number.NaN;
  await pressWithMouse(
    found("[data-board-zoom] button[aria-label='Zoom in']", "Zoom in"),
  );
  await waitUntil(
    () => (useBoardStore.getState().camera?.zoom ?? 0) > before,
    "the zoom stepped in",
  );
  await pressWithMouse(byId("board-zoom-level"));
  await waitUntil(() => menuNamed("Zoom") !== null, "the zoom menu");
  const menu = expectDefined(menuNamed("Zoom") ?? undefined, "the zoom menu");
  const card = found("[data-board-zoom] [data-slot='toolbar']", "zoom card");
  expectTrue(
    menu.getBoundingClientRect().bottom <= card.getBoundingClientRect().top,
    "the menu opens above the card",
  );
  expectEqual(
    byId("board-zoom-level").getAttribute("aria-expanded"),
    "true",
    "the level open",
  );
  menuRow("Zoom to selection");
  // The small board has no start view, so Go to start view is there but dimmed.
  expectEqual(
    menuRow("Go to start view").getAttribute("aria-disabled"),
    "true",
    "no start view",
  );
  await pressWithMouse(menuRow("Zoom to 100%"));
  await waitUntil(() => levelText() === "100%", "the level at 100%");
  await waitUntil(
    () => menuNamed("Zoom") === null,
    "the menu closed by the choice",
  );
  await minimapRowHidesAndShowsTheMap();
}

/**
 * The zoom menu's Show minimap row hides the map, and shows it again. A checked row keeps its
 * menu open, as a switch does in the board menu, so the menu is opened only if it left.
 */
async function minimapRowHidesAndShowsTheMap(): Promise<void> {
  await pressWithMouse(byId("board-zoom-level"));
  await waitUntil(() => menuNamed("Zoom") !== null, "the zoom menu again");
  await pressWithMouse(menuRow("Show minimap"));
  await waitUntil(
    () => !useBoardStore.getState().minimapVisible,
    "the minimap hidden",
  );
  // The map leaves toward the card over one beat before it is gone (design 4.3.4).
  await waitUntil(() => document.querySelector("[data-board-minimap]") === null, "the map gone");
  expectEqual(
    document.querySelector("[data-board-minimap]"),
    null,
    "no map while hidden",
  );
  if (menuNamed("Zoom") === null) {
    await pressWithMouse(byId("board-zoom-level"));
    await waitUntil(() => menuNamed("Zoom") !== null, "the zoom menu a third time");
  }
  await pressWithMouse(menuRow("Show minimap"));
  await waitUntil(
    () => document.querySelector("[data-board-minimap]") !== null,
    "the map back",
  );
}

/**
 * Back between Home and the path (#418): it names the board it goes to, and a press goes back.
 */
export async function backGoesBack(): Promise<void> {
  await chromeReady();
  const back = byId("board-island-back");
  const name = back.getAttribute("aria-label") ?? back.textContent ?? "";
  expectTrue(
    name.includes("Back to Trip plan"),
    "Back names the board it goes to",
  );
  CHROME_ASKS.length = 0;
  await pressWithMouse(back);
  await waitUntil(
    () => CHROME_ASKS.includes("back"),
    "pressing Back goes back",
  );
}

/**
 * The canvas controls on the board (#133): from 100% Zoom in steps to 125%, M hides the minimap
 * and shows it again, a wheel turned over the controls leaves the view where it is, and 250%
 * typed in the zoom menu glides there (#137).
 */
export async function canvasControlsOnBoard(): Promise<void> {
  await chromeReady();
  await pressWithMouse(byId("board-zoom-level"));
  await waitUntil(() => menuNamed("Zoom") !== null, "the zoom menu");
  await pressWithMouse(menuRow("Zoom to 100%"));
  await waitUntil(
    () => useBoardStore.getState().camera?.zoom === 1,
    "the view at 100%",
  );
  // The menu leaves over one beat (`duration-swap`); a press on the level in that beat closes the
  // leaving menu, as a press on its opener does, so the story waits for it to be gone (#2610).
  await waitUntil(() => menuNamed("Zoom") === null, "the menu closed by the choice");
  await pressWithMouse(
    found("[data-board-zoom] button[aria-label='Zoom in']", "Zoom in"),
  );
  await waitUntil(() => levelText() === "125%", "the level at 125%");
  // M hides the minimap and shows it again, as the zoom menu's Show minimap row does.
  await pressKey("m");
  await waitUntil(
    () => document.querySelector("[data-board-minimap]") === null,
    "M hides it",
  );
  await pressKey("m");
  await waitUntil(
    () => document.querySelector("[data-board-minimap]") !== null,
    "M shows it",
  );
  // The level reads where a step heads as soon as it starts (#1405), so the view itself is waited
  // for: a wheel checked mid-glide would see the step's own motion as the wheel's.
  await waitUntil(
    () => useBoardStore.getState().camera?.zoom === 1.25,
    "the zoom settled at 125%",
  );
  await expectWheelIgnoredOverControls();
  // A level typed in the zoom menu glides there (#137).
  await pressWithMouse(byId("board-zoom-level"));
  await waitUntil(
    () => document.querySelector("[data-zoom-menu] input") !== null,
    "the field",
  );
  const field = found("[data-zoom-menu] input", "the zoom field");
  if (!(field instanceof HTMLInputElement)) {
    throw new StoryCheckError("the field is no input");
  }
  typeInto(field, "250%");
  field.form?.requestSubmit();
  await waitUntil(
    () => useBoardStore.getState().camera?.zoom === 2.5,
    "the view at 250%",
  );
  await waitUntil(() => levelText() === "250%", "the level at 250%");
}

/**
 * A wheel over the controls, plain and with Ctrl, never reaches the board: the camera stays put.
 */
async function expectWheelIgnoredOverControls(): Promise<void> {
  await animationFrames(4);
  const before = useBoardStore.getState().camera;
  const level = byId("board-zoom-level");
  const box = level.getBoundingClientRect();
  for (const ctrlKey of [false, true]) {
    level.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: -120,
        ctrlKey,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  }
  await animationFrames(4);
  expectEqual(
    useBoardStore.getState().camera,
    before,
    "the view unmoved by a wheel on the bar",
  );
}

/**
 * The zoom keys step through the ladder (#157): from 100% five quick Ctrl+= presses reach 400%,
 * where Zoom in is disabled and one more press changes nothing; Ctrl+minus steps to 75%, and
 * Ctrl+0 comes back to exactly 100%.
 */
export async function zoomLadderKeys(): Promise<void> {
  await chromeReady();
  await pressWithMouse(byId("board-zoom-level"));
  await waitUntil(() => menuNamed("Zoom") !== null, "the zoom menu");
  await pressWithMouse(menuRow("Zoom to 100%"));
  await waitUntil(
    () => useBoardStore.getState().camera?.zoom === 1,
    "the view at 100%",
  );
  // Five presses reach the top of the ladder, where Zoom in is disabled.
  for (let press = 0; press < 5; press++) {
    await pressKey("=", { ctrlKey: true });
  }
  await waitUntil(
    () => useBoardStore.getState().camera?.zoom === 4,
    "the view at 400%",
  );
  expectEqual(levelText(), "400%", "the level at 400%");
  const zoomIn = found(
    "[data-board-zoom] button[aria-label='Zoom in']",
    "Zoom in",
  );
  expectTrue(
    zoomIn.hasAttribute("disabled") ||
      zoomIn.getAttribute("aria-disabled") === "true",
    "Zoom in disabled at 400%",
  );
  await pressKey("=", { ctrlKey: true });
  await animationFrames(4);
  expectEqual(useBoardStore.getState().camera?.zoom, 4, "no further than 400%");
  await pressKey("-", { ctrlKey: true });
  await waitUntil(
    () => useBoardStore.getState().camera?.zoom === 3,
    "one step down to 300%",
  );
  await pressKey("0", { ctrlKey: true });
  await waitUntil(
    () => useBoardStore.getState().camera?.zoom === 1,
    "Ctrl+0 at exactly 100%",
  );
}

/**
 * Sends one mouse notch of the wheel over the middle of the board, with Ctrl when `zoom` is
 * true, without waiting for a frame.
 */
function wheelNotch(canvas: HTMLCanvasElement, zoom: boolean): void {
  const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
  canvas.dispatchEvent(
    new WheelEvent("wheel", {
      ...clientPoint(canvas, middle),
      deltaY: zoom ? -100 : 100,
      ctrlKey: zoom,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * Presses Zoom in from 100% and waits only until the zoom card hears where the step is heading,
 * so what the play does next lands while the step still glides.
 */
async function startZoomStep(): Promise<void> {
  await pressWithMouse(byId("board-zoom-level"));
  await waitUntil(() => menuNamed("Zoom") !== null, "the zoom menu");
  await pressWithMouse(menuRow("Zoom to 100%"));
  await waitUntil(() => useBoardStore.getState().camera?.zoom === 1, "the view at 100%");
  // A new burst of wheel events, so the notch that follows is read afresh as a mouse.
  await new Promise((resolve) => setTimeout(resolve, 200));
  found("[data-board-zoom] button[aria-label='Zoom in']", "Zoom in").click();
  // Short waits, not frames, so the step has drawn at most one frame of its glide.
  const started = performance.now();
  while (useBoardStore.getState().zoomTarget === null) {
    if (performance.now() - started > 2_000) throw new StoryCheckError("the step's target");
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  // The store, not the card: the card is drawn on React's next render.
  expectEqual(useBoardStore.getState().zoomTarget, 1.25, "the step heads for 125%");
}

/**
 * A zoom step cut short (#1405): a wheel scroll during Zoom in's glide stops the board where the
 * glide was, and the zoom card reads that zoom, not the step's 125%. Ctrl and the wheel during a
 * step zoom on from where the step was heading, and the card reads where the board lands.
 */
export async function zoomStepCutShort(): Promise<void> {
  await chromeReady();
  const state = await settledHarness();
  await startZoomStep();
  wheelNotch(state.canvas, false);
  const scrolled = await waitForSteadyCamera(() => state.camera());
  expectTrue(scrolled.zoom < 1.249, `the scroll stopped the glide (${scrolled.zoom})`);
  await waitUntil(
    () => levelText() === `${Math.round(scrolled.zoom * 100)}%`,
    `the level at the board's zoom, ${Math.round(scrolled.zoom * 100)}%`,
  );
  expectEqual(useBoardStore.getState().zoomTarget, null, "no target is kept");
  await startZoomStep();
  wheelNotch(state.canvas, true);
  const zoomed = await waitForSteadyCamera(() => state.camera());
  expectNear(zoomed.zoom, 1.5, 1e-3, "the notch zoomed on from the step's 125%");
  await waitUntil(() => levelText() === "150%", "the level at 150%");
}
