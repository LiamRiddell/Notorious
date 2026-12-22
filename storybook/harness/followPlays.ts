/// <reference lib="dom" />
/**
 * @module
 * Following a collaborator's view (#153, ADR-0151), on the board with its chrome: following Ayo
 * frames the canvas in Ayo's color with a "Following Ayo" pill, and the view takes Ayo's each time
 * it changes; the wheel stops it, the pill goes, and Ayo's next move no longer moves the view.
 * Stop and Ayo leaving end it too.
 */
import { pageSceneTheme, peerColor, type Rect } from "@notorious/canvas";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";
import { colorText } from "../../packages/app/src/sessionColor.ts";
import { followCamera } from "../../packages/plugin-presence/src/viewFollowing.ts";
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectKitShadow, expectKitType } from "./kitSurfaceChecks.ts";
import { SHOWN_PRESENCE } from "../../packages/plugin-presence/src/presenceShown.ts";

type Harness = Awaited<ReturnType<typeof settledHarness>>;

/**
 * Ayo, a person on the board, looking at `view`.
 */
function ayo(view: Rect): PresenceEntry {
  return {
    session: "peer-ayo",
    name: "Ayo",
    kind: "person",
    cursor: null,
    selection: [],
    view,
  };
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
 * Checks the camera shows `view` as following does: centered, as wide as the canvas.
 */
function expectShowing(state: Harness, view: Rect, what: string): void {
  const expected = followCamera(view, {
    width: state.canvas.clientWidth,
    height: state.canvas.clientHeight,
  });
  const camera = useBoardStore.getState().camera;
  if (expected === null || camera === null) {
    throw new StoryCheckError("no camera");
  }
  expectNear(camera.zoom, expected.zoom, 0.001, `${what}: zoom`);
  expectNear(camera.x, expected.x, 1, `${what}: across`);
  expectNear(camera.y, expected.y, 1, `${what}: down`);
}

/**
 * Checks the frame and the pill show, in Ayo's color, naming Ayo.
 */
async function expectFramed(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-follow-pill]") !== null,
    "the pill",
  );
  const pill = document.querySelector<HTMLElement>("[data-follow-pill]");
  const frame = document.querySelector<HTMLElement>(
    '[data-follow-frame="peer-ayo"]',
  );
  if (pill === null || frame === null) {
    throw new StoryCheckError("no frame or pill");
  }
  expectTrue(
    pill.textContent?.includes("Following Ayo") === true,
    "the pill names Ayo",
  );
  // Turn Ayo's peer color into the browser's own spelling of it, by reading it back off a probe.
  const style = getComputedStyle(document.documentElement);
  const color = colorText(
    peerColor(
      pageSceneTheme((token) => style.getPropertyValue(token)),
      "peer-ayo",
    ),
  );
  const probe = document.createElement("span");
  probe.style.color = color;
  document.body.append(probe);
  const wanted = getComputedStyle(probe).color;
  probe.remove();
  expectEqual(
    getComputedStyle(frame).borderTopColor,
    wanted,
    "the frame in Ayo's color",
  );
  expectEqual(
    getComputedStyle(frame).borderTopWidth,
    "2px",
    "the frame 2 px wide",
  );
}

/**
 * Follows Ayo, who moves; a wheel on the board stops following, and Ayo's next move stays put.
 */
export async function followsACollaborator(): Promise<void> {
  const state = await settledHarness();
  const first = { x: 200, y: 100, w: 800, h: 500 };
  useBoardStore.getState().setPeers([ayo(first)]);
  state.run("app.view.follow", { session: "peer-ayo" });
  await expectFramed();
  await cameraSettled();
  expectShowing(state, first, "Ayo's first view");
  // Ayo moves and zooms in: the view follows.
  const second = { x: -300, y: 400, w: 400, h: 250 };
  useBoardStore.getState().setPeers([ayo(second)]);
  await cameraSettled();
  expectShowing(state, second, "Ayo's next view");
  // A pointer that only moves keeps following.
  state.canvas.dispatchEvent(
    new PointerEvent("pointermove", { bubbles: true, clientX: 50 }),
  );
  expectEqual(
    SHOWN_PRESENCE.shown.following?.session,
    "peer-ayo",
    "a move keeps it",
  );
  // The wheel is the person's own move: following stops and the frame goes.
  const box = state.canvas.getBoundingClientRect();
  state.canvas.dispatchEvent(
    new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  );
  await waitUntil(
    () => document.querySelector("[data-follow-pill]") === null,
    "the pill gone",
  );
  expectEqual(
    document.querySelector("[data-follow-frame]"),
    null,
    "the frame gone",
  );
  await cameraSettled();
  const stopped = useBoardStore.getState().camera;
  useBoardStore.getState().setPeers([
    ayo({ x: 5_000, y: 5_000, w: 300, h: 200 }),
  ]);
  await cameraSettled();
  expectEqual(
    JSON.stringify(useBoardStore.getState().camera),
    JSON.stringify(stopped),
    "Ayo's next move no longer moves the view",
  );
  await stopAndLeave(state);
}

/**
 * Stop on the pill ends following, and so does Ayo leaving.
 */
async function stopAndLeave(state: Harness): Promise<void> {
  state.run("app.view.follow", { session: "peer-ayo" });
  await expectFramed();
  const stop = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "[data-follow-pill] button",
    ),
  ]
    .find((button) => button.textContent?.trim() === "Stop");
  if (stop === undefined) throw new StoryCheckError("no Stop on the pill");
  stop.click();
  await waitUntil(
    () => SHOWN_PRESENCE.shown.following === null,
    "Stop ends it",
  );
  state.run("app.view.follow", { session: "peer-ayo" });
  await expectFramed();
  useBoardStore.getState().setPeers([]);
  await waitUntil(
    () => document.querySelector("[data-follow-pill]") === null,
    "Ayo left",
  );
}

/**
 * The frame and the pill while following Ayo, left showing for the eye in both themes.
 */
export async function followingFrame(): Promise<void> {
  const state = await settledHarness();
  const view = { x: 0, y: 0, w: 900, h: 600 };
  useBoardStore.getState().setPeers([ayo(view)]);
  state.run("app.view.follow", { session: "peer-ayo" });
  await expectFramed();
  await cameraSettled();
  expectShowing(state, view, "Ayo's view");
  // The pill floats in the kit's shadow and says its words in text-body-medium (#1180).
  const pill = document.querySelector("[data-follow-pill]");
  expectTrue(pill !== null, "the Following pill");
  expectKitShadow(pill, "--shadow-float", "the Following pill");
  const label = pill.querySelector("span");
  expectTrue(label !== null, "the pill's words");
  expectKitType(label, "text-body-medium", "the pill's words");
}
