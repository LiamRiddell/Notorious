/**
 * @module
 * The pressed state and the one disabled treatment (design specification 2.1.12 and 2.1.7,
 * ADR-0410). Pressed takes one fill per ground: `accent-pressed` on a card, a popover or the
 * floating material, `accent-on-ground-pressed` on the app's ground, `selection-soft-pressed` on a
 * selected or current row or the armed tool. Buttons, tools and swatches also scale to
 * `scale-pressed`; rows take the fill only. Reduced motion keeps the fill and drops the scale.
 *
 * A control is pressed while the pointer holds it (`:active`), or while Enter or Space holds it
 * (`data-key-press="true"`, which `markKeyPresses` sets, since a browser shows no `:active` for a
 * key, #1808); a story sets the same attribute to show a press.
 *
 * The `control-states` rule of `deno task style` compares these tables with the sheet the app
 * ships, so a new control without a row here fails by name (ADR-0692).
 */
import { GLASS_HOVER_CSS } from "./kitGlassHover.ts";

/**
 * The selectors of a control while it is held: `:active`, or `data-key-press="true"`.
 */
export function held(selector: string): string {
  return `:root ${selector}:is(:active, [data-key-press="true"])`;
}

/**
 * Controls on a card, a popover or the floating material, pressed in `accent-pressed`, each with
 * the property its fill is drawn by.
 */
export const CARD_PRESSES: readonly (readonly [string, string])[] = Object.freeze([
  [
    '.nui-button:is([data-variant="ghost"], [data-variant="outline"], [data-variant="glass"])',
    "--nui-button-bg",
  ],
  ['.nui-toolbar-button:not([data-state="active"])', "background"],
  ['.nui-menu__item:not([data-disabled="true"])', "background"],
  ['.nui-list-row[data-interactive="true"]:not([data-selected="true"])', "background"],
  ['.nui-select__option:not([data-state="checked"])', "background"],
  [
    '.nui-segmented-control__item:not(:disabled)[data-variant="pill"]:not([data-state="active"]):not([data-unavailable="true"])',
    "background",
  ],
  ['.nui-tabs__tab:not([data-state="active"]):not(:disabled)', "background"],
  ['.nui-icon-picker__cell:not([data-state="checked"])', "background"],
  ['.nui-tool-flyout__swatch-cell:not([data-current="true"])', "background"],
  ['.nui-tool-flyout__row:not([data-current="true"])', "background"],
  ['.nui-tool-flyout__tile:not([data-current="true"])', "background"],
  [".nui-select:not(:disabled)", "background"],
  ['.nui-board-switcher-list__row:not([data-current="true"])', "background"],
  // A radio not chosen shows a press in its circle's fill, as hover shows its edge (#3609).
  ['.nui-radio-group__radio:not([data-state="checked"])', "background"],
]);

/**
 * Controls on the app's ground (the title bar, the sidebar, Home), pressed in
 * `accent-on-ground-pressed`, current or not.
 */
export const GROUND_PRESSES: readonly (readonly [string, string])[] = Object.freeze([
  [
    '.nui-button[data-surface="ground"]:is([data-variant="ghost"], [data-variant="outline"])',
    "--nui-button-bg",
  ],
  ['.nui-title-bar__button[data-variant="ghost"]', "--nui-button-bg"],
  [".nui-title-search .nui-search-trigger", "--nui-button-bg"],
  [".nui-title-bar__tab", "--nui-tab-bg"],
  [".nui-title-bar__tab", "--nui-tab-fill"],
  ['.nui-sidebar-item:not([data-disabled="true"])', "background"],
  [
    '.nui-segmented-control__item:not(:disabled)[data-variant="nav"]:not([data-unavailable="true"])',
    "background",
  ],
  [".nui-breadcrumb__link", "background"],
  [
    '.nui-list-row[data-interactive="true"][data-surface="ground"]:not([data-selected="true"])',
    "background",
  ],
]);

/**
 * Selected or current controls on a card or the material, and the armed tool, pressed in
 * `selection-soft-pressed`.
 */
export const SELECTED_PRESSES: readonly (readonly [string, string])[] = Object.freeze([
  [
    '.nui-toolbar-button[data-state="active"]:not([data-tone="assistant"])',
    "--nui-toolbar-active-bg",
  ],
  ['.nui-list-row[data-selected="true"]', "background"],
  ['.nui-select__option[data-state="checked"]', "background"],
  ['.nui-icon-picker__cell[data-state="checked"]', "background"],
  ['.nui-tool-flyout__swatch-cell[data-current="true"]', "background"],
  ['.nui-tool-flyout__row[data-current="true"]', "background"],
  ['.nui-tool-flyout__tile[data-current="true"]', "background"],
  ['.nui-board-switcher-list__row[data-current="true"]', "background"],
]);

