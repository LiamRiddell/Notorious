/**
 * @module
 * A thousand locked blocks on screen (#2342, ADR-0473): the overlay's padlock badges cost the same
 * handful of canvas calls each, never a call more as the count grows, and a lookup that has
 * nothing for the lock still draws every disc. The cap of MAX_LOCK_BADGES a frame is the scene's
 * own; its reading in a browser is the overlay's story.
 */
import { assert, assertEquals } from "@std/assert";
import type { Camera, Rect } from "../src/camera.ts";
import {
  type BadgeColors,
  type BadgeContext,
  drawLockBadges,
  MAX_LOCK_BADGES,
} from "../src/overlayBadges.ts";
import { joinOverlayGlyphs } from "../src/overlayGlyphs.ts";
import { assertFasterThan } from "#test-kit";

const COLORS: BadgeColors = { fill: "#fff", ink: "#111", edge: "#999" };
const CAMERA: Camera = { x: 0, y: 0, zoom: 1 };

/**
 * A 2D context double that counts every call and every property set, and holds no state.
 */
class CountingContext implements BadgeContext {
  calls = 0;
  lineWidth = 1;
  strokeStyle = "";
  fillStyle = "";
  globalAlpha = 1;
  beginPath = () => void this.calls++;
  moveTo = () => void this.calls++;
  lineTo = () => void this.calls++;
  quadraticCurveTo = () => void this.calls++;
  bezierCurveTo = () => void this.calls++;
  closePath = () => void this.calls++;
  fill = () => void this.calls++;
  save = () => void this.calls++;
  restore = () => void this.calls++;
  translate = () => void this.calls++;
  scale = () => void this.calls++;
  arc = () => void this.calls++;
  stroke = () => void this.calls++;
}

/**
 * The calls drawing `count` badges makes.
 */
function callsFor(count: number): number {
  const context = new CountingContext();
  drawLockBadges(context, locked(count), COLORS, CAMERA);
  return context.calls;
}

/**
 * `count` locked blocks of 120 by 80 board units laid out in a grid.
 */
function locked(count: number): Rect[] {
  return Array.from({ length: count }, (_, at) => ({
    x: (at % 40) * 140,
    y: Math.floor(at / 40) * 100,
    w: 120,
    h: 80,
  }));
}

Deno.test("overlay lock badges: a thousand cost the same calls each as one, and fit a frame", () => {
  joinOverlayGlyphs(() => "M0 0H960V-960H0Z");
  const one = callsFor(1);
  const each = callsFor(2) - one;
  assert(each > 0, "a badge is drawn");
  const started = performance.now();
  const many = callsFor(MAX_LOCK_BADGES);
  const elapsed = performance.now() - started;
  assertEquals(many, one + each * (MAX_LOCK_BADGES - 1), "no call more per badge as they grow");
  // The frame is 16 ms in all; the draw's own share, on a context that paints nothing, is a sliver.
  assertFasterThan(elapsed, 16, `a thousand badges took ${elapsed.toFixed(1)} ms`);
});

Deno.test("overlay lock badges: with no path for the lock, or hostile path data, every disc is still drawn", () => {
  for (const data of [null, "", "M".repeat(20_001), "<script>1e999</script>"]) {
    joinOverlayGlyphs(() => data);
    assert(callsFor(MAX_LOCK_BADGES) >= MAX_LOCK_BADGES * 3, "a disc is drawn for each");
  }
});
