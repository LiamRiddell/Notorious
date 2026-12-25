/**
 * @module
 * Builds `packages/ui/src/tokens.ts`, `sizeTokens.ts`, `motionTokens.ts`, `colorTokens.ts` and
 * `typeTokens.ts`, the typed token
 * tables `@notorious/ui` reads, out of `packages/ui/tokens/tokens.json`, the design kit's
 * complete token set and the one source of truth (docs/product/ui/tokens.md). Every value and
 * every usage line comes from the file, so the kit and the app cannot drift apart: a test
 * regenerates the modules and compares them with the checked-in copies. Run with
 * `deno task tokens:sync` after copying a new tokens.json in.
 */
import { fromFileUrl } from "@std/path";
import {
  check,
  dictionary,
  fieldsOf,
  type Infer,
  list,
  nullable,
  number,
  optional,
  refine,
  type Schema,
  text,
  union,
} from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const REFERENCE = /^\{([a-z0-9]+(?:-[a-z0-9]+)*)\}$/;
const PX = /^(0|[1-9]\d{0,4})px$/;
const MS = /^(0|[1-9]\d{0,4})ms$/;
const INTEGER = /^-?(0|[1-9]\d{0,9})$/;
/**
 * A unitless number as CSS writes it: plain digits with at most four decimals, and no sign, no
 * exponent, no leading dot and no leading zero, so `1e9`, `-1`, `.5` and `NaN` are refused.
 */
const UNITLESS = /^(0|[1-9]\d{0,2})(\.\d{1,4})?$/;
/**
 * The most a backdrop filter's unitless multiple (the material's saturate) may be.
 */
const MAX_FILTER_MULTIPLE = 10;
/**
 * The most line widths a line's measure (its flow's dash and gap) may be.
 */
const MAX_LINE_MULTIPLE = 16;
const EM = /^-?(0|0?\.\d{1,4}|[1-9]\d?(\.\d{1,4})?)em$/;
const MAX_USAGE = 2000;
const MAX_TOKENS = 1000;
/**
 * The highest layer a browser stacks: CSS reads z-index as a 32-bit integer. The window's resize
 * edges take it, so they sit over every other layer.
 */
const MAX_LAYER = 2_147_483_647;
const THEMES = ["light", "dark"] as const;

/**
 * Characters that could close a CSS declaration, a block or a style element.
 */
const CSS_CLOSERS = /[;{}<>\\]/;

/**
 * True for a control character: a line break, a tab, a null and the like.
 */
function isControl(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x20 || code === 0x7f;
}

/**
 * True for a CSS value that cannot close a declaration, a block or a style element: 1 to 400
 * characters, none of `;{}<>\\` and no control character.
 */
export function isPlainCss(value: string): boolean {
  return value.length >= 1 && value.length <= 400 && !CSS_CLOSERS.test(value) &&
    ![...value].some(isControl);
}

/**
 * True when a name shadows something every object has, such as `constructor` or `toString`.
 * A name becomes a key in a generated table, so such a name is refused.
 */
function isInheritedName(name: string): boolean {
  return name in Object.prototype || name === "prototype";
}

/**
 * A plain CSS value.
 */
const CSS = refine(text({ max: 100_000 }), isPlainCss, "is not a plain CSS value");

/**
 * A token name: lower-case words joined by hyphens, which becomes a CSS custom property and a
 * key in a table.
 */
const TOKEN_NAME = refine(
  text({ max: 64, pattern: NAME, description: "lower-case words joined by hyphens" }),
  (name) => !isInheritedName(name),
  "names something every object already has",
);

/**
 * The line that says when to use a token, written into the module as its doc comment.
 */
const USAGE = refine(
  text({ max: MAX_USAGE }),
  (usage) => usage.trim() !== "",
  "has no usage line",
);

/**
 * A color: a plain CSS value, or a `{name}` reference to another color.
 */
const COLOR = refine(
  text({ max: 100_000 }),
  (value) => REFERENCE.test(value) || isPlainCss(value),
  "is not a plain CSS value",
);

/**
 * A color or a shadow as tokens.json writes it: one value for both themes, or one per theme.
 */
