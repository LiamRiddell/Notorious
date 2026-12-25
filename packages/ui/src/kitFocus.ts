/**
 * @module
 * One focus ring (design specification 2.1.11, ADR-0410): a gap in the ground's color, then the
 * ring, outside the control, drawn only under `:focus-visible` (a field shows it while it holds
 * focus). The kit's build already draws it so on most parts; these rules retire the treatments it
 * still draws elsewhere: the inset 2px ring (the title bar, tabs, segmented controls, the icon
 * picker, the caption buttons, the find field), the selection halo as focus (fields, the Ask bar,
 * the prompt box, the context toolbar's field, a tone swatch) and the inset ring on a chosen list
 * option, where a row's highlight is the focus, as in a menu. They also give a list row's ring its
 * gap, which the kit leaves out. In a row that scrolls (the icon picker's grid, the title bar's
 * tabs) the ring of a cell at the row's edge is cut where the row clips; the cells inside show it
 * whole in the gap between them, and the layout never moves for it.
 */

/**
 * The ring around a control that sits on `ground`: a focus-ring-gap of the ground, then a
 * focus-ring-width of `color`.
 */
export function focusRing(ground: string, color = "var(--ring)"): string {
  return `0 0 0 var(--focus-ring-gap) ${ground}, ` +
    `0 0 0 calc(var(--focus-ring-gap) + var(--focus-ring-width)) ${color}`;
}

/**
 * Controls drawn on a card, a popover or the floating material whose ring the kit draws inset, and
 * the list row, whose ring it draws outside with no gap.
 */
export const INSET_RING_CONTROLS: readonly string[] = Object.freeze([
  ".nui-segmented-control__item[data-variant]:focus-visible",
  '.nui-segmented-control__item[data-variant="pill"][data-state="active"]:focus-visible',
  ".nui-tabs__tab:focus-visible",
  '.nui-tabs__tab[data-variant="pill"][data-state="active"]:focus-visible',
  ".nui-icon-picker__cell:focus-visible",
  '.nui-icon-picker__cell[data-state="checked"]:focus-visible',
  ".nui-list-row__hit:focus-visible::after",
]);

/**
 * Controls on the app's ground whose ring the kit draws inset.
 */
export const GROUND_RING_CONTROLS: readonly string[] = Object.freeze([
  ".nui-title-bar__tab:focus-visible",
  ".nui-title-bar__button:focus-visible",
  ".nui-title-search .nui-search-trigger:focus-visible",
]);

/**
 * Controls flush to the window's edge, whose outer ring would be cut where the window ends (the
 * caption buttons fill the bar's height and sit at its end, #1720, ADR-0516). They draw the same
 * ring, a gap of the ground and then the ring, inside their own box.
 */
export const FLUSH_RING_CONTROLS: readonly string[] = Object.freeze([
  ".nui-caption-buttons__button:focus-visible",
]);

/**
 * Scrolling regions and list rows that take the keyboard inside a parent that clips, such as a chat
 * panel or a comments column (#3194, pitfall P13): the ring is drawn inside their own box, a transparent
 * gap and then the ring, as an outline over their content, so no parent can cut it and no ground color is assumed. The one place that draws it; an app part
 * names the class `nui-focus-inside` and never writes an outline of its own.
 */
export const INSIDE_RING_CONTROLS: readonly string[] = Object.freeze([
  ".nui-focus-inside:focus-visible",
]);

/**
 * The ring inside a control's box: a focus-ring-gap of `ground`, then a focus-ring-width of
 * `color`, for a control that sits flush to the window's edge.
 */
export function focusRingInside(ground: string, color = "var(--ring)"): string {
  return `inset 0 0 0 var(--focus-ring-gap) ${ground}, ` +
    `inset 0 0 0 calc(var(--focus-ring-gap) + var(--focus-ring-width)) ${color}`;
}

/**
 * Fields whose focus the kit draws as the selection halo, or as an inset ring.
 */
