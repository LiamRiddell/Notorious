/**
 * @module
 * The floating material (design specification 2.1.4, ADR-0410): one fill, one backdrop, one ring
 * and one radius on every floating surface, at two elevations. The kit's build draws its floating
 * parts in three materials (glass, a solid popover with a border, a card with an inset border) at
 * three radii; these rules give each the one recipe until a synced build carries it.
 */

/**
 * The kit's floating parts that rest on the board: the rail's and zoom card's islands, the
 * minimap, the find bar, a banner over the board and the Ask bar.
 */
export const RESTING_SURFACES: readonly string[] = Object.freeze([
  '.nui-toolbar[data-variant="glass"]',
  '.nui-toolbar[data-variant="card"]',
  '.nui-toolbar[data-variant="surface"]',
  ".nui-minimap",
  ".nui-find-bar",
  '.nui-banner[data-placement="canvas"]',
  ".nui-ask-bar",
  ".nui-float",
]);

/**
 * The kit's floating parts that open over other chrome, one step higher: menus, popovers, the
 * tool flyout, the context toolbar, the style popover and toasts.
 */
export const RAISED_SURFACES: readonly string[] = Object.freeze([
  ".nui-menu",
  ".nui-popover",
  ".nui-tool-flyout",
  ".nui-context-toolbar__bar",
  ".nui-style-popover",
  ".nui-toast",
  '.nui-float[data-elevation="raised"]',
]);

/**
 * Every selector one step more specific, so a rule wins over the kit's own wherever it sits.
 */
const raise = (selectors: readonly string[], suffix = ""): string =>
  selectors.map((selector) => `:root ${selector}${suffix}`).join(",\n");

/**
 * The recipe both elevations share: the fill, the backdrop and the radius. The 1px border the kit
 * draws stays for the layout and turns transparent: the ring is in the shadow.
 */
const RECIPE = `  background: var(--material-float-fill);
  border-color: transparent;
  -webkit-backdrop-filter: blur(var(--material-float-blur)) saturate(var(--material-float-saturate));
  backdrop-filter: blur(var(--material-float-blur)) saturate(var(--material-float-saturate));
  border-radius: var(--radius-island);`;

/**
 * The material on every floating surface, the resting shadow or the raised one, and its forced
 * colors form: the ring is a shadow, which a contrast theme drops, so a 1px border takes its place.
 */
export const MATERIAL_CSS = `${raise([...RESTING_SURFACES, ...RAISED_SURFACES])} {
${RECIPE}
}
${raise(RESTING_SURFACES)} { box-shadow: var(--shadow-float); }
${raise(RAISED_SURFACES)} { box-shadow: var(--shadow-float-raised); }
:root .nui-ask-bar,
:root .nui-float[data-shape="pill"] { border-radius: var(--radius-full); }
:root .nui-float .nui-tool-flyout {
  background: transparent;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  box-shadow: none;
}
:root .nui-menu-flat.nui-menu {
  width: auto;
  padding: 0;
  border: 0;
  background: transparent;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  box-shadow: none;
  border-radius: 0;
}
@media (forced-colors: active) {
${raise([...RESTING_SURFACES, ...RAISED_SURFACES])} {
    background: Canvas;
    border: 1px solid CanvasText;
  }
}`;
