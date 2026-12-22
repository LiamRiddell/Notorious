/**
 * @module
 *
 * What the design token rules read (docs/product/ui/design-specification.md section 6): the
 * shipped code of the app, every plugin and the canvas, with its comments taken off and the text
 * of its strings kept, since a duration, a color or a class name is a string's text. Tests,
 * stories and the kit's own folders are not read; the kit refuses its own literals in its CSS.
 *
 * A `.ts` file is read through the scanner. A `.tsx` file is read from its text with comment
 * lines taken off, because the scanner cannot tell its JSX text from code.
 */
import { scanTypeScriptKeepingText } from "./scanner.ts";

/**
 * The folders whose shipped code the design rules read: the app, every plugin and the canvas.
 */
const DESIGN_SOURCE = /^packages\/(?:app|canvas|plugin-[a-z][a-z0-9-]*)\/src\//;

/**
 * The paths of tests and stories, which the rules never read.
 */
const NOT_SHIPPED = /(?:^|\/)(?:tests|stories)\/|\.(?:test|stories)\.[a-z]+$/;

/**
 * The extensions the rules read: TypeScript, with and without JSX.
 */
const SOURCE_EXTENSIONS = [".ts", ".tsx"];

/**
 * A comment that ends on its line: a block comment opened and closed in one line.
 */
const INLINE_BLOCK_COMMENT = /\/\*.{0,400}?\*\//g;

/**
 * A line comment after code, with a space before it so a URL's `//` is never taken for one.
 */
const TRAILING_LINE_COMMENT = /\s\/\/\s.*$/;

/**
 * Letters of other scripts that are drawn like a Latin letter, with the letter they pass for: a
 * Cyrillic "с" in `cubic-bezier` must not hide it. Fullwidth forms fold by normalization.
 */
const LOOK_ALIKES: ReadonlyMap<string, string> = new Map([
  ["\u0430", "a"],
  ["\u0441", "c"],
  ["\u0435", "e"],
  ["\u043e", "o"],
  ["\u0440", "p"],
  ["\u0445", "x"],
  ["\u0443", "y"],
  ["\u0456", "i"],
  ["\u0455", "s"],
  ["\u03bf", "o"],
]);

/**
 * `line` with fullwidth forms folded to plain ones and look-alike letters to the Latin letter.
 */
export function foldLookAlikes(line: string): string {
  let folded = "";
  for (const character of line.normalize("NFKC")) folded += LOOK_ALIKES.get(character) ?? character;
  return folded;
}

/**
 * Whether the design rules read `path`: a shipped TypeScript file of the app, a plugin or the
 * canvas. A path that is not text is not read.
 */
export function designSourceIsChecked(path: string): boolean {
  return typeof path === "string" && DESIGN_SOURCE.test(path) && !NOT_SHIPPED.test(path) &&
    SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension));
}

/**
 * The lines of `text` as code with the text of its strings kept and its comments blanked, one
 * entry per line so a finding's line number is the file's.
 */
export function designCodeLines(path: string, text: string): string[] {
  if (typeof text !== "string") return [];
  const lines = path.endsWith(".ts")
    ? scanTypeScriptKeepingText(text).map((line) => line.code)
    : jsxCodeLines(text);
  return lines.map(foldLookAlikes);
}

/**
 * The lines of a JSX source with its comment lines blanked: a line that starts a comment, the
 * lines inside a block comment, and a comment after code on a line.
 */
function jsxCodeLines(text: string): string[] {
  let inBlock = false;
  return text.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (inBlock) {
      inBlock = !trimmed.includes("*/");
      return "";
    }
    if (trimmed.startsWith("/*") && !trimmed.includes("*/")) {
      inBlock = true;
      return "";
    }
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return "";
    return line.replace(INLINE_BLOCK_COMMENT, "").replace(TRAILING_LINE_COMMENT, "");
  });
}
