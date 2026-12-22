/**
 * @module
 *
 * The `type-ramp` rule of docs/style-guide.md: chrome sets a type style with the kit's class
 * (`text-caption`, `text-label`, `text-body-medium`), never with a Tailwind arbitrary size over
 * a style's shorthand token. `--text-caption` is a `font` shorthand (`400 13px/20px`), so an
 * arbitrary length over it compiles to `font-size: var(--text-caption)`, which is invalid when
 * it is computed and falls back to the parent's size (issue 1183). Only the `-size` token is a
 * font size (`text-[length:var(--text-caption-size)]`).
 *
 * The same rule refuses a `font` declaration that is only a type token: `font` is a shorthand
 * whose family is required, so a type token alone is invalid as a whole and the part falls back
 * to the inherited type (issue 3238). The token is followed by the kit's family token.
 */
import type { Violation } from "./rules.ts";

/**
 * A Tailwind arbitrary font size over a type token, with the `length:` hint or without it. The
 * token's name is captured so the rule can let `-size` tokens through.
 */
const ARBITRARY_TYPE_SIZE = /text-\[(?:length:)?var\(--text-([a-z0-9-]{1,64})\)\]/g;

/**
 * A `font` declaration (CSS text or a style object) whose whole value is one type token, with
 * the closing quote, semicolon, comma, brace or line end right after it, so no family follows.
 */
const FONT_WITHOUT_FAMILY = /\bfont\s*:\s*["'`]?var\(--text-([a-z0-9-]{1,64})\)\s*(?:["'`;,}]|$)/g;

/**
 * The suffix of the one type token that holds a font size. `-line` is a line height and
 * `-weight` a number, so neither is a size either.
 */
const SIZE_SUFFIX = "-size";

/**
 * The suffixes of a type style's other tokens, taken off to name the style in the message.
 */
const OTHER_SUFFIX = /-(line|weight|tracking)$/;

/**
 * The extensions the rule reads: TypeScript, with and without JSX.
 */
const SOURCE_EXTENSIONS = [".ts", ".tsx"];

/**
 * Whether the rule reads `path`: every TypeScript file, with or without JSX.
 */
export function typeRampIsChecked(path: string): boolean {
  return typeof path === "string" &&
    SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension));
}

/**
 * Every place in `text` that sets a font size from a type token other than its `-size`, with
 * the kit class or the token to use instead.
 */
export function checkTypeRamp(path: string, text: string): Violation[] {
  if (typeof text !== "string") return [];
  const out: Violation[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    for (const match of line.matchAll(ARBITRARY_TYPE_SIZE)) {
      const name = match[1] ?? "";
      if (name.endsWith(SIZE_SUFFIX)) continue;
      const style = name.replace(OTHER_SUFFIX, "");
      out.push({
        path,
        line: index + 1,
        rule: "type-ramp",
        message: `--text-${name} is not a font size; use the class text-${style} ` +
          `or the token --text-${style}-size`,
      });
    }
    // A `font` shorthand with no family after the token (a longhand token never matches).
    for (const match of line.matchAll(FONT_WITHOUT_FAMILY)) {
      const name = match[1] ?? "";
      if (/-(size|line|weight|tracking)$/.test(name)) continue;
      out.push({
        path,
        line: index + 1,
        rule: "type-ramp",
        message: `font: var(--text-${name}) has no family, so the whole declaration is ` +
          `invalid; write var(--text-${name}) var(--font-sans)`,
      });
    }
  });
  return out;
}
