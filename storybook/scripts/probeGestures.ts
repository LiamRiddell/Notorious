/**
 * @module
 * The gestures the performance probe makes on a block of the 10,000 block board
 * (performanceProbe.ts), with Playwright's real mouse: a drag round a circle, and a resize that
 * pulls a block's right handle out and back. Each runs for a few seconds while the page records
 * its frames. The scripts here run in the page and read the story harness
 * (storybook/harness/harnessState.ts) to find a block near the middle, show it at a zoom, and
 * say where its middle and its right handle are on the page.
 */
import { delay } from "../../packages/common/module.ts";
import { type FrameStatistics, frameStatistics } from "./frameStatistics.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * A point on the page, in CSS pixels from its top left corner.
 */
export interface PagePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * A block as the fake board holds it: its place and size in board units.
 */
export interface ProbeBlock {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * How long a drag or a resize goes on, in milliseconds.
 */
export const BLOCK_GESTURE_MS = 3_000;

/**
 * The radius of the circle a drag goes round, in CSS pixels.
 */
export const DRAG_RADIUS = 120;

/**
 * How far a resize pulls a handle out at its furthest, in CSS pixels.
 */
export const RESIZE_PULL = 160;

/**
 * A point on a circle of `radius` about `center` at `angle` radians, rounded to a tenth of a
 * pixel. A radius or an angle that is not finite gives the center.
 */
export function circlePoint(
  center: PagePoint,
  radius: number,
  angle: number,
): PagePoint {
  if (!Number.isFinite(radius) || !Number.isFinite(angle)) return center;
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    x: round(center.x + Math.cos(angle) * radius),
    y: round(center.y + Math.sin(angle) * radius),
  };
}

/**
 * How far along a back and forth pull a resize is after `elapsedMs`: 0 at the start, 1 at its
 * furthest after half a second, and back to 0 at one second, again and again.
 */
export function pullShare(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  const phase = (elapsedMs % 1_000) / 1_000;
  return phase <= 0.5 ? phase * 2 : (1 - phase) * 2;
}

/**
 * A script for the page that answers the id of the block of `kind` (any kind for null) whose
 * middle is nearest the middle of the canvas, or null when there is none.
 */
export function nearestBlockScript(kind: string | null): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    if (harness === undefined) return null;
    const kind = ${JSON.stringify(kind)};
    const box = harness.canvas.getBoundingClientRect();
    let found = null;
    let nearest = Infinity;
    for (const block of harness.blocks()) {
      if (kind !== null && block.kind !== kind) continue;
      const at = harness.blockOnScreen(block.id);
      if (at === undefined) continue;
      const distance = (at.x - box.width / 2) ** 2 + (at.y - box.height / 2) ** 2;
      if (distance < nearest) {
        nearest = distance;
        found = block.id;
      }
    }
    return found;
  })()`;
}

/**
 * A script for the page that shows block `id` in the middle of the canvas at `zoom`, at once;
 * false when there is no harness or no such block.
 */
export function showBlockScript(id: string, zoom: number): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    const block = harness?.block(${JSON.stringify(id)});
    if (block === undefined) return false;
    const zoom = ${JSON.stringify(zoom)};
    const width = harness.canvas.clientWidth;
    const height = harness.canvas.clientHeight;
    harness.setCamera({
      x: block.x + block.w / 2 - width / zoom / 2,
      y: block.y + Math.min(block.h, 200) / 2 - height / zoom / 2,
      zoom,
    });
    return true;
  })()`;
}

/**
 * A script for the page that answers where on the page block `id`'s middle, or its right
 * handle, is drawn now, or null. The right handle is where the selection's overlay drew its east
 * handle, or its south east corner for a kind with corners only (the block must be selected), else
 * the middle of the block's right side.
 */