/**
 * The controls that also scale while pressed: buttons, tools and swatches. Rows never scale.
 */
export const SCALED_PRESSES: readonly string[] = Object.freeze([
  '.nui-button:not([data-variant="link"])',
  ".nui-toolbar-button",
  ".nui-tool-rail__ask",
  ".nui-tone-picker__swatch",
  ".nui-icon-picker__cell",
]);

/**
 * The swatches that grow under the pointer, as the reference whiteboard's do. The tool flyout's and
 * the style popover's swatches grow through `SWATCH_HOVER_CSS`.
 */
const SWATCHES = [".nui-tone-picker__swatch"];

/**
 * One rule per group: every control's held selector, with its fill property set to `fill`.
 */
function fills(presses: readonly (readonly [string, string])[], fill: string): string {
  return presses.map(([selector, property]) => `${held(selector)} { ${property}: ${fill}; }`)
    .join("\n");
}

/**
 * A select's trigger fills under the pointer as an outline button does. The kit moves its edge
 * alone, which is one step of gray on a one pixel line (#4181).
 */
const SELECT_HOVER_CSS = `:root .nui-select:hover:not(:disabled) { background: var(--accent); }
:root .nui-select { transition-property: background-color, border-color, box-shadow; }`;

/**
 * The select's hover, the pressed fills and scales, the swatch hover, the scale dropped under
 * reduced motion and the glass button's hover.
 */
export const PRESSED_CSS = `${SELECT_HOVER_CSS}
${fills(CARD_PRESSES, "var(--accent-pressed)")}
${fills(GROUND_PRESSES, "var(--accent-on-ground-pressed)")}
${fills(SELECTED_PRESSES, "var(--selection-soft-pressed)")}
${SCALED_PRESSES.map((selector) => `:root ${selector}`).join(",\n")} {
  transition-property: background-color, border-color, color, box-shadow, opacity, scale;
  transition-duration: var(--duration-fast);
  transition-timing-function: var(--ease-standard);
}
${
  SWATCHES.map((selector) => `:root ${selector}:hover`).join(",\n")
} { scale: var(--scale-swatch-hover); }
${
  SCALED_PRESSES.map((selector) => `${held(selector)}`).join(",\n")
} { scale: var(--scale-pressed); }
${reducedMotionScale()}
${GLASS_HOVER_CSS}`;

/**
 * Under reduced motion, from the system or from the app's own setting (the motion policy marks
 * the root for both), nothing scales.
 */
function reducedMotionScale(): string {
  const all = [...SCALED_PRESSES, ...SWATCHES];
  return `${all.map((selector) => `:root[data-reduced-motion] ${selector}`).join(",\n")} {
  scale: none;
  transition-property: background-color, border-color, color, box-shadow, opacity;
}`;
}

/**
 * The kit's disabled controls, which it dims to 0.5, each a different look from the next.
 */
export const DISABLED_CONTROLS: readonly string[] = Object.freeze([
  ".nui-input[data-disabled]",
  ".nui-textarea:disabled",
  ".nui-select:disabled",
  ".nui-select__option[data-disabled]",
  ".nui-switch:disabled",
  ".nui-checkbox__box:disabled",
  ".nui-slider:disabled",
  ".nui-segmented-control__item:disabled",
  ".nui-tabs__tab:disabled",
  ".nui-radio-group__radio:disabled",
  ".nui-filter-chip[data-disabled]",
  '.nui-option-card[data-disabled="true"]',
  '.nui-menu__item[data-disabled="true"] .nui-menu__kbd',
  '.nui-menu__item[data-disabled="true"] .nui-menu__switch',
  '.nui-list-row[data-disabled="true"]',
  '.nui-sidebar-item[data-disabled="true"]',
  ".nui-tool-flyout__swatch-cell:disabled",
  ".nui-context-toolbar__field:disabled",
]);

/**
 * Buttons and tools: their content takes the opacity and their fill stays, so a disabled
 * control still reads as the control it is.
 */
const CONTENT_DISABLED = [
  ".nui-button:disabled",
  '.nui-button[data-disabled="true"]',
  '.nui-button[data-unavailable="true"]',
  ".nui-toolbar-button:disabled",
  '.nui-toolbar-button[data-disabled="true"]',
  '.nui-toolbar-button[data-unavailable="true"]',
];

/**
 * The one disabled treatment, `opacity-disabled`, in place of each 0.5.
 */
export const DISABLED_CSS = `${
  DISABLED_CONTROLS.map((selector) => `:root ${selector}`).join(",\n")
} { opacity: var(--opacity-disabled); }
${CONTENT_DISABLED.map((selector) => `:root ${selector}`).join(",\n")} { opacity: 1; }
${
  CONTENT_DISABLED.map((selector) => `:root ${selector} > *`).join(",\n")
} { opacity: var(--opacity-disabled); }`;
