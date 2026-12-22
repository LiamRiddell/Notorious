/**
 * @module
 * The check's configuration for Notorious: the kit's token groups from `tokens.json` (spacing,
 * radius, shadow, layer, color, and the role sizes whose values a padding may also take), the
 * allowances the kit's own parts need, the `data-tip` tooltip the app's chrome uses (#1698), and
 * the rules the design philosophy makes errors: `native-disabled` (P16, "One disabled
 * treatment"), `pressed-state-missing` ("Pressed is never skipped") and the strict target size of
 * P3, with no spacing exception.
 */
import { type CheckConfiguration, DEFAULT_CONFIGURATION } from "../../core/config.ts";

const SPACING_PROPERTIES = [
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "rowGap",
  "columnGap",
];

/**
 * The kit's type scale classes, which its own parts use beside their `nui-` classes.
 */
const KIT_TYPE_STYLES = [
  "text-caption",
  "text-small",
  "text-label",
  "text-body-medium",
  "text-body",
  "text-heading",
  "text-mono-medium",
  "text-mono-small",
  "text-group-label",
  "text-mono",
  "text-title",
  "text-title-lg",
];

/**
 * The configuration for the Notorious kit.
 */
export const NOTORIOUS_CONFIGURATION: CheckConfiguration = Object.freeze<CheckConfiguration>({
  ...DEFAULT_CONFIGURATION,
  tokenGroups: [
    { group: "spacing", pattern: "^--space-", property: "padding-left" },
    {
      group: "role-size",
      pattern: "^--(chrome|island|flyout|control|hit-target|focus|stroke|dialog|menu|card)-",
      property: "padding-left",
    },
    { group: "radius", pattern: "^--radius-", property: "border-top-left-radius" },
    { group: "shadow", pattern: "^--(shadow|focus)-", property: "box-shadow" },
    { group: "layer", pattern: "^--z-", property: "z-index" },
    { group: "color", pattern: "^--", property: "color" },
  ],
  tokenChecks: [
    {
      rule: "token-spacing",
      properties: SPACING_PROPERTIES,
      groups: ["spacing", "role-size"],
      allowed: ["0px", "normal", "1px"],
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
      // The kit's one focus ring: a gap in the ground's color, then the ring (focusRing()).
      allowedPatterns: [
        String.raw`^rgba?\([^)]*\) 0px 0px 0px 2px, rgba?\([^)]*\) 0px 0px 0px 4px$`,
      ],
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
      allowed: ["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)", "rgb(0, 0, 0)"],
      kind: "color",
    },
  ],
  tooltipAttributes: ["title", "data-tip", "data-tooltip", "aria-describedby"],
  // A board's blocks and the marks placed on it follow the board's own rules (its zoom, its
  // coordinates, which never mirror) and have the canvas lane's checks.
  ignoreWithin: ["canvas", "iframe", "[data-block]", ".nui-comment-pin", "[data-board-host]"],
  // The kit's parts carry the kit's own values (`nui-` classes and its type scale), reviewed in the
  // kit. A part restyled by the surface (an inline style or another class) is not trusted.
  trustedSelectors: [
    "[class^='nui-']",
    "[class*=' nui-']",
    ...KIT_TYPE_STYLES.map((name) => `.${name}`),
  ],
  rules: {
    "native-disabled": "error",
    "pressed-state-missing": "error",
    "target-spacing-exception": "off",
  },
});
