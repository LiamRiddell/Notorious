/**
 * @module
 * The selection blue on the board: the color of everything selected, hovered or being edited, as
 * a design tool and the reference whiteboard draw it (ADR-0049). The kit carries `selection`,
 * `selection-foreground`,
 * `selection-soft` and `selection-halo` since kit 14, and its `ring` is an alias of `selection`,
 * so the chrome's focus ring is the same blue (ADR-0067). This module declares none of those, so
 * the page takes them from the kit (#1176). It keeps one token of Notorious's own,
 * `selection-tint`, the halo outside a selected or edited kit card on the board, two scopes and
 * one rule. Inside the element that holds the board's cards (SELECTION_SCOPE) the kit's `ring`
 * and `selection-halo` are pointed at the selection and the tint, and the tool rail
 * (SELECTION_TOOLS) draws its active tool in `selection` on `selection-soft`. The rule
 * (FLYOUT_CURRENT_LABEL) draws the label of a tool flyout's current list row in `foreground`
 * until the kit build that does so itself is synced (#1396).
 */
import { ArgumentError } from "@notorious/validation/errors";
import { type ThemeName, THEMES } from "./theme.ts";

/**
 * The names of the tokens this module declares, without their leading `--`. The kit's own
 * selection tokens are never among them.
 */
export type SelectionToken = "selection-tint";

/**
 * One theme's tokens of Notorious's own.
 */
type SelectionValues = Readonly<Record<SelectionToken, string>>;

/**
 * The values of the tokens this module declares in each theme. `selection-tint` is the kit's
 * `selection` (#3859FF in light, #6B84FF in dark) at 16% in light and 26% in dark: the translucent
 * halo outside a selected or edited kit card on the board, a little stronger than the kit's own
 * `selection-halo` so it reads over a card's fill. It is decorative: the edge carries the state.
 */
export const SELECTION_COLORS: Readonly<Record<ThemeName, SelectionValues>> = Object.freeze({
  light: Object.freeze({ "selection-tint": "rgba(56, 89, 255, 0.16)" }),
  dark: Object.freeze({ "selection-tint": "rgba(107, 132, 255, 0.26)" }),
});

/**
 * The attribute on the element holding the board's cards: inside it, the kit's `ring` and
 * `selection-halo` are the selection blue.
 */
export const SELECTION_SCOPE = "data-board-items";

/**
 * The attribute on the tool rail: its active tool is drawn in `selection` on `selection-soft`.
 */
export const SELECTION_TOOLS = "data-selection-tools";

/**
 * The label of a tool flyout's current list row: the chosen shape in the Shapes flyout. The kit
 * draws the row in `selection` on `selection-soft` and the label inherits that blue, 3.47:1 in
 * light, under the 4.5:1 text needs; a current tile's caption is already `foreground` (#1396).
 */
export const FLYOUT_CURRENT_LABEL =
  '.nui-tool-flyout__row[data-current="true"] .nui-tool-flyout__row-label';

/**
 * Options for `selectionCss()`.
 */
export interface SelectionCssOptions {
  /**
   * Also apply the dark values when the system is dark and the page has not chosen light with
   * `data-theme`, as `tokensCss({ followSystem: true })` does for the kit's colors.
   */
  readonly followSystem?: boolean;
}

/**
 * The declarations of one theme, one per line.
 */
function declarations(theme: ThemeName, indent: string): string {
  return Object.entries(SELECTION_COLORS[theme])
    .map(([name, value]) => `${indent}--${name}: ${value};`)
    .join("\n");
}

/**
 * A card on the board that is selected or being edited keeps its one pixel edge in `selection`
 * and drops the kit's second pixel and halo outside it (ADR-0418, #1807): the overlay draws the
 * board's one selection line, as the reference whiteboard keeps one 1 px line in every state, and a
 * card's own edge turning blue is that line for a card. The kit's rule is one class and an
 * attribute; this one adds the scope, so it wins inside the board only. Every card on the board
 * sits flat, its 1 px edge and no shadow, as the reference whiteboard's measured cards do ("Cards
 * on the board" in the design philosophy).
 */
export const BOARD_ITEM_EDGE = `[${SELECTION_SCOPE}] .nui-item,\n` +
  `[${SELECTION_SCOPE}] .nui-item[data-selected="true"],\n` +
  `[${SELECTION_SCOPE}] .nui-item[data-editing="true"] {\n  box-shadow: none;\n}\n`;

/**
 * Selected text on the board in `text-selection`, the selection blue made translucent, so it reads
 * on every sticky color, shape fill and card while the text keeps its own color (#1809); the
 * kit's opaque `selection-soft` stays for text in the app's own inputs. Each selector adds the
 * board's scope to one the kit uses, so it wins inside the board only.
 */
export const BOARD_TEXT_SELECTION = `[${SELECTION_SCOPE}] ::selection,\n` +
  `[${SELECTION_SCOPE}] [data-slot] ::selection,\n` +
  `[${SELECTION_SCOPE}] .nui-note__editor ::selection {\n` +
  `  background: var(--text-selection);\n}\n`;

/**
 * The two scopes that use the tokens: the board's cards, and the tool rail, named with the kit
 * Toolbar's class so it wins over the variables the kit sets on every toolbar.
 */
const SCOPES = `[${SELECTION_SCOPE}] {\n  --ring: var(--selection);\n` +
  `  --selection-halo: var(--selection-tint);\n}\n` + BOARD_ITEM_EDGE + BOARD_TEXT_SELECTION +
  `.nui-toolbar[${SELECTION_TOOLS}] {\n  --nui-toolbar-active-bg: var(--selection-soft);\n` +
  `  --nui-toolbar-active-fg: var(--selection);\n}\n`;

/**
 * The current flyout row's label in `foreground` (17.5:1 in light, 13.9:1 in dark on
 * `selection-soft`), its glyph left in `selection` (3.47:1 and 5.1:1, past the 3:1 an icon
 * needs). The design system carries the same rule from its version 1793609075-57df, so this one
 * goes when that build is synced; `selection.test.ts` fails while both are there. In a contrast
 * theme the label takes the row's `SelectedItemText`, as the kit's shortcut does.
 */
const FLYOUT_LABEL = `${FLYOUT_CURRENT_LABEL} { color: var(--foreground); }\n` +
  `@media (forced-colors: active) {\n  ${FLYOUT_CURRENT_LABEL} { color: inherit; }\n}\n`;

/**
 * The tint, the two scopes and the flyout label's rule as CSS, for the page's style after
 * `tokensCss()`: the tint's light value on `:root` and `[data-theme="light"]`, its dark value on
 * `[data-theme="dark"]` (and under a dark system with `followSystem`), then the two scopes and
 * the rule. It never declares `selection`, `selection-foreground` or `selection-soft`, so the
 * kit's values stand on the whole page.
 */
export function selectionCss(options: SelectionCssOptions = {}): string {
  if (typeof options !== "object" || options === null) {
    throw new ArgumentError({ message: "selectionCss takes an options object" });
  }
  const [light, dark] = THEMES;
  const system = options.followSystem === true
    ? `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n${
      declarations(dark, "    ")
    }\n  }\n}\n`
    : "";
  return `:root, [data-theme="light"] {\n${declarations(light, "  ")}\n}\n` +
    `[data-theme="dark"] {\n${declarations(dark, "  ")}\n}\n` + system + SCOPES + FLYOUT_LABEL;
}
