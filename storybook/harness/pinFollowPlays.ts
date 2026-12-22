/// <reference lib="dom" />
/**
 * @module
 * Comment pins on the blocks as drawn (#208, ADR-0192), on the board harness with two frames:
 * a thread on a sticky inside "Sprint" and one on the empty "Parking lot" frame. Dragging the
 * sticky carries its pin frame by frame and leaves it on the sticky where it lands, while the
 * frame's pin stays; a pan carries both by the same distance.
 */
import type { CommentThread } from "@notorious/protocol";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { dragOnCanvas, waitForSteadyCamera } from "./gestures.ts";

/**
 * The person on the harness's board.
 */
const SAM = { kind: "person", name: "Sam" } as const;

/**
 * The threads the story's board holds: one on the sticky "Plan", one on the "Parking lot" frame.
 */
export const PIN_FOLLOW_THREADS: readonly CommentThread[] = Object.freeze([
  {
    id: "t-sticky",
    anchor: { type: "block", block: "sticky-one", x: 0.5, y: 0.5 },
    createdBy: SAM,
    messages: [{
      id: "m1",
      author: SAM,
      text: "Is this first?",
      createdAt: 1,
      mentions: [],
    }],
  },
  {
    id: "t-frame",
    anchor: { type: "block", block: "frame-empty", x: 0.8, y: 0.2 },
    createdBy: SAM,
    messages: [{
      id: "m1",
      author: SAM,
      text: "Empty for now",
      createdAt: 2,
      mentions: [],
    }],
  },
]);

/**
 * Where a pin's element is drawn, from the translate its layer writes, or undefined while hidden.
 */
function pinAt(thread: string): { x: number; y: number } | undefined {
  const element = document.querySelector<HTMLElement>(
    `[data-comment-pin='${thread}']`,
  );
  if (element === null || element.hidden) return undefined;
  const match = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(
    element.style.transform,
  );
  return match === null ? undefined : { x: Number(match[1]), y: Number(match[2]) };
}

/**
 * Whether two points are within a pixel and a half of each other.
 */
function near(
  one: { x: number; y: number } | undefined,
  x: number,
  y: number,
): boolean {
  return one !== undefined && Math.abs(one.x - x) <= 1.5 &&
    Math.abs(one.y - y) <= 1.5;
}

/**
 * Dragging the commented sticky carries its pin while it moves and leaves it on the sticky where
 * it is dropped; the frame's pin does not move.
 */
export async function pinFollowsADraggedSticky(): Promise<void> {
  // Pins first, then a drag checked mid-way and after the drop.
  const state = await settledHarness();
  await waitUntil(() => pinAt("t-sticky") !== undefined, "the sticky's pin");
  const start = expectDefined(pinAt("t-sticky"), "the sticky's pin");
  const frame = expectDefined(pinAt("t-frame"), "the frame's pin");
  const middle = expectDefined(
    state.blockOnScreen("sticky-one"),
    "the sticky on screen",
  );
  const zoom = state.camera().zoom;
  const by = { x: 160, y: 40 };
  let seenMidway = false;
  await dragOnCanvas(state.canvas, { x: middle.x + 30, y: middle.y + 20 }, {
    x: middle.x + 30 + by.x,
    y: middle.y + 20 + by.y,
  }, {
    steps: 8,
    onStep: (step) => {
      // Half way through, the pin has left its first place with the sticky.
      if (step === 4) {
        seenMidway = (pinAt("t-sticky")?.x ?? start.x) > start.x + 40;
      }
    },
  });
  expectTrue(seenMidway, "the pin moves with the sticky during the drag");
  await waitUntil(
    () => near(pinAt("t-sticky"), start.x + by.x, start.y + by.y),
    "the pin on the sticky where it was dropped",
  );
  const moved = expectDefined(
    state.blocks().find((block) => block.id === "sticky-one"),
    "sticky",
  );
  expectTrue(
    moved.x > 80 + (by.x / zoom) * 0.9,
    "the sticky moved on the board",
  );
  expectTrue(near(pinAt("t-frame"), frame.x, frame.y), "the frame's pin stays");
}

/**
 * A pan carries every pin by the distance the view moved.
 */
export async function pinsFollowAPan(): Promise<void> {
  // Pins first, then the camera moved by a known distance.
  const state = await settledHarness();
  await waitUntil(() => pinAt("t-frame") !== undefined, "the frame's pin");
  const sticky = expectDefined(pinAt("t-sticky"), "the sticky's pin");
  const frame = expectDefined(pinAt("t-frame"), "the frame's pin");
  const camera = state.camera();
  state.setCamera({
    ...camera,
    x: camera.x + 50 / camera.zoom,
    y: camera.y + 30 / camera.zoom,
  });
  await waitForSteadyCamera(() => state.camera());
  await waitUntil(
    () => near(pinAt("t-sticky"), sticky.x - 50, sticky.y - 30),
    "the sticky's pin moved with the view",
  );
  expectTrue(
    near(pinAt("t-frame"), frame.x - 50, frame.y - 30),
    "the frame's pin too",
  );
}
