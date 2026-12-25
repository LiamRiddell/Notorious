/**
 * @module
 * The color themes and the kit's CSS, from the generated token tables (src/tokens.ts, sizeTokens.ts, motionTokens.ts,
 * colorTokens.ts and typeTokens.ts, built from tokens/tokens.json). CSS reads colors as custom properties from `tokensCss()`; code
 * that draws outside CSS (the canvas) reads a color's value with `color()`.
 */
import { NotFoundError } from "@notorious/validation/errors";
import { COLOR_TOKENS, SHADOW_TOKENS } from "./colorTokens.ts";
import {
  DURATION_TOKENS,
  EASING_TOKENS,
  LINE_TOKENS,
  OPACITY_TOKENS,
  SCALE_TOKENS,
} from "./motionTokens.ts";
import { SIZE_TOKENS } from "./sizeTokens.ts";
import {
  BLUR_TOKENS,
  RADIUS_TOKENS,
  SPACING_TOKENS,
  STROKE_TOKENS,
  TOKEN_EXPRESSIONS,
  UNITLESS_BLURS,
  Z_TOKENS,
} from "./tokens.ts";
import { FONT_FAMILIES, TYPE_TOKENS } from "./typeTokens.ts";

/**
 * The measures the kit writes as a multiple of the base spacing step, by name.
 */
const EXPRESSIONS: ReadonlyMap<string, string> = new Map(Object.entries(TOKEN_EXPRESSIONS));

/**
 * The blur tokens the kit writes as a bare number: the filter multiples that go with a blur.
 */
const BARE: ReadonlySet<string> = new Set(UNITLESS_BLURS);

/**
 * The two themes, light first.
 */
export const THEMES = Object.freeze(["light", "dark"] as const);

/**
 * A theme's name.
 */
export type ThemeName = (typeof THEMES)[number];

/**
 * A color token's name.
 */
export type ColorName = keyof typeof COLOR_TOKENS;

/**
 * A color or theme that does not exist was asked for.
 */
export class ThemeError extends NotFoundError {
  constructor(message: string) {
    super({ message });
    this.name = "ThemeError";
  }
}

const REFERENCE = /^\{([a-z0-9-]+)\}$/;

/**
 * A value as text for a message, whatever it is: some objects cannot become a string.
 */
const describe = (value: unknown): string =>
  typeof value === "string" ? JSON.stringify(value).slice(0, 80) : `a ${typeof value}`;
type Themed = string | { readonly light: string; readonly dark: string };
const colors: Readonly<Record<string, Themed>> = COLOR_TOKENS;

/**
 * True when `name` is a color token. Inherited names such as `constructor` are not.
 */
export function isColor(name: unknown): name is ColorName {
  return typeof name === "string" && Object.hasOwn(colors, name);
}

/**
 * A color's value in a theme, with references followed to the end: `color("card-foreground",
 * "dark")` is `#f4f4f1`. Refuses an unknown color or theme by name.
 */
export function color(name: ColorName, theme: ThemeName): string {
  if (theme !== "light" && theme !== "dark") {
    throw new ThemeError(`there is no theme ${describe(theme)}; the themes are light and dark`);
  }
  let at: string = name;
  // tokens.json is checked for loops when the tables are generated; the bound is a backstop.
  for (let step = 0; step <= Object.keys(colors).length; step++) {
    const token = isColor(at) ? colors[at] : undefined;
    if (token === undefined) throw new ThemeError(`there is no color ${describe(at)}`);
    const value = typeof token === "string" ? token : token[theme];
    const [, next] = REFERENCE.exec(value) ?? [];
    if (next === undefined) return value;
    at = next;
  }
  throw new ThemeError(`the color ${describe(name)} refers to itself`);
}

const declare = (value: string) => {
  const reference = REFERENCE.exec(value);
  return reference === null ? value : `var(--${reference[1]})`;
};

/**
 * Options for `tokensCss()`.
 */
