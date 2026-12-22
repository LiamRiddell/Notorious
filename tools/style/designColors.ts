/**
 * @module
 *
 * The color rules of docs/product/ui/design-specification.md section 6.1, issue 1747:
 *
 * - `token-colors` refuses a color written as a value: `#rgb`, `#rrggbb` and `#rrggbbaa`; `rgb(`,
 *   `rgba(`, `hsl(`, `hsla(`, `oklch(` and the other color functions with literal channels;
 *   `color-mix(` with a literal color, `black` or `white`; Tailwind palette classes and their alpha
 *   suffixes (`bg-black`, `text-white`, `bg-red-500`, `bg-black/30`); and, in the canvas, a
 *   six-digit `0x` literal given to a color, tint, fill or stroke;
 * - `token-opacity` refuses a literal opacity: `opacity:` with a number other than 0 and 1,
 *   Tailwind `opacity-<n>` other than 0 and 100, and an `alpha` other than 0 and 1 in the canvas.
 *
 * Each finding names the token to use. A hex in a URL fragment, a bit mask and a color in a
 * comment are not colors, and the token forms (`var(--...)`, `color(name, theme)`,
 * `color-mix()` of two tokens, `transparent`, `currentColor`) pass.
 */
import type { Violation } from "./rules.ts";
import { designCodeLines } from "./designSource.ts";

/**
 * A hex color of three, four, six or eight digits, not after a word, a path or a query (a URL
 * fragment is `page#section`) and not part of a longer run of hex digits or letters.
 */
