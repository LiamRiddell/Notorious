/// <reference lib="dom" />
/**
 * @module
 * Chips at the canvas edge pointing to collaborators whose pointers are off screen (#161,
 * ADR-0228), on the chrome story: Ayo's pointer far to the right puts a chip on the right edge at
 * the line from the middle of the view to the pointer; clicking it glides the view to Ayo's
 * pointer without following, Shift+click follows; the chip goes when the pointer is back in view,
 * and Bea's, close beside Ayo's, merges into one "+2" chip.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectDrawnWithin, expectKitType } from "./kitSurfaceChecks.ts";
import { SHOWN_PRESENCE } from "../../packages/plugin-presence/src/presenceShown.ts";

/**
 * Someone with their pointer at board point `cursor`.
 */
function pointing(
  session: string,
  name: string,
  cursor: { x: number; y: number },
): PresenceEntry {
  return { session, name, kind: "person", cursor, selection: [] };
}

/**
 * The board point drawn `across` and `down` pixels from the canvas's top left.
 */
function boardPointAt(across: number, down: number): { x: number; y: number } {
  const camera = useBoardStore.getState().camera;
  if (camera === null) throw new StoryCheckError("no camera");
  return {
    x: camera.x + across / camera.zoom,
    y: camera.y + down / camera.zoom,
  };
}

/**
 * The element the chips are placed in, whose size and corner the chips are measured against.
 */
function layer(): HTMLElement {
  const found = document.querySelector<HTMLElement>("[data-edge-chips]");
  if (found === null) throw new StoryCheckError("no chip layer");
  return found;
}

/**
 * The chip for `session`, or null.
 */
function chipOf(session: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-edge-chip="${session}"]`);
}

/**
 * The letter or count drawn on `chip`.
 */
function faceOf(chip: HTMLElement): HTMLElement {
  const face = chip.querySelector<HTMLElement>("[data-edge-chip-face]");
  if (face === null) throw new StoryCheckError("the chip has no face");
  return face;
}

/**
 * Waits for the camera to stop moving.
 */
async function cameraSettled(): Promise<void> {
  let last = "";
  for (let frame = 0, still = 0; frame < 180 && still < 4; frame++) {
    await animationFrames(1);
    const now = JSON.stringify(useBoardStore.getState().camera);
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

/**
 * Ayo's pointer is far off to the right: the chip sits on the right edge, 18 px in, level with
 * the middle; a click glides there without following, and Shift+click follows.
 */
export async function chipPointsToACollaborator(): Promise<void> {
  await settledHarness();
  const width = layer().clientWidth;
  const height = layer().clientHeight;
  useBoardStore.getState().setPeers([
    pointing("peer-ayo", "Ayo", boardPointAt(width * 4, height / 2)),
  ]);
  await waitUntil(() => chipOf("peer-ayo") !== null, "Ayo's chip");
  const chip = chipOf("peer-ayo");
  if (chip === null) throw new StoryCheckError("no chip");
  const box = chip.getBoundingClientRect();
  const canvas = layer().getBoundingClientRect();
  expectNear(
    box.left + box.width / 2 - canvas.left,
    width - 18,
    4,
    "the chip's place across",
  );
  expectNear(
    box.top + box.height / 2 - canvas.top,
    height / 2,
    4,
    "the chip's place down",
  );
  const target = useBoardStore.getState().peers[0]?.cursor;
  chip.click();
  await cameraSettled();
  const camera = useBoardStore.getState().camera;
  if (camera === null || target === null || target === undefined) {
    throw new StoryCheckError("no view");
  }
  expectNear(
    camera.x + width / 2 / camera.zoom,
    target.x,
    2,
    "the view centered on Ayo across",
  );
  expectEqual(
    SHOWN_PRESENCE.shown.following,
    null,
    "a click does not follow",
  );
  // The pointer is in view now: the chip goes in the same render.
  await waitUntil(
    () => chipOf("peer-ayo") === null,
    "the chip goes once Ayo is in view",
  );
  await followsWithShift(width, height);
}

/**
 * With the pointer out of view again, Shift+click on the chip follows Ayo.
 */
async function followsWithShift(width: number, height: number): Promise<void> {
  useBoardStore.getState().setPeers([
    pointing("peer-ayo", "Ayo", boardPointAt(width * 4, height / 2)),
  ]);
  await waitUntil(() => chipOf("peer-ayo") !== null, "the chip returns");
  chipOf("peer-ayo")?.dispatchEvent(
    new MouseEvent("click", { bubbles: true, shiftKey: true }),
  );
  await waitUntil(
    () => SHOWN_PRESENCE.shown.following?.session === "peer-ayo",
    "Shift+click follows",
  );
}

/**
 * Ayo's and Bea's pointers are off to the right, close together: one chip, "+2", whose label
 * names both.
 */
export async function chipsMerge(): Promise<void> {
  await settledHarness();
  const width = layer().clientWidth;
  const height = layer().clientHeight;
  useBoardStore.getState().setPeers([
    pointing("peer-ayo", "Ayo", boardPointAt(width * 4, height / 2)),
    pointing("peer-bea", "Bea", boardPointAt(width * 4, height / 2 + 5)),
  ]);
  await waitUntil(() => chipOf("peer-ayo") !== null, "the merged chip");
  expectEqual(chipOf("peer-bea"), null, "Bea has no chip of her own");
  const chip = chipOf("peer-ayo");
  expectTrue(chip?.textContent?.includes("+2") === true, "the chip counts two");
  expectEqual(
    chip?.getAttribute("aria-label"),
    "Go to Ayo, Bea",
    "the chip names both",
  );
  if (chip === null) throw new StoryCheckError("no merged chip");
  // The count is the kit's count style, at the type ramp's 12 px floor (#1189).
  expectKitType(chip, "text-mono-small", "the chip's count");
  expectDrawnWithin(faceOf(chip), chip, "the chip's count");
}

/**
 * Twelve pointers close together off to the right: one "+12" chip, whose count is the kit's
 * count style and fits inside it, the chip widened to a pill around the same middle (#1189).
 */
export async function crowdedChipFits(): Promise<void> {
  await settledHarness();
  const width = layer().clientWidth;
  const height = layer().clientHeight;
  // Twelve pointers a pixel apart, far off to the right, merge into one chip.
  const crowd = Array.from(
    { length: 12 },
    (_, index) =>
      pointing(`peer-${index}`, `Person ${index}`, boardPointAt(width * 4, height / 2 + index)),
  );
  useBoardStore.getState().setPeers(crowd);
  await waitUntil(() => chipOf("peer-0") !== null, "the crowded chip");
  const chip = chipOf("peer-0");
  if (chip === null) throw new StoryCheckError("no crowded chip");
  expectEqual(chip.textContent, "+12", "the chip counts twelve");
  expectKitType(chip, "text-mono-small", "the chip's count");
  expectDrawnWithin(faceOf(chip), chip, "the chip's count");
  // The pill keeps the circle's middle, 18 px in from the edge, and stays inside the canvas.
  const box = chip.getBoundingClientRect();
  const canvas = layer().getBoundingClientRect();
  expectTrue(box.width >= box.height, "the chip is at least as wide as it is high");
  expectNear(box.left + box.width / 2 - canvas.left, width - 18, 4, "the chip's middle across");
  expectNear(box.top + box.height / 2 - canvas.top, height / 2, 4, "the chip's middle down");
  expectTrue(box.right <= canvas.right, "the chip stays inside the canvas");
}