const THEMED = union([COLOR, fieldsOf({ light: COLOR, dark: COLOR })]);

/**
 * A color as tokens.json writes it: one value for both themes, or one per theme.
 */
export type ColorValue = Infer<typeof THEMED>;

/**
 * One color token.
 */
const COLOR_TOKEN = fieldsOf({ name: TOKEN_NAME, value: THEMED, usage: USAGE });

/**
 * One color or shadow token.
 */
export type ThemedToken = Infer<typeof COLOR_TOKEN>;

/**
 * One shadow token, which always gives a light and a dark value, each a plain CSS value: a
 * composite of layers, the first of which may be `inset`. A shadow is never a `{name}` reference,
 * since the CSS writes it as it stands.
 */
const SHADOW_TOKEN = fieldsOf({
  name: TOKEN_NAME,
  value: refine(
    refine(
      THEMED,
      (value) => typeof value !== "string",
      "must give a light and a dark shadow",
    ),
    (value) => typeof value === "string" || (isPlainCss(value.light) && isPlainCss(value.dark)),
    "must be a plain CSS shadow in each theme",
  ),
  usage: USAGE,
});

/**
 * The one form a token's expression may take: a multiple of the base spacing step, which the
 * CSS writes in place of the px value so a host can scale the whole scale together.
 */
export const EXPRESSION = /^calc\(var\(--space-unit\) \* \d{1,3}(\.\d{1,3})?\)$/;

/**
 * A token whose value is a CSS value of the form `pattern` matches, such as `8px`, or any plain
 * CSS value when no pattern is given. A measure the kit derives from the base step also has
 * its expression, in the one form EXPRESSION allows.
 */
function plainToken(pattern?: RegExp) {
  return fieldsOf({
    name: TOKEN_NAME,
    value: refine(
      CSS,
      (value) => pattern === undefined || pattern.test(value),
      "has a value of the wrong form",
    ),
    usage: USAGE,
    expression: optional(text({ max: 80, pattern: EXPRESSION })),
  });
}

/**
 * One token with a single value.
 */
export type PlainToken = Infer<ReturnType<typeof plainToken>>;

/**
 * A section of tokens.json: a list of 1 to 1000 tokens. Its notes are left unread.
 */
function section<Token>(token: Schema<Token>) {
  return fieldsOf({ tokens: list(token, { max: MAX_TOKENS, min: 1 }) });
}

/**
 * The color section: the themes, light then dark, and the colors.
 */
const COLOR_SECTION = fieldsOf({
  themes: refine(
    list(fieldsOf({ id: text({ max: 20 }) }), { max: 10 }),
    (themes) => themes.map((theme) => theme.id).join() === THEMES.join(),
    "must be light then dark",
  ),
  tokens: list(COLOR_TOKEN, { max: MAX_TOKENS, min: 1 }),
});

/**
 * One type style: size and line height in px, a weight from 100 to 900 in hundreds, and
 * tracking in em or none.
 */
const TYPE_STYLE = fieldsOf({
  name: TOKEN_NAME,
  fontSize: text({ max: 20, pattern: PX, description: "a size in px" }),
  lineHeight: text({ max: 20, pattern: PX, description: "a size in px" }),
  fontWeight: refine(
    number({ min: 100, max: 900, whole: true }),
    (weight) => weight % 100 === 0,
    "must be 100 to 900 in hundreds",
  ),
  letterSpacing: optional(
    nullable(refine(text({ max: 20 }), (tracking) => EM.test(tracking), "must be in em")),
  ),
  usage: USAGE,
});

/**
 * The type section: the font stacks by family, and groups of styles that each name a family.
 */
const TYPE_SECTION = fieldsOf({
  families: dictionary(CSS, { max: 100 }),
  groups: list(
    fieldsOf({ family: text({ max: 64 }), styles: list(TYPE_STYLE, { max: MAX_TOKENS }) }),
    { max: 100, min: 1 },
  ),
});

/**
 * One layer token: a whole number no further from 0 than the highest layer a browser stacks.
 */
const LAYER_TOKEN = refine(
  plainToken(INTEGER),
  (token) => Math.abs(Number(token.value)) <= MAX_LAYER,
  "is past the highest layer a browser stacks",
);

