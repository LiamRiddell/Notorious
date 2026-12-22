/**
 * @module
 * The check's configuration: the thresholds, the token groups and which computed properties each
 * group governs, the attributes that stand for a tooltip, and each rule's severity. The core holds
 * general defaults that suit any design system with CSS custom properties; an adapter (such as
 * `adapters/notorious/configuration.ts`) supplies a design system's own token patterns and
 * allowances.
 */
import type { Severity } from "./findings.ts";

/**
 * One token group: its custom properties, found by a pattern over their names, and the CSS
 * property a probe reads them through.
 */
export interface TokenGroup {
  readonly group: string;
  readonly pattern: string;
  readonly property: string;
}

/**
 * Which computed properties one token check governs, which groups' values it accepts, and the
 * literal values it accepts besides them.
 */
export interface TokenCheck {
  /**
   * The rule id this check reports under, such as `token-spacing`.
   */
  readonly rule: string;
  readonly properties: readonly string[];
  readonly groups: readonly string[];
  /**
   * Values accepted though no token holds them (`0px`, `none`, `auto`).
   */
  readonly allowed: readonly string[];
  /**
   * Regular expressions over the computed value that are accepted too: a value a design system
   * builds from several tokens at once (a two ring focus shadow), which no one token holds.
   */
  readonly allowedPatterns?: readonly string[];
  /**
   * How values are compared: as pixel lengths, as colors, as shadows, as layers or as durations.
   */
  readonly kind: "length" | "color" | "shadow" | "number" | "duration";
}

/**
 * The whole configuration.
 */
export interface CheckConfiguration {
  /**
   * The least width and height of an interactive element, in CSS pixels (WCAG 2.5.8 asks 24).
   */
  readonly minimumTarget: number;
  /**
   * The least contrast for body text and for large text (WCAG 1.4.3: 4.5 and 3).
   */
  readonly contrastText: number;
  readonly contrastLarge: number;
  /**
   * Edges that differ by more than `low` and at most `high` pixels are a near miss.
   */
  readonly alignment: { readonly low: number; readonly high: number };
  readonly tokenGroups: readonly TokenGroup[];
  readonly tokenChecks: readonly TokenCheck[];
  readonly tooltipAttributes: readonly string[];
  /**
   * CSS selectors whose elements, and everything inside them, no rule reports: content a page
   * draws in its own world (a board's blocks, a canvas, a third party frame), which follows its
   * own rules and has its own checks.
   */
  readonly ignoreWithin: readonly string[];
  /**
   * CSS selectors of the design system's own parts: their computed values are the kit's, reviewed
   * there, so the token checks leave them out and judge only what a surface adds.
   */
  readonly trustedSelectors: readonly string[];
  /**
   * Words that, in a control's name, say why it cannot be used, so the name is its reason.
   */
  readonly reasonWords: readonly string[];
  /**
   * Each rule's severity, or `off`. A rule left out takes its own default.
   */
  readonly rules: Readonly<Record<string, Severity | "off">>;
}

const SPACING_PROPERTIES = [
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "rowGap",
  "columnGap",
];

/**
 * The general defaults: a 4 pixel spacing grid read from `--space-*`, radii from `--radius-*`,
 * shadows from `--shadow-*`, layers from `--z-*`, durations from `--duration-*`, and colors from
 * every custom property that resolves to a color.
 */
export const DEFAULT_CONFIGURATION: CheckConfiguration = Object.freeze<CheckConfiguration>({
  minimumTarget: 24,
  contrastText: 4.5,
  contrastLarge: 3,
  alignment: { low: 0.5, high: 3 },
  tokenGroups: [
    { group: "spacing", pattern: "^--space-", property: "padding-left" },
    { group: "radius", pattern: "^--radius-", property: "border-top-left-radius" },
    { group: "shadow", pattern: "^--shadow-", property: "box-shadow" },
    { group: "layer", pattern: "^--z-", property: "z-index" },
    { group: "duration", pattern: "^--duration-", property: "transition-duration" },
    { group: "color", pattern: "^--", property: "color" },
  ],
  tokenChecks: [
    {
      rule: "token-spacing",
      properties: SPACING_PROPERTIES,
      groups: ["spacing"],
      allowed: ["0px", "normal"],
      kind: "length",
    },
    {
      rule: "token-radius",
      properties: ["borderTopLeftRadius"],
      groups: ["radius"],
      allowed: ["0px"],
      kind: "length",
    },
    {
      rule: "token-shadow",
      properties: ["boxShadow"],
      groups: ["shadow"],
      allowed: ["none"],
      kind: "shadow",
    },
    {
      rule: "token-layer",
      properties: ["zIndex"],
      groups: ["layer"],
      allowed: ["auto", "0"],
      kind: "number",
    },
    {
      rule: "token-color",
      properties: ["color", "backgroundColor"],
      groups: ["color"],
      allowed: ["rgba(0, 0, 0, 0)"],
      kind: "color",
    },
  ],
  tooltipAttributes: ["title", "data-tooltip", "aria-describedby"],
  ignoreWithin: ["canvas", "iframe"],
  trustedSelectors: [],
  reasonWords: ["nothing", "no", "not", "cannot", "can't", "already", "unavailable", "none"],
  rules: {},
});

/**
 * The severity a rule runs at under `configuration`, or `off`.
 */
export function severityOf(
  configuration: CheckConfiguration,
  rule: string,
  fallback: Severity,
): Severity | "off" {
  return configuration.rules[rule] ?? fallback;
}