export function blockPointScript(
  id: string,
  where: "middle" | "right-handle",
): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    const bounds = harness?.blockBounds(${JSON.stringify(id)});
    if (bounds === undefined) return null;
    const box = harness.canvas.getBoundingClientRect();
    const right = ${JSON.stringify(where)} === "right-handle";
    const handles = right ? harness.overlay()?.handles : undefined;
    // A note has its four corners and no side handle; the east one when a kind has it.
    const east = handles?.find((one) => one.handle === "e") ??
      handles?.find((one) => one.handle === "se");
    if (east !== undefined) {
      const camera = harness.camera();
      return {
        x: box.left + (east.x - camera.x) * camera.zoom,
        y: box.top + (east.y - camera.y) * camera.zoom,
      };
    }
    return {
      x: box.left + (right ? bounds.x + bounds.w : bounds.x + bounds.w / 2),
      y: box.top + bounds.y + Math.min(bounds.h, 80) / 2,
    };
  })()`;
}

/**
 * A script for the page that answers block `id` as the fake board holds it, or null.
 */
export function blockScript(id: string): string {
  return `(() => {
    const block = globalThis.notoriousStoryHarness?.block(${JSON.stringify(id)});
    return block === undefined ? null : { x: block.x, y: block.y, w: block.w, h: block.h };
  })()`;
}

/**
 * Whether a gesture changed the block the way it should: moved it for a drag, made it wider or
 * narrower for a resize. Anything missing never counts.
 */
export function blockChanged(
  before: ProbeBlock | null,
  after: ProbeBlock | null,
  gesture: "drag" | "resize",
): boolean {
  if (before === null || after === null) return false;
  return gesture === "drag" ? before.x !== after.x || before.y !== after.y : before.w !== after.w;
}

/**
 * Presses at `from` and drags round a circle that starts there for BLOCK_GESTURE_MS, a move
 * every 8 ms, then lets go where it started.
 */
export async function dragGesture(
  page: PlaywrightPage,
  from: PagePoint,
): Promise<void> {
  const center = { x: from.x - DRAG_RADIUS, y: from.y };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const started = performance.now();
  while (performance.now() - started < BLOCK_GESTURE_MS) {
    const angle = ((performance.now() - started) / 1_000) * Math.PI * 2;
    const at = circlePoint(center, DRAG_RADIUS, angle);
    await page.mouse.move(at.x, at.y);
    await delay(8);
  }
  // Let go away from the start, so the drop is a move the board keeps.
  await page.mouse.move(from.x + 40, from.y + 40);
  await page.mouse.up();
}

/**
 * Presses a block's right handle at `handle` and pulls it out RESIZE_PULL pixels and back, over
 * and over, for BLOCK_GESTURE_MS, then lets go a little wider than it started.
 */
export async function resizeGesture(
  page: PlaywrightPage,
  handle: PagePoint,
): Promise<void> {
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  const started = performance.now();
  while (performance.now() - started < BLOCK_GESTURE_MS) {
    const share = pullShare(performance.now() - started);
    await page.mouse.move(handle.x + share * RESIZE_PULL, handle.y);
    await delay(8);
  }
  await page.mouse.move(handle.x + 40, handle.y);
  await page.mouse.up();
}

/**
 * Starts recording frame times in the page.
 */
export const START_RECORDING = `(() => {
  const frames = [];
  globalThis.notoriousProbeFrames = frames;
  const record = (time) => {
    if (globalThis.notoriousProbeFrames !== frames) return;
    frames.push(time);
    requestAnimationFrame(record);
  };
  requestAnimationFrame(record);
  return true;
})()`;

/**
 * Stops recording and answers the frame times.
 */
export const STOP_RECORDING = `(() => {
  const frames = globalThis.notoriousProbeFrames ?? [];
  globalThis.notoriousProbeFrames = null;
  return frames;
})()`;

/**
 * Records the frames the page draws while `gesture` runs, and answers their statistics.
 */
export async function recordFrames(
  page: PlaywrightPage,
  gesture: () => Promise<void>,
): Promise<FrameStatistics | undefined> {
  await page.evaluate<boolean>(START_RECORDING);
  await gesture();
  return frameStatistics(await page.evaluate<unknown[]>(STOP_RECORDING));
}

/**
 * Switches the page's theme `times` times, light and dark in turn, a quarter of a second apart,
 * as a person flipping the system's theme would (#130): the scene draws every block's colors
 * again each time.
 */
export async function themeGesture(
  page: PlaywrightPage,
  times = 6,
): Promise<void> {
  for (let step = 0; step < times; step++) {
    const theme = step % 2 === 0 ? "dark" : "light";
    await page.evaluate<null>(
      `(() => { document.documentElement.setAttribute("data-theme", "${theme}"); return null; })()`,
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