/**
 * One token whose value is a unitless number from 0 to `most`: an opacity (0 to 1), a scale
 * (0 to 2) or a multiple of a line's width (0 to MAX_LINE_MULTIPLE).
 */
function unitlessToken(most: number) {
  return refine(
    plainToken(UNITLESS),
    (token) => Number(token.value) <= most,
    `must be a number from 0 to ${most}`,
  );
}

/**
 * One blur token: a radius in whole px, or the unitless multiple of a filter that goes with the
 * blur (the floating material's saturate), from 0 to MAX_FILTER_MULTIPLE.
 */
const BLUR_TOKEN = refine(
  plainToken(),
  (token) =>
    PX.test(token.value) ||
    (UNITLESS.test(token.value) && Number(token.value) <= MAX_FILTER_MULTIPLE),
  `must be whole px or a number from 0 to ${MAX_FILTER_MULTIPLE}`,
);

/**
 * The parts of tokens.json this script reads, in the order the file lists them, so the first
 * problem reported is the first in the file.
 */
const TOKEN_FILE = fieldsOf({
  name: CSS,
  version: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  color: COLOR_SECTION,
  type: TYPE_SECTION,
  spacing: section(plainToken(PX)),
  radius: section(plainToken(PX)),
  shadow: section(SHADOW_TOKEN),
  size: section(plainToken(PX)),
  stroke: section(plainToken(PX)),
  blur: section(BLUR_TOKEN),
  opacity: section(unitlessToken(1)),
  scale: section(unitlessToken(2)),
  line: section(unitlessToken(MAX_LINE_MULTIPLE)),
  duration: section(plainToken(MS)),
  easing: section(plainToken()),
  z: section(LAYER_TOKEN),
});

/**
 * One type style, with the family its group names and no tracking stored as null.
 */
export interface TypeToken {
  readonly name: string;
  readonly family: string;
  readonly fontSize: string;
  readonly lineHeight: string;
  readonly fontWeight: number;
  readonly letterSpacing: string | null;
  readonly usage: string;
}

/**
 * The parts of tokens.json this script reads, checked.
 */
export interface TokenSpecification {
  readonly name: string;
  readonly version: number;
  readonly colors: readonly ThemedToken[];
  readonly families: Readonly<Record<string, string>>;
  readonly type: readonly TypeToken[];
  readonly shadows: readonly ThemedToken[];
  readonly spacing: readonly PlainToken[];
  readonly radius: readonly PlainToken[];
  readonly size: readonly PlainToken[];
  readonly stroke: readonly PlainToken[];
  readonly blur: readonly PlainToken[];
  readonly opacity: readonly PlainToken[];
  readonly scale: readonly PlainToken[];
  readonly line: readonly PlainToken[];
  readonly duration: readonly PlainToken[];
  readonly easing: readonly PlainToken[];
  readonly z: readonly PlainToken[];
}

function fail(message: string): never {
  throw new FormatError({ message: `tokens.json: ${message}` });
}

/**
 * Refuses a name used twice. Every section shares one set of names, since each becomes a CSS
 * custom property.
 */
function claimNames(names: readonly string[]): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) fail(`"${name}" is named twice`);
    seen.add(name);
  }
}

/**
 * The type styles of every group, each with its group's family, which must be listed.
 */
function typeStyles(read: Infer<typeof TYPE_SECTION>): TypeToken[] {
  const styles: TypeToken[] = [];
  for (const group of read.groups) {
    if (!Object.hasOwn(read.families, group.family)) {
      fail("a type group names a family that is not listed");
    }
    // A style with no tracking is stored as null, so every style has the same fields.
    for (const style of group.styles) {
      styles.push({ ...style, family: group.family, letterSpacing: style.letterSpacing ?? null });
    }
  }
  return styles;
}

/**
 * Checks tokens.json's shape and values, so a hostile or mistyped file fails here, by name:
 * the shape through the schema, then the rules across sections (names used once, families
 * listed, references that resolve in both themes).
 */
