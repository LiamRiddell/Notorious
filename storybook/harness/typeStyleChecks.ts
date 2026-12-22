/// <reference lib="dom" />
/**
 * @module
 * The check that a piece of chrome draws at a step of the kit's type ramp
 * (docs/product/ui/density.md section 2). A size set from a style's shorthand token, such as
 * `--text-caption` (`400 13px/20px`), is invalid as a font size and falls back to the parent's,
 * so a caption drew as large as the title above it (#1183). The check reads the computed size
 * and line height against the style's `-size` and `-line` tokens, so it follows the density.
 */
import { expectEqual, StoryCheckError } from "./assertions.ts";

/**
 * The type styles chrome sets with the kit's classes.
 */
export type ChromeTypeStyle =
  | "body"
  | "heading"
  | "body-medium"
  | "label"
  | "small"
  | "caption"
  | "group-label";

/**
 * Checks that `element` draws at the kit's type style `style`: the font size and line height
 * of its `--text-<style>-size` and `-line` tokens.
 */
export function expectTypeStyle(
  element: Element | null | undefined,
  style: ChromeTypeStyle,
): void {
  if (!(element instanceof HTMLElement)) {
    throw new StoryCheckError(`no element to read ${style} from`);
  }
  const tokens = getComputedStyle(document.documentElement);
  const size = tokens.getPropertyValue(`--text-${style}-size`).trim();
  if (size === "") throw new StoryCheckError(`no --text-${style}-size token on the page`);
  const drawn = getComputedStyle(element);
  expectEqual(drawn.fontSize, size, `${style} size`);
  expectEqual(
    drawn.lineHeight,
    tokens.getPropertyValue(`--text-${style}-line`).trim(),
    `${style} line height`,
  );
}
