/// <reference lib="dom" />
/**
 * @module
 * The held size check (#3151, pitfall P4): anything on the board that is about a block holds its
 * size on screen at every zoom (design philosophy; the block header's size plays are the model).
 * `expectHeldSize(part, read, zooms)` reads the part's rectangle in screen pixels at 25, 100 and
 * 400 percent and at 34 and 36 percent (either side of the 35 percent swap between a block's card
 * and its placeholder) and fails when its width or height changes by more than a pixel from the
 * first reading, or when its layout (the part's own account of how it is built, such as its
 * children and display) differs between 34 and 36. The rule reads recorded readings, so it is
 * tested on data.
 */
import { StoryCheckError } from "./assertions.ts";

/**
 * The zooms every board part is read at: three far apart and one on each side of the swap.
 */
export const HELD_SIZE_ZOOMS: readonly number[] = Object.freeze([0.25, 1, 4, 0.34, 0.36]);

/**
 * The most a side may change between zooms, in screen pixels.
 */
export const HELD_SIZE_TOLERANCE = 1;

/**
 * One reading of a part at a zoom.
 */
export interface SizeReading {
  readonly zoom: number;
  readonly width: number;
  readonly height: number;
  /**
   * The part's account of how it is built, compared between the two sides of the swap; empty when
   * the part has one layout.
   */
  readonly layout: string;
}

/**
 * The sentences that name each reading whose size differs from the first by more than the
 * tolerance, and the swap's two sides when their layouts differ.
 */
export function heldSizeProblems(
  part: string,
  readings: readonly SizeReading[],
  tolerance: number = HELD_SIZE_TOLERANCE,
): string[] {
  // The first reading is the size every other zoom is held to.
  const first = readings[0];
  if (first === undefined) return [`${part} was not read at any zoom`];
  const problems: string[] = [];
  for (const reading of readings.slice(1)) {
    const wide = Math.abs(reading.width - first.width);
    const tall = Math.abs(reading.height - first.height);
    const unreadable = ![reading.width, reading.height].every(Number.isFinite);
    if (unreadable || wide > tolerance || tall > tolerance) {
      problems.push(
        `${part} is ${reading.width} by ${reading.height} px at ${reading.zoom * 100}% against ` +
          `${first.width} by ${first.height} at ${first.zoom * 100}%; a part about a block holds ` +
          "its size on screen at every zoom",
      );
    }
  }
  const below = readings.find((reading) => reading.zoom === 0.34);
  const above = readings.find((reading) => reading.zoom === 0.36);
  if (below !== undefined && above !== undefined && below.layout !== above.layout) {
    problems.push(
      `${part} is laid out differently at 34% (${below.layout}) and 36% (${above.layout}); it ` +
        "holds one layout across the swap",
    );
  }
  return problems;
}

/**
 * Reads a part at each zoom, in turn, and throws a StoryCheckError naming the readings that moved.
 * `read` sets the camera to `zoom`, waits for it to settle, and returns the part's screen
 * rectangle, or null when the part is not drawn.
 */
export async function expectHeldSize(
  part: string,
  read: (zoom: number) => Promise<SizeReading | null>,
  zooms: readonly number[] = HELD_SIZE_ZOOMS,
): Promise<void> {
  const readings: SizeReading[] = [];
  for (const zoom of zooms) {
    const reading = await read(zoom);
    if (reading === null) throw new StoryCheckError(`${part} is not drawn at ${zoom * 100}%`);
    readings.push(reading);
  }
  const problems = heldSizeProblems(part, readings);
  if (problems.length > 0) throw new StoryCheckError(problems.join("; "));
}

/**
 * Throws a StoryCheckError naming the readings that moved, for a play that has already read the
 * part at each zoom with its own camera moves (`HELD_SIZE_ZOOMS` lists the five it reads). `tolerance`
 * is the most a side may change, in pixels (a pixel by default).
 */
export function expectHeldReadings(
  part: string,
  readings: readonly SizeReading[],
  tolerance: number = HELD_SIZE_TOLERANCE,
): void {
  const problems = heldSizeProblems(part, readings, tolerance);
  if (problems.length > 0) throw new StoryCheckError(problems.join("; "));
}

/**
 * A reading of an element's rectangle on screen at `zoom`, with its layout named by its display and
 * its child count.
 */
export function readElement(element: Element, zoom: number): SizeReading {
  const box = element.getBoundingClientRect();
  const display = getComputedStyle(element).display;
  return {
    zoom,
    width: Math.round(box.width * 100) / 100,
    height: Math.round(box.height * 100) / 100,
    layout: `${display}, ${element.childElementCount} children`,
  };
}