export function readTokens(raw: unknown): TokenSpecification {
  const read = check(TOKEN_FILE, raw, "tokens.json");
  if (!read.ok) throw new FormatError({ message: `${read.problem.path}: ${read.problem.message}` });
  const file = read.value;
  // A family is named as a token with a font prefix, so it cannot clash with another token.
  const familyNames = Object.keys(file.type.families).map((family) => `font-${family}`);
  for (const name of familyNames) {
    if (name.length > 64 || !NAME.test(name)) {
      fail(`the type family "${name.slice(5)}" is not lower-case words joined by hyphens`);
    }
  }
  const type = typeStyles(file.type);
  // Names are claimed in file order, so the second use of a name is the one reported.
  const sections = [file.spacing, file.radius, file.shadow, file.size, file.stroke, file.blur];
  const unitless = [file.opacity, file.scale, file.line];
  claimNames([
    ...file.color.tokens.map((token) => token.name),
    ...familyNames,
    ...type.map((style) => style.name),
    ...[...sections, ...unitless, file.duration, file.easing, file.z].flatMap((part) =>
      part.tokens.map((token) => token.name)
    ),
  ]);
  // A reference names another color, and following references always ends at a value.
  const colors = file.color.tokens;
  const byName = new Map(colors.map((token) => [token.name, token]));
  for (const theme of THEMES) {
    for (const color of colors) resolveColor(byName, color.name, theme);
  }
  return {
    name: file.name,
    version: file.version,
    colors,
    families: file.type.families,
    type,
    shadows: file.shadow.tokens,
    spacing: file.spacing.tokens,
    radius: file.radius.tokens,
    size: file.size.tokens,
    stroke: file.stroke.tokens,
    blur: file.blur.tokens,
    opacity: file.opacity.tokens,
    scale: file.scale.tokens,
    line: file.line.tokens,
    duration: file.duration.tokens,
    easing: file.easing.tokens,
    z: file.z.tokens,
  };
}

/**
 * Follows a color's references to its value in one theme; refuses a loop or a missing name.
 */
export function resolveColor(
  colors: ReadonlyMap<string, ThemedToken>,
  name: string,
  theme: "light" | "dark",
): string {
  const path: string[] = [];
  let at = name;
  for (;;) {
    const token = colors.get(at);
    if (token === undefined) {
      fail(`"${path.at(-1) ?? name}" refers to "${at}", which is not a color`);
    }
    if (path.includes(at)) fail(`"${name}" refers to itself through ${path.join(", ")}`);
    path.push(at);
    const value = typeof token.value === "string" ? token.value : token.value[theme];
    const reference = REFERENCE.exec(value);
    if (reference === null) {
      return value;
    }
    const [, next = ""] = reference;
    at = next;
  }
}

/**
 * A usage line as a JSDoc comment that cannot end early.
 */
function document(usage: string, indent: string): string {
  const text = usage.replaceAll("*/", "*\\/").replace(/\s+/g, " ").trim();
  return `${indent}/**\n${indent} * ${text}\n${indent} */\n`;
}

/**
 * A measure such as `8px` or `120ms` as its number.
 */
const numeric = (value: string): number => Number.parseFloat(value);

/**
 * One exported table of tokens, each row documented by its usage line and written by `value`.
 */
function table<Token extends { readonly name: string; readonly usage: string }>(
  name: string,
  summary: string,
  tokens: readonly Token[],
  value: (token: Token) => string,
): string {
  const rows = tokens.map((token) =>
    `${document(token.usage, "    ")}    ${JSON.stringify(token.name)}: ${value(token)},\n`
  ).join("");
  return `${
    document(summary, "")
  }export const ${name} = /* @__PURE__ */ Object.freeze(\n  {\n${rows}  } as const,\n);\n`;
}

/**
 * The generated modules, by file name in `packages/ui/src/`, of one purpose each so none
 * outgrows the 1,000 lines a source file may hold: `tokens.ts` (the token set's name, spacing,
 * radii, strokes, blurs, layers and the measures written from the base step), `sizeTokens.ts`
 * (the fixed sizes, where role sizes land), `motionTokens.ts` (durations, easing curves,
 * opacities and scales), `colorTokens.ts` (the colors and shadows, which differ by theme) and
 * `typeTokens.ts` (the type ramp and its font stacks).
 */
