/// <reference lib="dom" />
/**
 * @module
 * The palette's rows as the person types (§4.8, #1712): narrowing the words leaves the rows that
 * still answer, and those that move glide to their places by transform; under reduced motion no
 * row animates.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { keyOnFocus } from "./railPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The palette's field.
 */
function field(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>("[data-command-palette] input");
  if (input === null) throw new StoryCheckError("no command palette");
  return input;
}

/**
 * The animations the palette's rows run now.
 */
function rowAnimations(): Animation[] {
  return [...document.querySelectorAll("[data-command-palette] [data-command]")].flatMap((row) =>
    row.getAnimations()
  );
}

/**
 * Opens the palette, types a word with many answers, then narrows it, and answers the rows'
 * animations just after the narrowing drew.
 */
async function narrow(): Promise<Animation[]> {
  await settledHarness();
  await keyOnFocus("/", { ctrlKey: true });
  await waitUntil(() => document.activeElement === field(), "the keyboard in the palette");
  typeInto(field(), "s");
  await waitUntil(
    () => document.querySelectorAll("[data-command-palette] [data-command]").length > 3,
    "rows for one letter",
  );
  // Narrowing drops rows, so the ones that stay move up.
  typeInto(field(), "se");
  await new Promise((resolve) => requestAnimationFrame(resolve));
  return rowAnimations();
}

/**
 * Closes the palette.
 */
async function close(): Promise<void> {
  await keyOnFocus("Escape");
  await waitUntil(() => document.querySelector("[data-command-palette]") === null, "closed");
}

/**
 * Rows that stay glide by transform as the words narrow.
 */
export async function paletteRowsGlide(): Promise<void> {
  const animations = await narrow();
  const glides = animations.filter((animation) =>
    animation.effect instanceof KeyframeEffect &&
    animation.effect.getKeyframes().some((frame) =>
      String(frame["transform"] ?? "").includes("translateY")
    )
  );
  expectTrue(glides.length > 0, "a row that stays glides");
  await close();
}

/**
 * Under reduced motion no row animates as the words narrow.
 */
export async function paletteRowsStillReduced(): Promise<void> {
  await withReducedMotion(async () => {
    const animations = await narrow();
    expectEqual(animations.length, 0, "no row animates");
    await close();
  });
}
