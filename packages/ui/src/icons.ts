/**
 * @module
 * The icon adapter (docs/product/ui/icons.md, ADR-0420). Components name icons by the kit's own
 * names (`search`, `chevron-down`); the map in `icons/phosphor.json` turns each into one Phosphor
 * drawing (regular at rest, fill when active), and `tools/icons.ts` turns the map into the path
 * tables in `iconMap.ts` and `iconPaths.ts`, rewritten into the kit's `0 -960 960 960` box. Everything that draws an
 * icon reads that one table: `iconSvg()` here, the React `Icon`, the canvas's icon painter, and
 * the kit's own Icon through `iconSet()`, which `kitGlobals.ts` hands the kit before it loads. So
 * the set behind the names changes in the map and nowhere else.
 *
 * Every icon is drawn at a whole number of pixels, so its box sits on whole pixels, and a glyph
 * whose ink is off center in its box is moved by its optical nudge, rounded to whole pixels at
 * the size it is drawn, so the nudge never moves a line off the pixel grid.
 *
 * ```mermaid
 * flowchart LR
 *   MAP["icons/phosphor.json"] -->|"tools/icons.ts"| TABLE["iconMap.ts and iconPaths.ts"]
 *   TABLE --> SVG["iconSvg()"]
 *   TABLE --> SET["iconSet() → window.NuiIconSet"]
 *   SET --> KIT["the kit's Icon"]
 *   TABLE --> CANVAS["canvas icon painter (iconPath)"]
 * ```
 */
import { escapeMarkup } from "@notorious/common";
import { ArgumentError } from "@notorious/validation/errors";
import { ICON_SIZES, type IconSizeName } from "./density.ts";
import { ICON_ALWAYS_FILLED, ICON_MAP, ICON_NUDGE, ICON_VIEW_BOX } from "./iconMap.ts";
import { ICON_PATHS } from "./iconPaths.ts";
import { SCALE } from "./motionTokens.ts";

/**
 * The smallest size an icon may be drawn at, in CSS pixels.
 */
export const ICON_MIN_PX = 8;

/**
 * The largest size an icon may be drawn at, in CSS pixels.
 */
export const ICON_MAX_PX = 512;

/**
 * The side of the box every path is drawn in, in its own units.
 */
export const ICON_BOX = 960;

/**
 * The one line weight of every icon, as a share of its box (`scale-icon-line`, ADR-0473):
 * Phosphor regular draws a sixteenth, 1.5 px at 24, 1.25 at 20 and 1 at 16. Hand-drawn glyphs and
 * canvas-drawn marks stroke at it, so nothing on screen reads heavier or lighter than the set.
 */
export const ICON_LINE_SHARE: number = SCALE["scale-icon-line"];

/**
 * The line of a regular icon in the path box's own units: 60 of 960. Drawings made as filled
 * bands (`ms:` glyphs) take half of it either side of their line.
 */
export const ICON_LINE: number = Math.round(ICON_BOX * ICON_LINE_SHARE);

/**
 * The width of an icon's line when it is drawn at `px`, in CSS pixels: the same share of the box
 * at every size, so a canvas-drawn mark matches the set beside it.
 */
export function iconLineWidth(px: number): number {
  return Math.round(px * ICON_LINE_SHARE * 100) / 100;
}

/**
 * How to draw an icon.
 */
export interface IconOptions {
  /**
   * A kit icon name. An unknown name draws a quiet dashed square, never an error.
   */
  readonly name: string;
  /**
   * `xs` to `xl` from the icon tokens (14 to 24 px), or pixels from 8 to 512, drawn at the
   * nearest whole pixel. Default `md`.
   */
  readonly size?: IconSizeName | number;
  /**
   * The filled form, for selected and active states. Open line glyphs look the same.
   */
  readonly filled?: boolean;
  /**
   * The accessible name; omit for an icon beside text that already names it.
   */
  readonly label?: string;
}

/**
 * The drawing set as the kit's Icon reads it from `window.NuiIconSet` (ADR-0420): the box, the
 * map, the paths, the names always drawn filled and the optical nudges.
 */
export interface IconSet {
  readonly viewBox: string;
  readonly map: Readonly<Record<string, string>>;
  readonly paths: Readonly<Record<string, string>>;
  readonly alwaysFilled: readonly string[];
  readonly nudge: Readonly<Record<string, readonly [number, number]>>;
}

/**
 * Raised when an icon is asked for at a size the wrapper does not draw.
 */
export class IconError extends ArgumentError {
  constructor(message: string) {
    super({ message });
    this.name = "IconError";
  }
}