export interface TokensCssOptions {
  /**
   * Also apply the dark theme when the system is dark and the page has not chosen light with
   * `data-theme`. For a page with no script to set `data-theme` itself. Off by default, which
   * gives the kit's file exactly.
   */
  readonly followSystem?: boolean;
}

/**
 * The kit's CSS, byte for byte as the design kit's build writes `tokens.css`: light colors and
 * shadows on `:root` and `[data-theme="light"]`, dark on `[data-theme="dark"]`, every length,
 * duration, easing, layer and font stack on `:root`, and a class per type style.
 *
 * A color that refers to another is declared again under the dark theme, because a custom
 * property's reference is resolved where it is declared: declared only on `:root`, it would keep
 * the light value inside a dark subtree.
 */
export function tokensCss(options: TokensCssOptions = {}): string {
  if (typeof options !== "object" || options === null) {
    throw new ThemeError("tokensCss takes an options object");
  }
  // Colors and shadows differ by theme; every other token is the same in both.
  const light: string[] = [];
  const dark: string[] = [];
  for (const [name, value] of Object.entries(colors)) {
    if (typeof value === "string") {
      light.push(`--${name}: ${declare(value)};`);
      if (REFERENCE.test(value)) dark.push(`--${name}: ${declare(value)};`);
    } else {
      light.push(`--${name}: ${declare(value.light)};`);
      dark.push(`--${name}: ${declare(value.dark)};`);
    }
  }
  for (const [name, value] of Object.entries(SHADOW_TOKENS)) {
    light.push(`--${name}: ${value.light};`);
    dark.push(`--${name}: ${value.dark};`);
  }
  light.push("color-scheme: light;");
  dark.push("color-scheme: dark;");
  const root: string[] = [];
  for (const family of [SPACING_TOKENS, RADIUS_TOKENS, SIZE_TOKENS, STROKE_TOKENS, BLUR_TOKENS]) {
    for (const [name, px] of Object.entries(family)) {
      // A measure the kit derives from the base step is written as its expression.
      const expression = EXPRESSIONS.get(name);
      root.push(`--${name}: ${expression ?? (BARE.has(name) ? String(px) : `${px}px`)};`);
    }
  }
  // Opacities, scales and a line's measures are unitless numbers.
  for (const family of [OPACITY_TOKENS, SCALE_TOKENS, LINE_TOKENS]) {
    for (const [name, value] of Object.entries(family)) root.push(`--${name}: ${value};`);
  }
  for (const [name, ms] of Object.entries(DURATION_TOKENS)) root.push(`--${name}: ${ms}ms;`);
  for (const [name, curve] of Object.entries(EASING_TOKENS)) root.push(`--${name}: ${curve};`);
  for (const [name, z] of Object.entries(Z_TOKENS)) root.push(`--${name}: ${z};`);
  for (const [name, stack] of Object.entries(FONT_FAMILIES)) root.push(`--font-${name}: ${stack};`);
  const block = (selector: string, lines: string[]) =>
    `${selector} {\n${lines.map((line) => `  ${line}`).join("\n")}\n}\n`;
  const classes = Object.entries(TYPE_TOKENS).map(([name, style]) =>
    `.${name} { font-family: var(--font-${style.family}); font-size: ${style.fontSize}px; ` +
    `line-height: ${style.lineHeight}px; font-weight: ${style.fontWeight};` +
    (style.letterSpacing === null ? "" : ` letter-spacing: ${style.letterSpacing};`) + " }\n"
  ).join("");
  // With followSystem, the dark values also apply when the system is dark and no theme is set.
  const system = options.followSystem === true
    ? `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n${
      dark.map((line) => `    ${line}`).join("\n")
    }\n  }\n}\n`
    : "";
  return "/* Compiled from tokens.json by kit/build.js. Do not edit. */\n" +
    block(`:root, [data-theme="light"]`, light) +
    block(`[data-theme="dark"]`, dark) +
    system +
    block(":root", root) +
    classes;
}
