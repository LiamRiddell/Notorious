/// <reference lib="dom" />
/**
 * @module
 * The minimap's plays (#141), on the minimap story (minimapStory.tsx): the ring follows the
 * camera, an empty board draws only the view in the middle of the map, and a large board is
 * drawn whole and moved over many frames, the frames' cost published for the budget probe
 * (`canvas.minimap.frame`, storybook/scripts/minimapProbe.ts).
 */
import { MAP_SIZE, MINIMAP_FRAMES } from "../../packages/app/src/boardMinimap.tsx";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { MINIMAP_STORY_CAMERA } from "./minimapStory.tsx";

/**
 * What the probe reads after a large board's play: how many blocks, and the frames' cost.
 */
export interface MinimapProbeResult {
  readonly blocks: number;
  readonly frames: number;
  readonly p95: number;
  readonly max: number;
}

declare global {
  // The minimap probe reads the last large board's result here.
  var notoriousMinimapProbe: MinimapProbeResult | undefined;
}

/**
 * The map's canvas.
 */
function mapCanvas(): HTMLCanvasElement {
  const canvas = document.querySelector<HTMLCanvasElement>(
    "[data-board-minimap] canvas",
  );
  if (canvas === null) throw new StoryCheckError("no minimap canvas");
  return canvas;
}

/**
 * The ring on the map, as x, y, w and h in CSS pixels.
 */
function ring(): number[] {
  const text = mapCanvas().dataset["view"] ?? "";
  const values = text.split(" ").map(Number);
  if (values.length !== 4 || !values.every(Number.isFinite)) {
    throw new StoryCheckError(`no ring on the map (${text})`);
  }
  return values;
}

/**
 * Waits for the map to finish its picture and draw its ring.
 */
async function mapReady(): Promise<void> {
  // The map opens over `duration-base` scaled up from the card; its pixels are where they rest
  // only once that has ended.
  const opening = document.querySelector<HTMLElement>("[data-board-minimap]")?.closest(
    ".nui-minimap",
  );
  await Promise.all(opening?.getAnimations().map((motion) => motion.finished) ?? []);
  await waitUntil(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      "[data-board-minimap] canvas",
    );
    return canvas?.dataset["drawing"] === "false" &&
      (canvas.dataset["view"] ?? "") !== "";
  }, "the minimap drawn");
}

/**
 * Moves the camera to `x` and waits for the map to draw it.
 */
async function moveTo(
  x: number,
  y: number = MINIMAP_STORY_CAMERA.y,
): Promise<void> {
  const camera = useBoardStore.getState().camera ?? MINIMAP_STORY_CAMERA;
  useBoardStore.getState().setCamera({ ...camera, x, y });
  await animationFrames(1);
}

/**
 * The ring follows the camera: moving the view right moves the ring right, by the map's scale.
 */
export async function minimapFollowsCamera(): Promise<void> {
  await mapReady();
  const [x0 = 0, , w0 = 0, h0 = 0] = ring();
  expectTrue(w0 >= 4 && h0 >= 4, "the ring is at least 4 by 4");
  await moveTo(MINIMAP_STORY_CAMERA.x + 1500);
  const [x1 = 0] = ring();
  expectTrue(x1 > x0, `the ring moved right (${x0} to ${x1})`);
  // A view far from every block stays on the map.
  await moveTo(400_000, -300_000);
  const [x2 = -1, y2 = -1, w2 = 0, h2 = 0] = ring();
  expectTrue(x2 >= 0 && y2 >= 0, "the far view is on the map");
  expectTrue(
    x2 + w2 <= MAP_SIZE.width + 1 && y2 + h2 <= MAP_SIZE.height + 1,
    "inside it",
  );
  await moveTo(MINIMAP_STORY_CAMERA.x);
}

/**
 * An empty board: only the view, in the middle of the map.
 */
export async function minimapEmptyBoard(): Promise<void> {
  await mapReady();
  const [x = 0, y = 0, w = 0, h = 0] = ring();
  expectTrue(Math.abs(x + w / 2 - MAP_SIZE.width / 2) <= 1, "centered across");
  expectTrue(Math.abs(y + h / 2 - MAP_SIZE.height / 2) <= 1, "centered down");
}

/**
 * A large board: drawn whole, then the camera moved over 200 frames; each frame's cost is
 * published for the budget probe.
 */
