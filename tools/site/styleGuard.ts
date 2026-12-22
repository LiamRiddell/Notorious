/**
 * @module
 * The guard that keeps the website on the kit's tokens. The site's own CSS (and any `style` in a
 * page source) may hold no raw color (a hex code, `rgb()`, `hsl()` and the like, or a color name)
 * and no pixel value other than 0 and the 1px hairline. Every color, size, space, radius and
 * shadow is a `var(--token)` from the kit's `tokens.css`, so one change to the kit moves the app
 * and the site together. The kit's own files under `site/assets/kit/` are the generated copy of
 * the kit and are not scanned.
 */
import { join, relative } from "@std/path";

/**
 * One raw value found in a file.
 */
export interface StyleViolation {
  /**
   * The file's path under `site/`, with forward slashes.
   */
  readonly file: string;
  /**
   * The line the value is on, counting from 1.
   */
  readonly line: number;
  /**
   * What kind of raw value it is.
   */
  readonly kind: "color" | "pixels";
  /**
   * The value as written.
   */
  readonly value: string;
}

const COLOR_FUNCTION = /\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/gi;
const HEX_COLOR = /#[0-9a-f]{3,8}\b/gi;
const PIXELS = /(?<![\w.])-?(\d*\.?\d+)px\b/gi;
const COLOR_NAMES = [
  "white",
  "black",
  "red",
  "green",
  "blue",
  "yellow",
  "orange",
  "purple",
  "pink",
  "gr[ae]y",
  "silver",
  "navy",
  "teal",
  "cyan",
  "magenta",
  "brown",
  "gold",
  "crimson",
  "ivory",
  "beige",
  "tomato",
  "coral",
  "salmon",
];
const COLOR_NAME = new RegExp(`(?<![\\w-])(${COLOR_NAMES.join("|")})(?![\\w-])`, "gi");

/**
 * Blanks out what is not a value: comments, strings, URLs, custom property names and selectors
 * (a class called `.red-flag` is not a color). Newlines stay so line numbers still count.
 */
export function valueText(css: string): string {
  const blank = (text: string): string => text.replace(/[^\n]/g, " ");
  return css
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/url\([^)]*\)/gi, blank)
    .replace(/"[^"\n]*"|'[^'\n]*'/g, blank)
    .replace(/var\(\s*--[a-z0-9-]+/gi, blank)
    .replace(/--[a-z0-9-]+(?=\s*:)/gi, blank)
    .replace(/[^{};]*\{/g, (selector) => selector.includes("@media") ? selector : blank(selector));
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let position = 0; position < index; position += 1) if (text[position] === "\n") line += 1;
  return line;
}

/**
 * Every raw color and every pixel value other than 0 and 1 in a piece of CSS.
 */
export function scanCss(css: string, file: string): StyleViolation[] {
  const text = valueText(css);
  const found: StyleViolation[] = [];
  const add = (
    kind: StyleViolation["kind"],
    pattern: RegExp,
    keep?: (value: string) => boolean,
  ): void => {
    for (const match of text.matchAll(pattern)) {
      const value = match[0];
      if (keep !== undefined && keep(match[1] ?? value)) continue;
      found.push({ file, line: lineOf(text, match.index ?? 0), kind, value });
    }
  };
  add("color", HEX_COLOR);
  add("color", COLOR_FUNCTION);
  add("color", COLOR_NAME);
  add("pixels", PIXELS, (number) => Number(number) === 0 || Number(number) === 1);
  return found;
}

/**
 * The CSS held in a page source: its `<style>` blocks and its `style="..."` attributes.
 */
export function htmlStyles(html: string): string {
  const blocks = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((match) =>
    match[1] ?? ""
  );
  const attributes = [...html.matchAll(/\sstyle="([^"]*)"/gi)].map((match) =>
    `x{${match[1] ?? ""}}`
  );
  return [...blocks, ...attributes].join("\n");
}

async function listFiles(folder: string): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) files.push(...await listFiles(path));
    else if (entry.isFile) files.push(path);
  }
  return files;
}

/**
 * Scans every file of the site that is the site's own: its CSS and the styles in its page
 * sources. The kit's generated copy in `assets/kit/` is left out.
 */
export async function checkSiteStyles(siteFolder: string): Promise<StyleViolation[]> {
  const found: StyleViolation[] = [];
  for (const file of await listFiles(siteFolder)) {
    const path = relative(siteFolder, file).replaceAll("\\", "/");
    if (path.startsWith("assets/kit/") || !/\.(css|html)$/.test(path)) continue;
    const text = await Deno.readTextFile(file);
    const css = path.endsWith(".css") ? text : path.startsWith("source/") ? htmlStyles(text) : "";
    found.push(...scanCss(css, path));
  }
  return found;
}

/**
 * A short line per violation, for a failing test or a task's output.
 */
export function describeViolations(violations: readonly StyleViolation[]): string {
  return violations.map((item) => `${join(item.file)}:${item.line} raw ${item.kind} ${item.value}`)
    .join("\n");
}
