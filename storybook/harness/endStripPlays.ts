/// <reference lib="dom" />
/**
 * @module
 * The checks of the end strip stories (agent chat step 3): a dock and an undock each resize the
 * renderer exactly once however long they take, the card is clipped while the camera moves and
 * whole again at the end, the camera refits and goes back, and a strip held from the start leaves
 * the board in the room that is left. Each runs on the story's own published control.
 */
import { expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { animationFrames, waitForSteadyCamera } from "./gestures.ts";
import { panDrawsNoToolbar } from "./toolbarPlays.ts";
import { waitUntil } from "./editSteps.ts";
import type { EndStripControl } from "./endStripStory.tsx";
import { readHarness } from "./harnessState.ts";
import { seenSpan, spanOnScreen } from "./endStripRefitRule.ts";
import { KEEP_MARGIN } from "@notorious/canvas";

/**
 * The control the story published, or null before the board is drawn.
 */
function control(): EndStripControl | null {
  const found: unknown = Reflect.get(globalThis, "notoriousEndStrip");
  if (typeof found !== "object" || found === null) return null;
  const members = ["dock", "undock", "resizes", "held"] as const;
  if (!members.every((name) => typeof Reflect.get(found, name) === "function")) return null;
  return {
    dock: (width, animate) =>
      Boolean(Reflect.apply(Reflect.get(found, "dock"), found, [width, animate])),
    undock: (animate) => Boolean(Reflect.apply(Reflect.get(found, "undock"), found, [animate])),
    resizes: () => Number(Reflect.apply(Reflect.get(found, "resizes"), found, [])),
    held: () => Number(Reflect.apply(Reflect.get(found, "held"), found, [])),
    close: () => {},
  };
}

/**
 * The board's card.
 */
function card(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".nui-workspace[data-surface='board'] > .nui-lifted");
}

/**
 * Waits until the story's board is drawn and its control published, and answers the control.
 */
export async function readyControl(): Promise<EndStripControl> {
  await waitUntil(
    () => document.querySelector("[data-harness-ready='true']") !== null,
    "the board",
  );
  await waitUntil(() => control() !== null, "the story's control");
  const found = control();
  expectTrue(found !== null, "the story publishes its control");
  return found;
}

/**
 * What the refit of a dock reads against: the blocks before it, the camera before and after, the
 * canvas's width before and after, and its height.
 */
interface RefitReading {
  readonly blocks: readonly {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  }[];
  readonly home: { readonly x: number; readonly y: number; readonly zoom: number };
  readonly docked: { readonly x: number; readonly y: number; readonly zoom: number };
  readonly roomBefore: number;
  readonly roomAfter: number;
  readonly height: number;
}

/**
 * Checks a refit against the rule of ADR-0629.
 */
function expectRefitRule(reading: RefitReading): void {
  const { home, docked, roomBefore, roomAfter, height } = reading;
  const blocksBefore = reading.blocks;
  // ADR-0629: a view bound by its width zooms by the room's change; content that was in view and
  // does not fit the room less the kept margin on each side is zoomed out until it does, and is
  // centered in the room. A view bound by its height keeps its zoom. Either way the part that was
  // in view lies inside the room that is left, with the kept margin.
  const seen = seenSpan(blocksBefore, home, { width: roomBefore, height });
  const scaled = home.zoom * (roomAfter / roomBefore);
  const fitted = docked.zoom !== home.zoom && Math.abs(docked.zoom - scaled) > 1e-6;
  expectTrue(seen !== null, "blocks were in view before the dock");
  if (seen !== null) {
    const onScreen = spanOnScreen(seen, docked);
    expectTrue(
      onScreen.left >= KEEP_MARGIN - 1 && onScreen.right <= roomAfter - KEEP_MARGIN + 1,
      `what was in view keeps ${KEEP_MARGIN} px from the room's edges (${
        onScreen.left.toFixed(1)
      } to ${onScreen.right.toFixed(1)} of ${roomAfter})`,
    );
    if (fitted) {
      expectTrue(docked.zoom < scaled, "a zoom that is not the room's change is a zoom out to fit");
      expectNear(
        onScreen.right - onScreen.left,
        roomAfter - 2 * KEEP_MARGIN,
        1,
        "the zoom out fills the room less the kept margins",
      );
      expectNear(
        (onScreen.left + onScreen.right) / 2,
        roomAfter / 2,
        1,
        "what was in view is centered in the room that is left",
      );
    }
  }
  if (docked.zoom !== home.zoom && !fitted) {
    expectNear(docked.zoom, scaled, 1e-6, "the zoom follows the room");
  }
  if (!fitted) {
    const middleBefore = home.x + roomBefore / 2 / home.zoom;
    const middleAfter = docked.x + roomAfter / 2 / docked.zoom;
    expectNear(
      middleAfter,
      middleBefore,
      1,
      "the middle of the room that was shown stays the middle",
    );
  }
}