export async function minimapLargeBoard(blocks: number): Promise<void> {
  await mapReady();
  const start = MINIMAP_FRAMES.length;
  for (let step = 0; step < 200; step++) {
    await moveTo(
      MINIMAP_STORY_CAMERA.x + step * 50,
      MINIMAP_STORY_CAMERA.y + step * 20,
    );
  }
  const costs = MINIMAP_FRAMES.slice(Math.max(0, start)).sort((one, other) => one - other);
  expectTrue(costs.length >= 150, `frames measured (${costs.length})`);
  const p95 = costs[Math.min(costs.length - 1, Math.floor(costs.length * 0.95))] ??
    Infinity;
  globalThis.notoriousMinimapProbe = {
    blocks,
    frames: costs.length,
    p95,
    max: costs.at(-1) ?? Infinity,
  };
  expectEqual(mapCanvas().dataset["drawing"], "false", "the picture finished");
}

/**
 * The large board play at 10,000 blocks.
 */
export function minimapTenThousand(): Promise<void> {
  return minimapLargeBoard(10_000);
}

/**
 * The large board play at 100,000 blocks.
 */
export function minimapHundredThousand(): Promise<void> {
  return minimapLargeBoard(100_000);
}

/**
 * Sends a pointer event of `type` at a map point, in CSS pixels from the map's top left corner.
 */
function pointerOnMap(
  type: string,
  at: { x: number; y: number },
  buttons = 1,
): void {
  const element = document.querySelector<HTMLElement>("[data-board-minimap]");
  if (element === null) throw new StoryCheckError("no minimap");
  const box = element.getBoundingClientRect();
  element.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      buttons,
      clientX: box.left + at.x,
      clientY: box.top + at.y,
    }),
  );
}

/**
 * The ring's middle on the map's frame (the canvas sits inside the frame's inset).
 */
function ringMiddle(): { x: number; y: number } {
  const [x = 0, y = 0, w = 0, h = 0] = ring();
  const canvas = mapCanvas().getBoundingClientRect();
  const frame = document.querySelector("[data-board-minimap]")
    ?.getBoundingClientRect();
  if (frame === undefined) throw new StoryCheckError("no minimap");
  return {
    x: canvas.left - frame.left + x + w / 2,
    y: canvas.top - frame.top + y + h / 2,
  };
}

/**
 * The camera now, or a failed check.
 */
function cameraNow(): { x: number; y: number; zoom: number } {
  const camera = useBoardStore.getState().camera;
  if (camera === null) throw new StoryCheckError("no camera");
  return camera;
}

/**
 * Waits until the camera stops moving for a few frames.
 */