export const TOKEN_MODULES = Object.freeze(
  ["tokens.ts", "sizeTokens.ts", "motionTokens.ts", "colorTokens.ts", "typeTokens.ts"] as const,
);

/**
 * A generated module's file name.
 */
export type TokenModule = (typeof TOKEN_MODULES)[number];

/**
 * Every generated module's text, before `deno fmt`, by file name.
 */
export function renderModules(specification: TokenSpecification): Record<TokenModule, string> {
  // One blank line separates the sections, and the last ends without a newline: each module is
  // formatted after it is written.
  return {
    "tokens.ts": [
      renderHeader(specification),
      ...renderMeasureTables(specification),
      renderExpressions(specification),
      renderUnitless(specification),
    ].join("\n"),
    "sizeTokens.ts": [
      GENERATED_NOTICE,
      table(
        "SIZE_TOKENS",
        "Fixed sizes of controls, glyphs, chips and the shell, and the breakpoints, in px.",
        specification.size,
        numericValue,
      ),
    ].join("\n"),
    "motionTokens.ts": [
      GENERATED_NOTICE,
      ...renderMotionTables(specification),
      ...renderShortNames(),
    ].join("\n"),
    "colorTokens.ts": [
      GENERATED_NOTICE,
      table(
        "COLOR_TOKENS",
        "Colors, as written in tokens.json: one value for both themes or one per theme. `{name}` refers to another color.",
        specification.colors,
        (token) => themedSource(token.value),
      ),
      table(
        "SHADOW_TOKENS",
        "Shadows, per theme.",
        specification.shadows,
        (token) => themedSource(token.value),
      ),
    ].join("\n"),
    "typeTokens.ts": [
      GENERATED_NOTICE,
      renderFamilies(specification),
      table(
        "TYPE_TOKENS",
        "The type ramp: family, size and line height in px, weight, and tracking in em (or none).",
        specification.type,
        typeStyleSource,
      ),
    ].join("\n"),
  };
}

/**
 * The notice at the top of every generated module.
 */
const GENERATED_NOTICE =
  `// Generated by tools/tokens.ts from packages/ui/tokens/tokens.json. Do not edit:
// change tokens.json and run \`deno task tokens:sync\`.
`;

/**
 * The names of the measures the CSS writes as a bare number rather than in px: a blur
 * section's filter multiple, such as the floating material's saturate.
 */
function renderUnitless(specification: TokenSpecification): string {
  const names = specification.blur.filter((token) => !token.value.endsWith("px"))
    .map((token) => JSON.stringify(token.name));
  return `/**
 * Blur tokens the CSS writes as a bare number, not in px: the filter multiples that go with a blur.
 */
export const UNITLESS_BLURS: readonly string[] = /* @__PURE__ */ Object.freeze([${
    names.join(", ")
  }]);
`;
}

/**
 * The short names code reads motion, opacity and scale by, beside `SIZE` in density.ts, so the
 * canvas and the motion policy take numbers without parsing CSS.
 */
function renderShortNames(): string[] {
  const names: readonly (readonly [string, string, string])[] = [
    ["DURATION", "DURATION_TOKENS", "Durations in ms by name: the motion ladder and the holds."],
    ["EASING", "EASING_TOKENS", "Easing curves by name, as CSS `cubic-bezier()` text."],
    ["OPACITY", "OPACITY_TOKENS", "Opacities by name, from 0 to 1: the disabled and the dimmed."],
    ["SCALE", "SCALE_TOKENS", "Scales by name, from 0 to 2: pressed, entering and hovered."],
  ];
  return names.map(([name, table, summary]) =>
    `${document(summary, "")}export const ${name}: typeof ${table} = ${table};\n`
  );
}

/**
 * The table of measures the CSS writes as an expression of another token.
 */
function renderExpressions(specification: TokenSpecification): string {
  const derived = [...specification.spacing, ...specification.size].filter((token) =>
    token.expression !== undefined
  );
  return table(
    "TOKEN_EXPRESSIONS",
    "Measures the CSS writes as a multiple of the base spacing step, so a host can scale them together; their px values are in the tables above.",
    derived,
    (token) => JSON.stringify(token.expression ?? ""),
  );
}

