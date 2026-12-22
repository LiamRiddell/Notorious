/**
 * @module
 * The kit index: one small generated file (`tools/devLoop/kitIndex.md`) that lists every kit
 * token with its meaning and the tokens each kit part uses, so the dev loop's agent resolves a
 * comment such as "same blue as the rail's active tool" by reading one file instead of searching
 * the kit's CSS bundle (a live walk spent 33 to 52 seconds on that search alone, round 10). The
 * index is built from `tokens.json` (read through its own schema) and the `--nui-*` custom
 * properties of the vendored kit bundle, and a test fails when the file on disk is not what this
 * module builds, so it never drifts.
 *
 * ```mermaid
 * flowchart LR
 *   JSON["tokens.json"] --> READ["readTokens, checked"] --> BUILD["buildKitIndex"]
 *   CSS["bundle.css: --nui-part-prop: var(--token)"] --> BUILD
 *   BUILD --> FILE["tools/devLoop/kitIndex.md"] --> AGENT["the agent reads it once"]
 * ```
 */
import { readTokens, resolveColor, type TokenSpecification } from "../tokens.ts";

/**
 * Where the index is written, relative to the repository root.
 */
export const KIT_INDEX_PATH = "tools/devLoop/kitIndex.md";

/**
 * The longest meaning kept for a token, in characters; a longer usage line is cut at a word.
 */
export const MEANING_LIMIT = 48;

/**
 * The first sentence of a usage line, cut at a word to `MEANING_LIMIT`.
 */
export function meaningOf(usage: string): string {
  const flat = usage.replace(/\s+/g, " ").trim();
  const sentence = flat.split(/(?<=[.;:])\s/)[0]?.replace(/[.;:]$/, "") ?? flat;
  if (sentence.length <= MEANING_LIMIT) return sentence;
  const cut = sentence.slice(0, MEANING_LIMIT);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1))}...`;
}

/**
 * One color line: the name, its light and dark values, and what it is for.
 */
function colorLine(specification: TokenSpecification, name: string, usage: string): string {
  const colors = new Map(specification.colors.map((token) => [token.name, token]));
  const light = resolveColor(colors, name, "light");
  const dark = resolveColor(colors, name, "dark");
  const values = light === dark ? light : `${light} | ${dark}`;
  return `--${name} ${values}: ${meaningOf(usage)}`;
}

/**
 * The tokens of a measure group on one line each group: `name=value`, space separated.
 */
function measureLine(
  label: string,
  tokens: readonly { readonly name: string; readonly value: string }[],
): string {
  return `${label}: ${tokens.map((token) => `${token.name}=${token.value}`).join(" ")}`;
}

/**
 * The `--nui-<part>-<property>: var(--token)` declarations of the kit bundle, grouped by part
 * (the word after `nui-`), each property with the tokens it takes (more than one when the kit
 * sets it differently per state or theme), sorted so the file is stable.
 */
export function partsOf(css: string): Map<string, Map<string, Set<string>>> {
  const parts = new Map<string, Map<string, Set<string>>>();
  for (
    const found of css.matchAll(/--nui-([a-z0-9]+)-([a-z0-9-]+):\s*var\(--([a-z0-9-]+)\)\s*[;}]/g)
  ) {
    const [, part = "", property = "", token = ""] = found;
    const properties = parts.get(part) ?? new Map<string, Set<string>>();
    const tokens = properties.get(property) ?? new Set<string>();
    tokens.add(token);
    properties.set(property, tokens);
    parts.set(part, properties);
  }
  return parts;
}

/**
 * The most tokens listed for one property of a part; the rest are counted (`+3`), since a part
 * that takes a dozen tone colors is a family, not a single answer.
 */
export const TOKENS_PER_PROPERTY = 4;

/**
 * The tokens of one property as text, the first few and a count of the rest.
 */
export function tokensText(tokens: ReadonlySet<string>): string {
  const sorted = [...tokens].sort();
  const shown = sorted.slice(0, TOKENS_PER_PROPERTY).join("/");
  return sorted.length > TOKENS_PER_PROPERTY
    ? `${shown}/+${sorted.length - TOKENS_PER_PROPERTY}`
    : shown;
}

/**
 * The kit parts as lines: `toolbar: active-bg=selection-soft active-icon=selection`.
 */
function partLines(css: string): string[] {
  const lines: string[] = [];
  for (const [part, properties] of [...partsOf(css)].sort(([a], [b]) => a.localeCompare(b))) {
    const entries = [...properties].sort(([a], [b]) => a.localeCompare(b)).map((
      [property, tokens],
    ) => `${property}=${tokensText(tokens)}`);
    lines.push(`${part}: ${entries.join(" ")}`);
  }
  return lines;
}

/**
 * The state rules of the kit bundle that set a color from a token, as `selector: property=token`:
 * a single kit class with a hover, pressed or active state, so "same as the active row" is one
 * line to find. Rules inside other blocks, with combinators, or with a raw color are left out.
 */
export function stateRulesOf(css: string): string[] {
  const rows = new Map<string, string>();
  const rule = /(?:^|\n)\s*(\.nui-[a-z0-9_-]+(?:\[[^\]\n]+\]|:[a-z-]+)*)\s*\{([^{}]*)\}/g;
  const state = /\[data-(?:state|active|selected|current|pressed|checked)|\[aria-|:hover|:active/;
  for (const found of css.matchAll(rule)) {
    const [, selector = "", body = ""] = found;
    if (!state.test(selector)) continue;
    const paint =
      /(background(?:-color)?|color|border-color|fill|outline-color|stroke):\s*var\(--([a-z0-9-]+)\)/g;
    const declarations = [...body.matchAll(paint)].map(([, property = "", token = ""]) =>
      `${property.replace("background-color", "background")}=${token}`
    );
    if (declarations.length > 0) rows.set(selector, declarations.join(" "));
  }
  return [...rows].map(([selector, declarations]) => `${selector}: ${declarations}`).sort();
}

/**
 * The text of the kit index for `tokensJson` (the parsed tokens file) and the kit's `css`.
 */
export function buildKitIndex(tokensJson: unknown, css: string): string {
  // The sections in the order an agent needs them: colors, measures, parts, then states.
  const specification = readTokens(tokensJson);
  return [
    "# Kit index (generated, do not edit)",
    "",
    "Made by `deno task devloop:kit-index` from `packages/ui/tokens/tokens.json` and the kit bundle.",
    'Use it to answer "same as X" and "which token" without searching the kit\'s CSS. A name below is',
    "a CSS variable: write `var(--name)`.",
    "",
    "## Colors: name, light | dark value, meaning",
    ...specification.colors.map((token) => colorLine(specification, token.name, token.usage)),
    "",
    "## Measures: name=value",
    measureLine("spacing", specification.spacing),
    measureLine("radius", specification.radius),
    measureLine("size", specification.size),
    measureLine("stroke", specification.stroke),
    measureLine("blur", specification.blur),
    measureLine("opacity", specification.opacity),
    measureLine("duration", specification.duration),
    measureLine("z", specification.z),
    `type: ${
      specification.type.map((style) =>
        `${style.name}=${style.fontSize}/${style.lineHeight}/${style.fontWeight}`
      ).join(" ")
    }`,
    "",
    "## Kit parts: part: property=token that the kit sets for it (a part's own states and themes)",
    ...partLines(css),
    "",
    "## Kit states: selector: property=token the kit paints in that state",
    ...stateRulesOf(css),
    "",
  ].join("\n");
}
