import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { COLOR_TOKENS, KIT_AMENDMENTS_CSS } from "../module.ts";
import {
  DISABLED_PARTS,
  MORE_CONTRAST_CSS,
  MORE_CONTRAST_FILLS,
  MORE_CONTRAST_STATES,
  MORE_CONTRAST_TOKENS,
} from "../src/kitContrast.ts";

type Theme = "light" | "dark";

/**
 * A token's `#rrggbb` value in one theme, following an alias of another token.
 */
function hex(name: string, theme: Theme): string {
  const token: unknown = Reflect.get(COLOR_TOKENS, name);
  if (typeof token !== "object" || token === null) throw new Error(`no token ${name}`);
  const value: unknown = Reflect.get(token, theme);
  if (typeof value !== "string") throw new Error(`no value for ${name} in ${theme}`);
  const alias = /^\{(.+)\}$/.exec(value);
  return alias === null ? value : hex(alias[1] ?? "", theme);
}

/**
 * A color's relative luminance, as WCAG 2 defines it.
 */
function luminance(color: string): number {
  const channels = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16) / 255)
    .map((value) => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

/**
 * The contrast ratio of two colors.
 */
function ratio(one: string, other: string): number {
  const [high = 0, low = 0] = [luminance(one), luminance(other)].sort((first, second) =>
    second - first
  );
  return (high + 0.05) / (low + 0.05);
}

/**
 * Every ground the app draws text and edges on, in each theme.
 */
const GROUNDS = [
  "background",
  "card",
  "popover",
  "muted",
  "accent",
  "secondary",
  "secondary-hover",
  "sidebar-accent",
  "accent-on-ground",
  "accent-pressed",
  "accent-on-ground-pressed",
  "canvas",
];

/**
 * The least ratio of `token` against every ground in `theme`.
 */
function least(token: string, theme: Theme): number {
  return Math.min(...GROUNDS.map((ground) => ratio(hex(token, theme), hex(ground, theme))));
}

Deno.test("more contrast: secondary text holds 6.5:1, edges 3.2:1 and 4.5:1 and the ring 4.4:1 on every ground in both themes", () => {
  for (const theme of ["light", "dark"] as const) {
    assert(least("muted-foreground-more", theme) >= 6.5, `muted text ${theme}`);
    assert(least("border-more", theme) >= 3.2, `border ${theme}`);
    assert(least("border-strong-more", theme) >= 4.5, `strong border ${theme}`);
    assert(least("ring-more", theme) >= 4.4, `ring ${theme}`);
  }
});

Deno.test("more contrast: every step up is a real step up from the token it replaces, subtle text included", () => {
  for (const theme of ["light", "dark"] as const) {
    assert(least("muted-foreground-more", theme) > least("muted-foreground", theme) + 1);
    // Subtle text (placeholders, disabled labels, timestamps) takes the secondary text's step.
    assert(least("muted-foreground-more", theme) > least("subtle-foreground", theme) + 2);
    assert(least("border-more", theme) > least("border", theme) + 2);
    assert(least("border-more", theme) > least("input", theme) + 2);
    assert(least("border-strong-more", theme) > least("border-strong", theme) + 2);
    assert(least("ring-more", theme) >= least("selection", theme));
  }
});

/**
 * The value `property` takes in the state rule whose selector holds `part`, resolved to a color in
 * `theme`: a `var(--token)` is that token, and `light-dark(one, other)` the one for the theme.
 */
function stateColor(part: string, property: string, theme: Theme): string {
  const rule = MORE_CONTRAST_STATES.find((state) => state.selector.includes(part));
  const value = rule?.declarations.find(([name]) => name === property)?.[1];
  if (value === undefined) throw new Error(`no state rule for ${part} ${property}`);
  const pick = /^light-dark\((.+), (.+)\)$/.exec(value);
  const chosen = pick === null ? value : (theme === "light" ? pick[1] : pick[2]) ?? "";
  const token = /^var\(--(.+)\)$/.exec(chosen)?.[1];
  if (token === undefined) throw new Error(`not a token: ${value}`);
  return hex(token, theme);
}

Deno.test("more contrast: the state rules are exactly the eight the review named (switch track and knob, slider, the popover slider's dots both ways, a disabled menu row, the disabled parts with color only, a step dot), and each is in the css", () => {
  assertEquals(MORE_CONTRAST_STATES.map((state) => state.selector), [
    '.nui-switch:not([data-state="checked"])',
    '.nui-switch__thumb[data-state="unchecked"]',
    ".nui-slider",
    ".nui-style-popover__slider-row .nui-slider-field__body::before",
    ".nui-style-popover__slider-row:dir(rtl) .nui-slider-field__body::before",
    '.nui-menu__item[data-disabled="true"] :is(.nui-menu__text, .nui-menu__lead, .nui-menu__hint, .nui-menu__shortcut, .nui-menu__description)',
    DISABLED_PARTS,
    '.nui-step-dots__dot:not([data-state="done"]):not([data-state="current"])',
  ]);
  for (const { selector, declarations } of MORE_CONTRAST_STATES) {
    for (const [property, value] of declarations) {
      assertStringIncludes(MORE_CONTRAST_CSS, `:root[data-more-contrast] ${selector} {`);
      assertStringIncludes(MORE_CONTRAST_CSS, `${property}: ${value};`);
    }
  }
});

Deno.test("more contrast: two states marked by two stepped tokens stay 3:1 apart, read from the rules, in both themes", () => {
  for (const theme of ["light", "dark"] as const) {
    // A switch: the off track and knob come from the rules, the on track is primary.
    const track = stateColor(".nui-switch:not", "background", theme);
    const knob = stateColor(".nui-switch__thumb", "background", theme);
    assert(ratio(knob, track) >= 3, `the off knob against its track, ${theme}`);
    assert(
      ratio(hex("primary", theme), track) >= 3,
      `the on track against the off track, ${theme}`,
    );
    // A slider: its rest from the rule against its fill, primary.
    const rest = stateColor(".nui-slider", "--nui-slider-rest", theme);
    assert(ratio(hex("primary", theme), rest) >= 3, `the slider's fill against its rest, ${theme}`);
    // A step dot not yet done is a ring in the rule's color: it holds 3.2:1 on every ground, and
    // the done dot (secondary text) is told from it by being filled.
    const ring = /var\(--([a-z-]+)\);?$/.exec(
      MORE_CONTRAST_STATES.find((state) => state.selector.includes("step-dots"))?.declarations
        .find(([property]) => property === "box-shadow")?.[1] ?? "",
    )?.[1] ?? "";
    assertEquals(ring, "border-more");
    assert(least(ring, theme) >= 3.2, `the pending ring on every ground, ${theme}`);
    assertEquals(
      MORE_CONTRAST_STATES.find((state) => state.selector.includes("step-dots"))?.declarations
        .find(([property]) => property === "background")?.[1],
      "transparent",
    );
  }
});

Deno.test("more contrast: one rule on the marked root takes the seven tokens, and the kit amendments carry it", () => {
  assertEquals(MORE_CONTRAST_TOKENS.map(([token]) => token), [
    "--muted-foreground",
    "--subtle-foreground",
    "--border",
    "--input",
    "--border-strong",
    "--ring",
    "--sidebar-ring",
  ]);
  assertStringIncludes(MORE_CONTRAST_CSS, ":root[data-more-contrast] {");
  // Windows high contrast keeps its own colors: the rules are not applied there.
  assert(MORE_CONTRAST_CSS.startsWith("@media not (forced-colors: active) {"));
  assertStringIncludes(MORE_CONTRAST_CSS, "--border: var(--border-more);");
  assertStringIncludes(MORE_CONTRAST_CSS, "--ring: var(--ring-more);");
  assertStringIncludes(KIT_AMENDMENTS_CSS, MORE_CONTRAST_CSS);
  // Every replacement token exists in both themes.
  for (const [, replacement] of MORE_CONTRAST_TOKENS) {
    const name = /var\(--(.+)\)/.exec(replacement)?.[1] ?? "";
    for (const theme of ["light", "dark"] as const) assert(hex(name, theme).startsWith("#"), name);
  }
});

Deno.test("more contrast: a fill that holds text keeps a quiet ground, and the quiet ground holds the text's ratio", () => {
  for (const fill of MORE_CONTRAST_FILLS) assertStringIncludes(MORE_CONTRAST_CSS, fill);
  assertStringIncludes(MORE_CONTRAST_CSS, "light-dark(var(--card), var(--accent-pressed))");
  // The dark theme's quiet ground, which the pill takes in place of border-more, holds 4.5:1
  // for the foreground text; the border it replaces did not (3.9:1).
  assert(ratio(hex("foreground", "dark"), hex("accent-pressed", "dark")) >= 4.5);
  assert(ratio(hex("foreground", "dark"), hex("border-more", "dark")) < 4.5);
  assert(ratio(hex("foreground", "light"), hex("card", "light")) >= 4.5);
});

Deno.test("more contrast: the disabled parts are one :is() list, so the root's mark prefixes every part and none escapes it (#3071)", () => {
  assert(DISABLED_PARTS.startsWith(":is(") && DISABLED_PARTS.endsWith(")"));
  const inner = DISABLED_PARTS.slice(":is(".length, -1);
  const parts = inner.split(", ");
  assertEquals(parts.length, 6);
  // A comma outside the :is() would let a part match without the root's mark.
  assertEquals(DISABLED_PARTS.replace(inner, "").includes(","), false);
  assertStringIncludes(
    MORE_CONTRAST_CSS,
    `:root[data-more-contrast] ${DISABLED_PARTS} { opacity: var(--opacity-disabled); }`,
  );
  // Nothing is dimmed without the mark, and Windows contrast themes keep the system's colors.
  assert(MORE_CONTRAST_CSS.startsWith("@media not (forced-colors: active) {"));
  assertEquals(MORE_CONTRAST_CSS.includes(`} ${DISABLED_PARTS} {`), false);
});

Deno.test("more contrast: each disabled part names a rule the kit's sheet draws in the subtle text alone, so the cue is not color only (#3071)", async () => {
  const sheet = await Deno.readTextFile(new URL("../src/kit/bundle.css", import.meta.url));
  const inner = DISABLED_PARTS.slice(":is(".length, -1);
  for (const part of inner.split(", ")) {
    const at = sheet.indexOf(part);
    assert(at >= 0, `${part} is in the kit's sheet`);
    // The rule's block runs from the selector to its closing brace.
    assertStringIncludes(sheet.slice(at, sheet.indexOf("}", at)), "subtle-foreground");
  }
});