const HEX_COLOR =
  /(?<![\w/&.?=%-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w(-]|\s*[=:])/g;

/**
 * A color function whose first channel is a number: `rgb(`, `hsla(`, `oklch(` and the others.
 */
const COLOR_FUNCTION = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[+-]?[\d.]/g;

/**
 * `color-mix(` over a literal: `black` or `white` (a hex or function is caught by its own rule).
 */
const COLOR_MIX_LITERAL =
  /color-mix\((?:[^()]|\([^()]{0,80}\)){0,200}?(?<![\w-])(?:black|white)(?![\w-])/g;

/**
 * The Tailwind utilities that take a color.
 */
const COLOR_UTILITY =
  "(?:bg|text|border|ring|fill|stroke|from|via|to|outline|decoration|divide|shadow|accent|caret|placeholder)";

/**
 * Tailwind's palette: black, white and the named hues with a step, with or without an alpha
 * suffix (`bg-black/30`).
 */
const PALETTE_CLASS = new RegExp(
  `(?<![\\w-])${COLOR_UTILITY}-(?:black|white|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3})(?:/\\d{1,3})?(?![\\w-])`,
  "g",
);

/**
 * A six-digit `0x` literal that a canvas call or object takes as a color: a `color`, `tint`,
 * `fill`, `stroke`, `ink` or `board` key or assignment, with or without a fallback in front
 * (`color: look.board ?? 0xffffff`). A bit mask or a clamp (`color & 0xffffff`,
 * `Math.min(0xffffff, n)`) is not a color and does not match.
 */
const CANVAS_COLOR_NUMBER =
  /(?<![\w$])(?:color|tint|fill|stroke|ink|board)\w{0,24}\??\.?\w{0,24}\s*(?:[:=]|\?\?)\s*(?:[^;,(){}]{0,40}?(?:\?\?|\|\|)\s*)?0x[0-9a-fA-F]{6}(?![\w$])/gi;

/**
 * `opacity:` with a number, the number captured.
 */
const OPACITY_STYLE = /(?<![\w-])opacity\s*:\s*["']?(\d*\.?\d+)(?![\w.%-])/g;

/**
 * Tailwind's `opacity-<n>`, the number captured.
 */
const OPACITY_CLASS = /(?<![\w-])opacity-(\d{1,3})(?![\w-])/g;

/**
 * An `alpha` given a number in canvas code, the number captured.
 */
const CANVAS_ALPHA = /(?<![\w$])alpha\s*[:=]\s*(\d*\.?\d+)(?![\w.])/g;

/**
 * The characters that close a string, for telling a color string from a message.
 */
const QUOTES = "\"'`";

/**
 * Whether `path` is a canvas file, where the draw calls take literals.
 */
function inCanvas(path: string): boolean {
  return path.startsWith("packages/canvas/src/");
}

/**
 * Whether a short run of digits after a hash is an issue or pull request number written in a
 * message (`#1010`) rather than a color: three or four digits with no letter, not alone in its
 * string (`"#123"` is a color; `"(#1010)"` and `"see #123"` are numbers).
 */
function isIssueNumber(code: string, match: RegExpMatchArray): boolean {
  const digits = match[0].slice(1);
  if (!/^\d{3,4}$/.test(digits)) return false;
  const at = match.index ?? 0;
  const before = code.charAt(at - 1);
  const after = code.charAt(at + match[0].length);
  return !(QUOTES.includes(before) && QUOTES.includes(after));
}

/**
 * One finding at `line`, which is counted from 1.
 */
function finding(
  path: string,
  line: number,
  rule: "token-colors" | "token-opacity",
  message: string,
): Violation {
  return { path, line, rule, message };
}

/**
 * The `token-colors` findings of one line of code.
 */
function colorFindings(path: string, line: number, code: string): Violation[] {
  const out: Violation[] = [];
  const refuse = (what: string): void => {
    out.push(
      finding(path, line, "token-colors", `${what}; use the color token nearest in both themes`),
    );
  };
  for (const match of code.matchAll(HEX_COLOR)) {
    if (isIssueNumber(code, match)) continue;
    refuse(`the color ${match[0]} is a literal`);
  }
  for (const match of code.matchAll(COLOR_FUNCTION)) refuse(`${match[0]} is a literal color`);
  for (const match of code.matchAll(COLOR_MIX_LITERAL)) {
    refuse(`${match[0]} is a color-mix() with a literal color`);
  }
  for (const match of code.matchAll(PALETTE_CLASS)) {
    refuse(`${match[0]} is a Tailwind palette class`);
  }
  if (inCanvas(path)) {
    for (const match of code.matchAll(CANVAS_COLOR_NUMBER)) {
      refuse(`${match[0].trim()} is a literal canvas color`);
    }
  }
  return out;
}

/**
 * The `token-opacity` findings of one line of code.
 */
function opacityFindings(path: string, line: number, code: string): Violation[] {
  const out: Violation[] = [];
  const refuse = (what: string, control: string): void => {
    out.push(
      finding(
        path,
        line,
        "token-opacity",
        `${what}; use var(--opacity-${control}) or OPACITY[...]`,
      ),
    );
  };
  // An opacity of 0 or 1 is no design value; any other number is, and has a token.
  for (const match of code.matchAll(OPACITY_STYLE)) {
    const value = Number(match[1]);
    if (value !== 0 && value !== 1) refuse(`opacity ${match[1]} is a literal`, "dimmed");
  }
  for (const match of code.matchAll(OPACITY_CLASS)) {
    const value = Number(match[1]);
    if (value !== 0 && value !== 100) refuse(`${match[0]} is a Tailwind opacity`, "disabled");
  }
  if (!inCanvas(path)) return out;
  for (const match of code.matchAll(CANVAS_ALPHA)) {
    const value = Number(match[1]);
    if (value !== 0 && value !== 1) refuse(`alpha ${match[1]} is a literal`, "dimmed");
  }
  return out;
}

/**
 * Every literal color and opacity in one shipped source file.
 */
export function checkDesignColors(path: string, text: string): Violation[] {
  const out: Violation[] = [];
  designCodeLines(path, text).forEach((code, index) => {
    out.push(...colorFindings(path, index + 1, code), ...opacityFindings(path, index + 1, code));
  });
  return out;
}