/**
 * A dock then an undock on the large board: the renderer resizes once for each, the card is clipped
 * while the strip moves and whole after, the camera refits and comes back.
 */
export async function dockAndUndockResizeOnce(): Promise<void> {
  const strip = await readyControl();
  const harness = readHarness(globalThis);
  expectTrue(harness !== undefined, "the harness");
  const home = harness.camera();
  const blocksBefore = harness.blocks().map(({ x, y, w, h }) => ({ x, y, w, h }));
  const roomBefore = harness.canvas.getBoundingClientRect().width;
  const before = strip.resizes();
  expectEqual(strip.dock(400, true), true, "the dock being accepted");
  await waitUntil(() => card()?.style.clipPath !== "", "the card clipped while it moves");
  await waitUntil(() => strip.held() === 400, "the layout holding the strip");
  await waitUntil(() => card()?.style.clipPath === "", "the card whole again");
  expectEqual(strip.resizes() - before, 1, "the renderer's resizes for one dock");
  // The camera glides over its own beat, which can outlast the clip, so it is read once it rests.
  const docked = await waitForSteadyCamera(() => harness.camera());
  // A view that is bound by its height keeps its zoom (the rule in the end strip's refit), and one
  // bound by its width zooms out; either way the board point under the middle of the room that
  // was shown is under the middle of the room that is left, and the zoom never grows.
  expectTrue(docked.zoom <= home.zoom, "the zoom does not grow with the room that is left");
  const roomAfter = harness.canvas.getBoundingClientRect().width;
  expectNear(roomBefore - roomAfter, 400, 1, "the canvas room shrank by the strip's width");
  // The camera moved: with no refit it would stay as it was while the room shrank under it.
  const moved = docked.x !== home.x || docked.y !== home.y || docked.zoom !== home.zoom;
  expectTrue(moved, "the camera refit when the room shrank");
  expectRefitRule({
    blocks: blocksBefore,
    home,
    docked,
    roomBefore,
    roomAfter,
    height: harness.canvas.getBoundingClientRect().height,
  });
  const mid = strip.resizes();
  expectEqual(strip.undock(true), true, "the undock being accepted");
  await waitUntil(() => strip.held() === 0, "the layout giving the strip back");
  await waitUntil(() => card()?.style.clipPath === "", "the card whole again");
  await waitUntil(() => harness.camera().zoom === home.zoom, "the camera back where it was");
  expectEqual(strip.resizes() - mid, 1, "the renderer's resizes for one undock");
  expectNear(harness.camera().x, home.x, 0.5, "the camera's x back");
}

/**
 * Docks the strip first (a width above 0), then runs the toolbar's pan check on the largest board,
 * which zooms in to a block and selects it: the toolbar is read at the same zoom with the strip
 * held and without.
 */
export async function toolbarBesideTheStrip(width: number): Promise<void> {
  const strip = await readyControl();
  if (width > 0) {
    expectEqual(strip.dock(width, false), true, "the dock being accepted");
    await waitUntil(() => strip.held() === width, "the layout holding the strip");
    await animationFrames(10);
  }
  await panDrawsNoToolbar();
}

/**
 * With the strip held from the start the card is narrower by the strip and its end is not clipped.
 */
export async function cardBesideTheStrip(width: number): Promise<void> {
  const strip = await readyControl();
  await waitUntil(() => strip.held() === width, "the layout holding the strip");
  const element = card();
  expectTrue(element !== null, "the board's card");
  await waitUntil(
    () => element.getBoundingClientRect().width < innerWidth - width,
    "the card narrower",
  );
  expectEqual(element.style.clipPath, "", "no clip once the layout has the width");
}

/**
 * The card as it looks mid dock: its end edge clipped by `width`, the layout not yet changed.
 */
export async function cardClipped(width: number): Promise<void> {
  await readyControl();
  const element = card();
  expectTrue(element !== null, "the board's card");
  await waitUntil(() => element.style.clipPath !== "", "the clip");
  const rtl = document.documentElement.dir === "rtl";
  expectEqual(
    element.style.clipPath.replaceAll(" ", ""),
    rtl ? `inset(0px0px0px${width}px)` : `inset(0px${width}px0px0px)`,
    "the clip on the end edge",
  );
}
