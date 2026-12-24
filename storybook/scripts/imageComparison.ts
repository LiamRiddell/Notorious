/**
 * @module
 * Compares a screenshot with its baseline, pixel by pixel, with a small tolerance: a pixel
 * differs when any channel is further apart than `channelTolerance`, and two images match when
 * no more than `maxDifferentShare` of their pixels differ. Fonts and antialiasing move a few
 * edge pixels between machines; a changed component moves many more.
 *
 * One changed word is a few hundred pixels in a picture of a million, under that share, so the
 * picture is also read in square tiles (#3054): noise spreads over the page, and a changed word
 * lands in a few tiles. A tile with more than `maxTilePixels` differing pixels is always answered,
 * and decides the match only when `tilesDecide` says so.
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
  /**
   * The most pixels that may differ inside any one square tile of TILE_SIZE.
   */
  readonly maxTilePixels: number;
  /**
   * True when a tile over `maxTilePixels` makes the pictures differ; false when it is only answered.
   */
  readonly tilesDecide: boolean;
}

/**
 * The side, in pixels, of the square tiles the picture is read in.
 */
export const TILE_SIZE = 32;

/**
 * The tolerance the screenshot script uses: a channel within 16 of 255, one pixel in a thousand,
 * and tiles that are answered from 25 differing pixels up and do not decide the match, until the
 * baselines they name have been retaken.
 */
export const DEFAULT_TOLERANCE: ComparisonTolerance = Object.freeze({
  channelTolerance: 16,
  maxDifferentShare: 0.001,
  maxTilePixels: 24,
  tilesDecide: false,
});

/**
 * One tile of a picture: how many of its pixels differ, and where its top left corner is, so a
 * person knows where to look.
 */
export interface ChangedTile {
  readonly left: number;
  readonly top: number;
  readonly pixels: number;
}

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
  /**
   * The tile with the most differing pixels, when it holds more than `maxTilePixels`.
   */
  readonly changedTile: ChangedTile | undefined;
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
  const tile = Number.isFinite(tolerance.maxTilePixels)
    ? Math.min(TILE_SIZE * TILE_SIZE, Math.max(0, tolerance.maxTilePixels))
    : DEFAULT_TOLERANCE.maxTilePixels;
  return {
    channelTolerance: channel,
    maxDifferentShare: share,
    maxTilePixels: tile,
    tilesDecide: tolerance.tilesDecide,
  };
}

/**
 * Counts the pixels that differ between two images of one size, in the whole image and in each
 * tile, and answers the total and the tile that holds the most.
 */
function countDifferences(
  actual: RgbaImage,
  expected: RgbaImage,
  channelTolerance: number,
): { readonly differentPixels: number; readonly fullestTile: ChangedTile } {
  const tilesAcross = Math.max(1, Math.ceil(actual.width / TILE_SIZE));
  const tiles = new Uint32Array(tilesAcross * Math.ceil(actual.height / TILE_SIZE));
  let differentPixels = 0;
  let fullest = 0;
  let mostPixels = 0;
  // A pixel differs when any one of its four channels is further apart than the tolerance.
  for (let at = 0; at < actual.pixels.length; at += 4) {
    for (let channel = 0; channel < 4; channel++) {
      const gap = Math.abs(
        (actual.pixels[at + channel] ?? 0) -
          (expected.pixels[at + channel] ?? 0),
      );
      if (gap <= channelTolerance) continue;
      differentPixels++;
      const pixel = at / 4;
      const tile = Math.floor(pixel / actual.width / TILE_SIZE) * tilesAcross +
        Math.floor((pixel % actual.width) / TILE_SIZE);
      const count = (tiles[tile] ?? 0) + 1;
      tiles[tile] = count;
      if (count > mostPixels) {
        mostPixels = count;
        fullest = tile;
      }
      break;
    }
  }
  const left = (fullest % tilesAcross) * TILE_SIZE;
  const top = Math.floor(fullest / tilesAcross) * TILE_SIZE;
  return { differentPixels, fullestTile: { left, top, pixels: mostPixels } };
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
    return {
      matches: false,
      sameSize,
      differentPixels: 0,
      differentShare: 1,
      changedTile: undefined,
    };
  }
  const limits = sanitizedTolerance(tolerance);
  const { differentPixels, fullestTile } = countDifferences(
    actual,
    expected,
    limits.channelTolerance,
  );
  // The share always decides; a tile over the limit is answered, and decides only when asked to.
  const total = actual.pixels.length / 4;
  const differentShare = total === 0 ? 0 : differentPixels / total;
  const changedTile = fullestTile.pixels > limits.maxTilePixels ? fullestTile : undefined;
  return {
    matches: differentShare <= limits.maxDifferentShare &&
      (changedTile === undefined || !limits.tilesDecide),
    sameSize,
    differentPixels,
    differentShare,
    changedTile,
  };
}
