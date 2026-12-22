/**
 * @module
 * Compares a screenshot with its baseline, pixel by pixel, with a small tolerance: a pixel
 * differs when any channel is further apart than `channelTolerance`, and two images match when
 * no more than `maxDifferentShare` of their pixels differ. Fonts and antialiasing move a few
 * edge pixels between machines; a changed component moves many more.
 */
import type { RgbaImage } from "./pngDecoder.ts";

/**
 * How close two images must be to match.
 */
export interface ComparisonTolerance {
  /**
   * The largest difference in any one channel, from 0 to 255, that still counts as the same.
   */
  readonly channelTolerance: number;
  /**
   * The largest share of pixels, from 0 to 1, that may differ in a match.
   */
  readonly maxDifferentShare: number;
}

/**
 * The tolerance the screenshot script uses: a channel within 16 of 255, and one pixel in a
 * thousand.
 */
export const DEFAULT_TOLERANCE: ComparisonTolerance = Object.freeze({
  channelTolerance: 16,
  maxDifferentShare: 0.001,
});

/**
 * What a comparison found.
 */
export interface ComparisonResult {
  /**
   * Whether the images match within the tolerance.
   */
  readonly matches: boolean;
  /**
   * Whether the images have the same size; images of different sizes never match.
   */
  readonly sameSize: boolean;
  /**
   * How many pixels differ.
   */
  readonly differentPixels: number;
  /**
   * The share of pixels that differ, from 0 to 1.
   */
  readonly differentShare: number;
}

/**
 * A tolerance with every value kept to its range; anything not a number is the default.
 */
function sanitizedTolerance(
  tolerance: ComparisonTolerance,
): ComparisonTolerance {
  const channel = Number.isFinite(tolerance.channelTolerance)
    ? Math.min(255, Math.max(0, tolerance.channelTolerance))
    : DEFAULT_TOLERANCE.channelTolerance;
  const share = Number.isFinite(tolerance.maxDifferentShare)
    ? Math.min(1, Math.max(0, tolerance.maxDifferentShare))
    : DEFAULT_TOLERANCE.maxDifferentShare;
  return { channelTolerance: channel, maxDifferentShare: share };
}

/**
 * Compares two images.
 */
export function compareImages(
  actual: RgbaImage,
  expected: RgbaImage,
  tolerance: ComparisonTolerance = DEFAULT_TOLERANCE,
): ComparisonResult {
  const sameSize = actual.width === expected.width &&
    actual.height === expected.height &&
    actual.pixels.length === expected.pixels.length &&
    actual.pixels.length % 4 === 0;
  if (!sameSize) {
    return { matches: false, sameSize, differentPixels: 0, differentShare: 1 };
  }
  const { channelTolerance, maxDifferentShare } = sanitizedTolerance(tolerance);
  // A pixel differs when any one of its four channels is further apart than the tolerance.
  let differentPixels = 0;
  for (let at = 0; at < actual.pixels.length; at += 4) {
    for (let channel = 0; channel < 4; channel++) {
      const gap = Math.abs(
        (actual.pixels[at + channel] ?? 0) -
          (expected.pixels[at + channel] ?? 0),
      );
      if (gap > channelTolerance) {
        differentPixels++;
        break;
      }
    }
  }
  const total = actual.pixels.length / 4;
  const differentShare = total === 0 ? 0 : differentPixels / total;
  return {
    matches: differentShare <= maxDifferentShare,
    sameSize,
    differentPixels,
    differentShare,
  };
}