async function cameraSettled(): Promise<void> {
  let last = JSON.stringify(cameraNow());
  let still = 0;
  for (let frame = 0; frame < 120 && still < 4; frame++) {
    await animationFrames(1);
    const now = JSON.stringify(cameraNow());
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

/**
 * Shows the minimap, which a narrow test window hides on its own (#133). The card has no minimap
 * button (ADR-0462; the zoom menu's Show minimap and the board menu's View, Minimap show it), so
 * the play sets the app's state, the one those rows set.
 */
export async function showTheMinimap(): Promise<void> {
  if (document.querySelector("[data-board-minimap]") === null) {
    useBoardStore.getState().setMinimapVisible(true);
  }
  await waitUntil(
    () => document.querySelector("[data-board-minimap]") !== null,
    "the minimap",
  );
}

/**
 * Moving the view from the minimap on the board (#146): a click in a corner glides the view
 * there, a drag of the ring moves it, Escape mid-drag puts it back, the wheel zooms, the keys
 * run their view commands, and the map's name says how much of the board is in view.
 */
export async function minimapMovesTheView(): Promise<void> {
  await showTheMinimap();
  await mapReady();
  const map = document.querySelector<HTMLElement>("[data-board-minimap]");
  if (map === null) throw new StoryCheckError("no minimap");
  expectTrue(
    /^Board overview, showing \d+% of the board$/.test(
      map.getAttribute("aria-label") ?? "",
    ),
    `the map's name (${map.getAttribute("aria-label")})`,
  );
  expectEqual(map.tabIndex, 0, "one Tab stop");
  const clicked = await minimapClick(map);
  await minimapDrags(clicked);
  await minimapWheelAndKeys(map);
}

/**
 * A click in the map's bottom right corner glides the view there; answers the camera after.
 */
async function minimapClick(
  map: HTMLElement,
): Promise<{ x: number; y: number; zoom: number }> {
  // A click in the bottom right corner glides the view there.
  const box = map.getBoundingClientRect();
  const corner = { x: box.width - 12, y: box.height - 12 };
  const before = cameraNow();
  const startRing = ringMiddle();
  pointerOnMap("pointerdown", corner);
  pointerOnMap("pointerup", corner, 0);
  await cameraSettled();
  const clicked = cameraNow();
  expectTrue(
    clicked.x > before.x && clicked.y > before.y,
    "the view went to the corner",
  );
  expectEqual(clicked.zoom, before.zoom, "at the same zoom");
  // The map takes in the view where it went, so the ring moves towards the click, not onto it.
  const middle = ringMiddle();
  expectTrue(
    middle.x > startRing.x && middle.y > startRing.y,
    "the ring moved to the corner",
  );
  return clicked;
}

/**
 * A drag of the ring moves the view, and Escape mid-drag puts it back.
 */
async function minimapDrags(
  clicked: { x: number; y: number; zoom: number },
): Promise<void> {
  // A drag of the ring moves the view with it.
  const from = ringMiddle();
  pointerOnMap("pointerdown", from);
  pointerOnMap("pointermove", { x: from.x - 30, y: from.y - 20 });
  pointerOnMap("pointerup", { x: from.x - 30, y: from.y - 20 }, 0);
  await animationFrames(2);
  const dragged = cameraNow();
  expectTrue(
    dragged.x < clicked.x && dragged.y < clicked.y,
    "the drag moved the view",
  );
  // Escape mid-drag puts the camera back where the press found it.
  const held = ringMiddle();
  pointerOnMap("pointerdown", held);
  pointerOnMap("pointermove", { x: held.x + 25, y: held.y });
  await animationFrames(1);
  expectTrue(cameraNow().x !== dragged.x, "the view follows the drag");
  globalThis.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  await animationFrames(1);
  expectEqual(
    JSON.stringify(cameraNow()),
    JSON.stringify(dragged),
    "Escape restored the view",
  );
  pointerOnMap("pointerup", { x: held.x + 25, y: held.y }, 0);
}

/**
 * The wheel over the focused map zooms the board, and ArrowRight moves the view a tenth of itself.
 */
async function minimapWheelAndKeys(map: HTMLElement): Promise<void> {
  const box = map.getBoundingClientRect();
  // A notch up in the middle of the map zooms in about the board point there.
  const zoomBefore = cameraNow().zoom;
  map.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: -120,
      deltaMode: 0,
      bubbles: true,
      cancelable: true,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  );
  await cameraSettled();
  expectTrue(cameraNow().zoom > zoomBefore, "the wheel zoomed in");
  // Focused, the map takes the arrows: right moves the view a tenth of itself.
  map.focus();
  const keyed = cameraNow();
  map.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    }),
  );
  await cameraSettled();
  expectTrue(cameraNow().x > keyed.x, "ArrowRight moved the view right");
}

/**
 * The color of the pixel under a map point, in CSS pixels, as red, green and blue and its alpha.
 */
function pixelAt(x: number, y: number): readonly number[] {
  const canvas = mapCanvas();
  const context = canvas.getContext("2d");
  if (context === null) throw new StoryCheckError("the map has no 2D context");
  const ratio = canvas.width / MAP_SIZE.width;
  return [...context.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data];
}

/**
 * A color token of the page as red, green and blue.
 */
function tokenChannels(token: string): readonly number[] {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const probe = document.createElement("canvas").getContext("2d");
  if (probe === null) throw new StoryCheckError("no 2D context to read a token with");
  probe.fillStyle = value;
  probe.fillRect(0, 0, 1, 1);
  return [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3);
}

/**
 * A sticky circled with the pen is still on the map (#4115): the pixel at the middle of the circled
 * sticky is the sticky's paper, which a filled box of the circle's size drew over in the pen's ink.
 * The map's ring says where the board is on the map (its camera and size are the story's), so the
 * middle of the sticky is found from it.
 */
export async function minimapCircledSticky(): Promise<void> {
  await mapReady();
  const [x = 0, y = 0, w = 0] = ring();
  const view = { w: 1280 / MINIMAP_STORY_CAMERA.zoom };
  const scale = w / view.w;
  // The first sticky: 220 square at (40, 60) in the first frame, which sits at the board's origin.
  const middle = {
    x: x + (40 + 110 - MINIMAP_STORY_CAMERA.x) * scale,
    y: y + (60 + 110 - MINIMAP_STORY_CAMERA.y) * scale,
  };
  const paper = tokenChannels("--board-sticky-light-yellow");
  const found = pixelAt(middle.x, middle.y);
  const gap = [0, 1, 2].reduce((sum, at) => sum + Math.abs((found[at] ?? 0) - (paper[at] ?? 0)), 0);
  expectTrue(
    gap <= 12 && found[3] === 255,
    `the circled sticky shows its paper (${found.join(" ")}, wanted ${paper.join(" ")})`,
  );
}
