/**
 * @module
 * The Notorious density: one sizing system for the desktop (docs/product/ui/density.md).
 * The whole app sits one step above the platform defaults, the same on every platform:
 * body text 15 px, default controls 36 px. Every size a component uses comes from here,
 * either as a number for code (the canvas, the icon wrapper) or as a CSS custom property
 * from `densityCss()`, so one change applies everywhere.
 *
 * The numbers are generated from the design kit's `tokens/tokens.json` into `src/tokens.ts` and `src/sizeTokens.ts`
 * (`deno task tokens:sync`); this module gives them their short names.
 */
import { SIZE_TOKENS } from "./sizeTokens.ts";
import { RADIUS_TOKENS, SPACING_TOKENS, STROKE_TOKENS } from "./tokens.ts";
import { TYPE_TOKENS } from "./typeTokens.ts";

/**
 * One type style: family, size and line height in px, weight, and tracking in em (or none).
 */
export interface TypeStyle {
  readonly family: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly fontWeight: number;
  readonly letterSpacing: string | null;
}

/**
 * The type ramp. Nothing a reader sees is below 12 px.
 */
export const TYPE: typeof TYPE_TOKENS = TYPE_TOKENS;

/**
 * A type style's name.
 */
export type TypeName = keyof typeof TYPE;

/**
 * Fixed sizes of controls, glyphs, chips and the shell, and the breakpoints, in px.
 */
export const SIZE: typeof SIZE_TOKENS = SIZE_TOKENS;

/**
 * The 4 px spacing grid, with the half steps for insets inside a box.
 */
export const SPACING: typeof SPACING_TOKENS = SPACING_TOKENS;

/**
 * Corner radii by size (density.md section 3). `radius-full` draws a capsule.
 */
export const RADIUS: typeof RADIUS_TOKENS = RADIUS_TOKENS;

/**
 * Widths of lines drawn over the layout: focus rings, halos, emphasis, underlines.
 */
export const STROKE: typeof STROKE_TOKENS = STROKE_TOKENS;

/**
 * The icon sizes by name, from the `icon-*` tokens.
 */
export const ICON_SIZES = Object.freeze(
  {
    xs: SIZE["icon-xs"],
    sm: SIZE["icon-sm"],
    md: SIZE["icon-md"],
    lg: SIZE["icon-lg"],
    xl: SIZE["icon-xl"],
  } as const,
);

/**
 * An icon size's name.
 */
export type IconSizeName = keyof typeof ICON_SIZES;

/**
 * Every token as CSS custom properties on `:root`. A type style becomes four properties
 * (`--text-body-size`, `-line`, `-weight` and `-tracking`) and a `font` shorthand without the
 * family (`--text-body`), used as `font: var(--text-body) var(--font-sans)`.
 */
export function densityCss(): string {
  const lines: string[] = [];
  for (const family of [SIZE, SPACING, RADIUS, STROKE]) {
    for (const [name, px] of Object.entries(family)) lines.push(`--${name}: ${px}px;`);
  }
  // Every type token is a TypeStyle; naming it lets the ones without a tracking read as such.
  for (const [name, style] of Object.entries<TypeStyle>(TYPE)) {
    lines.push(
      `--${name}-size: ${style.fontSize}px;`,
      `--${name}-line: ${style.lineHeight}px;`,
      `--${name}-weight: ${style.fontWeight};`,
      `--${name}-tracking: ${style.letterSpacing ?? "normal"};`,
      `--${name}: ${style.fontWeight} ${style.fontSize}px/${style.lineHeight}px;`,
    );
  }
  return `:root {\n${lines.map((line) => `  ${line}`).join("\n")}\n}`;
}