const own = (target: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(target, key);

/**
 * Every kit icon name, sorted.
 */
export function iconNames(): string[] {
  return Object.keys(ICON_MAP).sort();
}

/**
 * True when the kit has an icon by this name. Inherited names such as `constructor` are not.
 */
export function hasIcon(name: unknown): boolean {
  return typeof name === "string" && own(ICON_MAP, name);
}

/**
 * The path data for a kit name in the `0 -960 960 960` box, or null when there is no such icon.
 */
export function iconPath(name: unknown, filled = false): string | null {
  if (typeof name !== "string" || !own(ICON_MAP, name)) return null;
  let key = ICON_MAP[name] ?? "";
  if ((filled || ICON_ALWAYS_FILLED.includes(name)) && own(ICON_PATHS, `${key}-fill`)) {
    key = `${key}-fill`;
  }
  return own(ICON_PATHS, key) ? ICON_PATHS[key] ?? null : null;
}

/**
 * Resolves a size name or a number of pixels to the whole pixels the icon is drawn at, refusing
 * anything else by name.
 */
export function iconSize(size: IconSizeName | number | undefined): number {
  if (size === undefined) return ICON_SIZES.md;
  if (typeof size === "string") {
    if (own(ICON_SIZES, size)) return ICON_SIZES[size];
    throw new IconError(`"${size}" is not an icon size; use xs, sm, md, lg or xl.`);
  }
  if (typeof size !== "number" || !Number.isFinite(size)) {
    throw new IconError("An icon's size must be a size name or a finite number of pixels.");
  }
  if (size < ICON_MIN_PX || size > ICON_MAX_PX) {
    throw new IconError(`Icons are drawn between ${ICON_MIN_PX} and ${ICON_MAX_PX} px.`);
  }
  // A fractional size would put the glyph's lines between pixels.
  return Math.round(size);
}

/**
 * A glyph's optical nudge at `px`, in whole pixels: its nudge in 1/24ths of the box, rounded at
 * the size it is drawn. A name with no nudge, or none at all, is not moved.
 */
export function iconNudge(name: unknown, px: number): readonly [number, number] {
  if (typeof name !== "string" || !own(ICON_NUDGE, name)) return [0, 0];
  const [x = 0, y = 0] = ICON_NUDGE[name] ?? [];
  return [Math.round((x * px) / 24) + 0, Math.round((y * px) / 24) + 0];
}

/**
 * The view box a glyph is drawn through at `px`: the kit's box, its origin moved against the
 * glyph's nudge so the ink moves by whole pixels.
 */
export function iconViewBox(name: unknown, px: number): string {
  const [x, y] = iconNudge(name, px);
  if (x === 0 && y === 0) return ICON_VIEW_BOX;
  const unit = ICON_BOX / px;
  const round = (value: number) => Math.round(value * 1000) / 1000 + 0;
  return `${round(-x * unit)} ${round(-ICON_BOX - y * unit)} ${ICON_BOX} ${ICON_BOX}`;
}

/**
 * The drawing set the kit's Icon draws from, frozen: handed to the kit as `window.NuiIconSet`
 * before its build loads (kitGlobals.ts).
 */
export function iconSet(): IconSet {
  return Object.freeze({
    viewBox: ICON_VIEW_BOX,
    map: ICON_MAP,
    paths: ICON_PATHS,
    alwaysFilled: ICON_ALWAYS_FILLED,
    nudge: ICON_NUDGE,
  });
}

/**
 * Builds an icon as SVG text.
 */
export function iconSvg(options: IconOptions): string {
  const px = iconSize(options.size);
  const filled = options.filled === true;
  const pathData = iconPath(options.name, filled);
  const label = options.label;
  if (label !== undefined && typeof label !== "string") {
    throw new IconError("An icon's label must be text.");
  }
  const a11y = label === undefined
    ? `aria-hidden="true"`
    : `role="img" aria-label="${escapeMarkup(label)}"`;
  const title = label === undefined ? "" : `<title>${escapeMarkup(label)}</title>`;
  const icon = pathData === null ? "unknown" : escapeMarkup(String(options.name));
  const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" ` +
    `data-icon="${icon}"${filled ? ` data-filled="true"` : ""} focusable="false" ${a11y}`;
  if (pathData === null) {
    return `${head} viewBox="0 0 24 24" fill="none" stroke="currentColor">${title}` +
      `<rect x="4" y="4" width="16" height="16" rx="3" stroke-dasharray="2 3"/></svg>`;
  }
  const viewBox = iconViewBox(options.name, px);
  return `${head} viewBox="${viewBox}" fill="currentColor">${title}<path d="${pathData}"/></svg>`;
}