/**
 * The tables of plain measures: spacing, radii, strokes, blurs and stacking order, in the order
 * the module lists them.
 */
function renderMeasureTables(specification: TokenSpecification): string[] {
  const px = numericValue;
  return [
    table(
      "SPACING_TOKENS",
      "The spacing grid, in px.",
      specification.spacing,
      px,
    ),
    table("RADIUS_TOKENS", "Corner radii, in px.", specification.radius, px),
    table(
      "STROKE_TOKENS",
      "Widths of lines drawn over the layout, in px.",
      specification.stroke,
      px,
    ),
    table(
      "BLUR_TOKENS",
      "Backdrop blurs for glass and the floating material, in px, and the filter multiples that go with them (UNITLESS_BLURS).",
      specification.blur,
      px,
    ),
    table("Z_TOKENS", "Stacking order of the app layers.", specification.z, px),
  ];
}

/**
 * The motion tables: opacities, scales, line measures, durations and easing curves, in the order the module
 * lists them.
 */
function renderMotionTables(specification: TokenSpecification): string[] {
  // Every table here holds plain numbers except the easing curves, which stay CSS text.
  const px = numericValue;
  return [
    table(
      "OPACITY_TOKENS",
      "Opacities, unitless from 0 to 1.",
      specification.opacity,
      px,
    ),
    table("SCALE_TOKENS", "Scales, unitless from 0 to 2.", specification.scale, px),
    table(
      "LINE_TOKENS",
      "Measures of a line on the board, in multiples of its width.",
      specification.line,
      px,
    ),
    table(
      "DURATION_TOKENS",
      "Durations, in ms.",
      specification.duration,
      px,
    ),
    table(
      "EASING_TOKENS",
      "Easing curves, as CSS.",
      specification.easing,
      (token) => JSON.stringify(token.value),
    ),
  ];
}

/**
 * The module's opening: the notice that it is generated, and the token set it came from.
 */
function renderHeader(specification: TokenSpecification): string {
  return `${GENERATED_NOTICE}
/**
 * The token set this module was generated from.
 */
export const TOKENS_SOURCE = /* @__PURE__ */ Object.freeze(
  { name: ${JSON.stringify(specification.name)}, version: ${specification.version} } as const,
);
`;
}

/**
 * The table of font stacks, by family.
 */
function renderFamilies(specification: TokenSpecification): string {
  const families = Object.entries(specification.families).map(([family, stack]) =>
    `    ${JSON.stringify(family)}: ${JSON.stringify(stack)},\n`
  ).join("");
  return `/**
 * The font stacks, by family.
 */
export const FONT_FAMILIES = /* @__PURE__ */ Object.freeze(
  {
${families}  } as const,
);
`;
}

/**
 * A color or shadow value as source text: a string, or a frozen pair of light and dark values.
 */
function themedSource(value: ColorValue): string {
  return typeof value === "string"
    ? JSON.stringify(value)
    : `/* @__PURE__ */ Object.freeze({ light: ${JSON.stringify(value.light)}, dark: ${
      JSON.stringify(value.dark)
    } })`;
}

/**
 * One type style as source text, with its sizes as numbers of px.
 */
function typeStyleSource(style: TypeToken): string {
  return `/* @__PURE__ */ Object.freeze({ family: ${JSON.stringify(style.family)}, fontSize: ${
    numeric(style.fontSize)
  }, lineHeight: ${numeric(style.lineHeight)}, fontWeight: ${style.fontWeight}, letterSpacing: ${
    JSON.stringify(style.letterSpacing)
  } })`;
}

/**
 * A plain token's value as a number, for a table row: "8px" becomes 8.
 */
function numericValue(token: PlainToken): string {
  return String(numeric(token.value));
}

if (import.meta.main) {
  const root = fromFileUrl(new URL("../packages/ui/", import.meta.url));
  const specification = readTokens(
    JSON.parse(await Deno.readTextFile(`${root}tokens/tokens.json`)),
  );
  const modules = renderModules(specification);
  for (const file of TOKEN_MODULES) await Deno.writeTextFile(`${root}src/${file}`, modules[file]);
}
