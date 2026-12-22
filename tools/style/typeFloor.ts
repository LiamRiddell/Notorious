/**
 * @module
 *
 * The `type-floor` rule of docs/style-guide.md: nothing reader-facing in the chrome is set
 * below the type ramp's 12 px floor (docs/product/ui/density.md section 2, issue 1189). The
 * floor is `text-mono-small`, 12/16 in DM Mono at weight 500, and the smallest prose is
 * `text-caption` at 13. So the rule refuses a Tailwind arbitrary font size under 12 px
 * (`text-[10px]`, `text-[length:0.6875rem]`) and Tailwind's `text-xs`, a 12/16 sans style the
 * ramp does not have, and names the kit class to use instead.
 */
import type { Violation } from "./rules.ts";

/**
 * The smallest font size, in CSS pixels, any reader-facing text in the chrome may have.
 */
export const TYPE_FLOOR_PIXELS = 12;

/**
 * Pixels in one `rem`: the page keeps the browser's 16 px root, and the interface size setting
 * scales every pixel at once (density.md section 2), so a rem is always 16 of the ramp's pixels.
 */
const PIXELS_PER_REM = 16;

/**
 * A Tailwind font size class that may sit below the floor, not inside a longer class name:
 * `text-xs`, or an arbitrary length in px or rem with the `length:` hint or without it. The
 * number and the unit are captured; a variant (`hover:`), the important mark and a line height
 * after a slash (`text-[10px]/4`) do not hide it.
 */
const SMALL_SIZE =
  /(?<![\w-])text-(?:xs|\[(?:length:)?(\d{1,8}(?:\.\d{1,8})?|\.\d{1,8})([pP][xX]|[rR][eE][mM])\])(?![\w-])/g;

/**
 * The folders whose sources are chrome: the app's screens and the UI package's own components.
 * The shadcn/ui components and the kit's build are skipped by the walker, as they are kept as
 * their tools write them.
 */
const CHROME_FOLDERS = ["packages/app/src/", "packages/ui/src/"];

/**
 * The extensions the rule reads: TypeScript, with and without JSX.
 */
const SOURCE_EXTENSIONS = [".ts", ".tsx"];

/**
 * A plugin package's code, which draws chrome over the board like the app's (ADR-0364).
 */
const PLUGIN_SOURCE = /^packages\/plugin-[a-z][a-z0-9-]*\/src\//;

/**
 * Whether the rule reads `path`: a TypeScript file, with or without JSX, in the chrome.
 */
export function typeFloorIsChecked(path: string): boolean {
  return typeof path === "string" &&
    (CHROME_FOLDERS.some((folder) => path.startsWith(folder)) || PLUGIN_SOURCE.test(path)) &&
    SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension));
}

/**
 * The size in CSS pixels of an arbitrary length, from its number and unit.
 */
function pixelsOf(number: string, unit: string): number {
  const value = Number(number);
  return unit.toLowerCase() === "rem" ? value * PIXELS_PER_REM : value;
}

/**
 * The message for one class that breaks the floor, or null when the class is at or above it.
 */
function messageFor(match: RegExpMatchArray): string | null {
  const [found, number, unit] = match;
  if (number === undefined || unit === undefined) {
    return `${found} is Tailwind's 12/16 sans, which the type ramp does not have; use ` +
      "text-caption or text-small, or text-mono-small for a count";
  }
  const pixels = pixelsOf(number, unit);
  if (!Number.isFinite(pixels) || pixels >= TYPE_FLOOR_PIXELS) return null;
  return `${found} sets text below the type ramp's ${TYPE_FLOOR_PIXELS} px floor; use ` +
    "text-mono-small for a count or text-caption for prose";
}

/**
 * Every place in `text` that sets chrome type below the ramp's floor or in `text-xs`, with the
 * kit class to use instead.
 */
export function checkTypeFloor(path: string, text: string): Violation[] {
  if (typeof text !== "string") return [];
  const out: Violation[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    for (const match of line.matchAll(SMALL_SIZE)) {
      const message = messageFor(match);
      if (message !== null) out.push({ path, line: index + 1, rule: "type-floor", message });
    }
  });
  return out;
}