export const HALO_FIELDS: readonly string[] = Object.freeze([
  ".nui-input:focus-within",
  ".nui-textarea:focus",
  ".nui-textarea:focus-visible",
  ".nui-select:focus-visible",
  '.nui-select[data-state="open"]',
  ".nui-copy-field:has(> .nui-copy-field__text:focus-visible)",
  '.nui-ask-bar[data-variant="field"]:focus-within',
  ".nui-prompt-box__field:focus-within",
  ".nui-find-bar__field:focus-within",
  ".nui-context-toolbar__field:focus",
  ".nui-context-toolbar__field:focus-visible",
]);

/**
 * Invalid fields: the ring in the danger color.
 */
export const INVALID_FIELDS: readonly string[] = Object.freeze([
  ".nui-input[data-invalid]:focus-within",
  ".nui-textarea[data-invalid]:focus",
  ".nui-textarea[data-invalid]:focus-visible",
  ".nui-select[data-invalid]:focus-visible",
  '.nui-select[data-invalid][data-state="open"]',
]);

/**
 * List options whose focus is their highlighted fill, never a ring of their own.
 */
export const ROW_FOCUS: readonly string[] = Object.freeze([
  '.nui-select__option[data-state="checked"]:focus-visible',
]);

/**
 * Every selector one step more specific than the kit's, so the rule wins wherever it sits.
 */
const raise = (selectors: readonly string[]): string =>
  selectors.map((selector) => `:root ${selector}`).join(",\n");

/**
 * The outline Windows' contrast themes paint once they drop the shadow, outside like the ring.
 */
const OUTLINE = `outline: var(--focus-ring-width) solid transparent;
  outline-offset: var(--focus-ring-gap);`;

/**
 * The outline a flush control keeps under Windows' contrast themes, inside its box where the ring
 * is, in place of `OUTLINE`'s outer one, which the window's edge would cut.
 */
const FLUSH_OUTLINE = `outline: var(--focus-ring-width) solid transparent;
  outline-offset: calc((var(--focus-ring-gap) + var(--focus-ring-width)) * -1);`;

/**
 * Every focus amendment, in one sheet.
 */
export const FOCUS_CSS = `${raise(INSET_RING_CONTROLS)} {
  ${OUTLINE}
  box-shadow: ${focusRing("var(--card)")};
}
${raise(GROUND_RING_CONTROLS)} {
  ${OUTLINE}
  box-shadow: ${focusRing("var(--background)")};
}
${raise(FLUSH_RING_CONTROLS)} {
  ${FLUSH_OUTLINE}
  box-shadow: ${focusRingInside("var(--background)")};
}
${raise(INSIDE_RING_CONTROLS)} {
  outline: var(--focus-ring-width) solid var(--ring);
  outline-offset: calc((var(--focus-ring-gap) + var(--focus-ring-width)) * -1);
}
${raise(HALO_FIELDS)} {
  border-color: var(--ring);
  box-shadow: ${focusRing("var(--card)")};
}
${raise(INVALID_FIELDS)} { box-shadow: ${focusRing("var(--card)", "var(--danger)")}; }
:root .nui-ask-bar:focus-within {
  border-color: transparent;
  box-shadow: var(--shadow-float), ${focusRing("var(--card)")};
}
${raise(ROW_FOCUS)} { box-shadow: none; }
:root .nui-list-row[data-surface="ground"] .nui-list-row__hit:focus-visible::after {
  box-shadow: ${focusRing("var(--background)")};
}
:root .nui-tone-picker__swatch:focus-visible { box-shadow: ${focusRing("var(--card)")}; }
:root .nui-tone-picker__swatch[data-state="checked"]:focus-visible {
  box-shadow: var(--nui-tone-ring),
    0 0 0 calc(var(--focus-ring-gap) * 2 + var(--stroke-emphasis)) var(--card),
    0 0 0 calc(var(--focus-ring-gap) * 2 + var(--stroke-emphasis) + var(--focus-ring-width)) var(--ring);
}
:root .nui-segmented-control:has(> :focus-visible),
:root .nui-tabs:has(> :focus-visible) { overflow: visible; }`;
