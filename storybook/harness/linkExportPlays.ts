/// <reference lib="dom" />
/**
 * @module
 * The export of 1,000 link cards with their kept pictures, timed (0.31.0 S3,
 * `export.link-cards.frame`): every card is painted into an off-screen image at 4x (the scale
 * lowered where the longest side would pass 8,192 pixels) by the selection painter, a slice a frame
 * as the export does, and the page's frames are timed meanwhile. The longest frame and its 95th
 * percentile are published for the probe (`linkCardsProbe.ts`) as
 * `globalThis.notoriousLinkExportProbe`.
 */
import {
  blocksBounds,
  imageSize,
  offscreenCanvas,
  type PaintedPicture,
  SelectionPainter,
} from "@notorious/canvas";
import { FALLBACK_THEME } from "../../packages/canvas/src/sceneThemeFallback.ts";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";

/**
 * The export's scale: 4x.
 */
export const EXPORT_SCALE = 4;

/**
 * A kept picture, 300 by 225, painted once and shared by every card.
 */
function keptPicture(): PaintedPicture {
  const canvas = new OffscreenCanvas(300, 225);
  const context = canvas.getContext("2d");
  if (context !== null) {
    const gradient = context.createLinearGradient(0, 0, 300, 225);
    gradient.addColorStop(0, "#334155");
    gradient.addColorStop(1, "#f97316");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 300, 225);
  }
  return { image: canvas, width: 300, height: 225 };
}

/**
 * The frame times, in milliseconds, of the page while `painter` paints a slice a frame.
 */
async function timedFrames(
  painter: SelectionPainter,
  paints: number[] = [],
): Promise<number[]> {
  const frames: number[] = [];
  let last = performance.now();
  while (!painter.done) {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => {
        const before = performance.now();
        painter.paint();
        paints.push(performance.now() - before);
        resolve();
      })
    );
    const now = performance.now();
    frames.push(now - last);
    last = now;
  }
  return frames;
}

/**
 * Paints the board's link cards at 4x and publishes the longest page frame and the 95th percentile.
 */
export async function exportFramesStayShort(): Promise<void> {
  const state = await settledHarness();
  const blocks = [...state.blocks()];
  const bounds = expectDefined(
    blocksBounds(blocks) ?? undefined,
    "the cards' bounds",
  );
  const size = imageSize(bounds, EXPORT_SCALE);
  const canvas = expectDefined(
    offscreenCanvas(size.width, size.height) ?? undefined,
    "a canvas",
  );
  const picture = keptPicture();
  const painter = new SelectionPainter(
    canvas.context,
    { blocks, paths: [], theme: FALLBACK_THEME, pictures: () => picture },
    size,
  );
  const paints: number[] = [];
  const frames = await timedFrames(painter, paints);
  const sorted = [...frames].sort((one, other) => one - other);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  expectTrue(frames.length > 0, "the painter ran");
  Reflect.set(globalThis, "notoriousLinkExportProbe", {
    blocks: blocks.length,
    frames: frames.length,
    scale: size.scale,
    p95,
    max: sorted.at(-1) ?? 0,
    // Which frame was longest and every frame's time, so a long frame is placed in the run.
    longestFrame: frames.indexOf(sorted.at(-1) ?? 0),
    frameTimes: frames.map((frame) => Math.round(frame * 10) / 10),
    // How long each slice's own paint call ran, apart from the rest of its frame.
    paintTimes: paints.map((paint) => Math.round(paint * 10) / 10),
  });
}
