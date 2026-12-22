/**
 * @module
 * The held size rule for a block's name label (#3691, part of #3151): the name, the title the
 * name layer draws in a block's header, holds its type size and its height on screen at 25, 34,
 * 36, 100 and 400 percent, its width follows its text only (so it is held at 100 and 400 percent,
 * where the whole text is shown, and nowhere a narrower block cuts it), and it is shown on both
 * sides of the 35 percent swap or on neither. It is a pure rule over recorded readings, so it is
 * tested on data.
 */
import { StoryCheckError } from "./assertions.ts";
import { HELD_SIZE_TOLERANCE } from "./heldSize.ts";

/**
 * One reading of a name at a zoom: whether the name is drawn (the header shows its icon alone at
 * the lowest level of detail), its rectangle on screen and its type size.
 */
export interface NameReading {
  readonly zoom: number;
  readonly shown: boolean;
  readonly width: number;
  readonly height: number;
  readonly fontSize: string;
}

/**
 * The sentences naming each reading of a name that breaks the rule: a size that is not a number,
 * a height or type size that differs from the first drawn reading, a width that differs at 100
 * and 400 percent, or a name drawn on one side of the swap and not the other.
 */
export function nameSizeProblems(
  part: string,
  readings: readonly NameReading[],
  tolerance: number = HELD_SIZE_TOLERANCE,
): string[] {
  // Only a drawn name has a size to hold; the first drawn reading is what the others are held to.
  const drawn = readings.filter((reading) => reading.shown);
  const first = drawn[0];
  if (first === undefined) return [`${part} is not drawn at any zoom`];
  const problems: string[] = [];
  // Height and type size hold at every zoom the name is drawn.
  for (const reading of drawn.slice(1)) {
    const at = `${reading.zoom * 100}%`;
    const numbers = [reading.width, reading.height].every(Number.isFinite);
    if (!numbers || Math.abs(reading.height - first.height) > tolerance) {
      problems.push(
        `${part} is ${reading.height} px high at ${at} against ${first.height} at ` +
          `${first.zoom * 100}%; a name holds its height on screen at every zoom`,
      );
    }
    if (reading.fontSize !== first.fontSize) {
      problems.push(
        `${part} is in ${reading.fontSize} type at ${at} against ${first.fontSize} at ` +
          `${first.zoom * 100}%; a name holds its type size on screen at every zoom`,
      );
    }
  }
  // The whole text shows at 100 and 400 percent, so the width is held there and nowhere a narrower
  // block cuts it. The name must also be drawn there: a block that wide always has room for it.
  for (const reading of readings) {
    if (reading.zoom >= 1 && !reading.shown) {
      problems.push(`${part} is not drawn at ${reading.zoom * 100}%, where the whole text shows`);
    }
  }
  const whole = drawn.filter((reading) => reading.zoom >= 1);
  const base = whole[0];
  for (const reading of whole.slice(1)) {
    if (base !== undefined && !(Math.abs(reading.width - base.width) <= tolerance)) {
      problems.push(
        `${part} is ${reading.width} px wide at ${reading.zoom * 100}% against ${base.width} at ` +
          `${base.zoom * 100}%; a name's width follows its text only`,
      );
    }
  }
  // One layout across the swap: drawn at 34 percent and 36 percent, or at neither.
  const below = readings.find((reading) => reading.zoom === 0.34);
  const above = readings.find((reading) => reading.zoom === 0.36);
  if (below !== undefined && above !== undefined && below.shown !== above.shown) {
    problems.push(
      `${part} is ${below.shown ? "drawn" : "not drawn"} at 34% and ` +
        `${above.shown ? "drawn" : "not drawn"} at 36%; it holds one layout across the swap`,
    );
  }
  return problems;
}

/**
 * Throws a StoryCheckError naming the readings of a name that broke the rule.
 */
export function expectHeldName(part: string, readings: readonly NameReading[]): void {
  const problems = nameSizeProblems(part, readings);
  if (problems.length > 0) throw new StoryCheckError(problems.join("; "));
}
