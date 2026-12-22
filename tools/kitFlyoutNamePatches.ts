/**
 * @module
 * The kit patches that name the hovered or focused color swatch of a ToolFlyout in a place a
 * scroll area cannot clip (#3235): a caption beside the swatches section's heading, which stays at
 * the top of the flyout while the flyout scrolls. The color-name bubbles hang outside the flyout
 * and a scroll area clips them, so a flyout cut to a short window (the pen preset editor, #3204)
 * draws none; the caption is the name there. A flyout that fits keeps its bubbles and draws no
 * caption. Applied with the other patches by `tools/kitPatches.ts`.
 */
import type { KitPatch } from "./kitPatches.ts";

/**
 * The helpers the flyout calls: which swatch an event came from, the handlers that keep the
 * hovered and the focused swatch's name, and the name a section's caption shows (a hovered swatch
 * wins over the focused one).
 */
const NAMING_HELPERS =
  "  // #3235 amendment, pending upstream: the hovered or focused swatch's color name, drawn beside its\n" +
  "  // section's heading, where a flyout that scrolls cannot clip it as it clips the bubble.\n" +
  "  function swatchNameOf(event) {\n" +
  "    var cell = event && event.target && typeof event.target.closest === 'function' ? event.target.closest('[data-flyout-item]') : null;\n" +
  "    return cell ? (cell.getAttribute('aria-label') || '') : '';\n" +
  "  }\n" +
  "  function swatchNaming(section, hover, focus) {\n" +
  "    function keep(state, event) {\n" +
  "      var name = swatchNameOf(event);\n" +
  "      var held = state[0];\n" +
  "      if (name && !(held && held.section === section && held.name === name)) state[1]({ section: section, name: name });\n" +
  "    }\n" +
  "    return {\n" +
  "      onPointerOver: function (e) { keep(hover, e); },\n" +
  "      onPointerLeave: function () { if (hover[0]) hover[1](null); },\n" +
  "      onFocus: function (e) { keep(focus, e); },\n" +
  "      onBlur: function () { if (focus[0]) focus[1](null); }\n" +
  "    };\n" +
  "  }\n" +
  "  function swatchCaption(section, hover, focus) {\n" +
  "    if (hover[0] && hover[0].section === section) return hover[0].name;\n" +
  "    return focus[0] && focus[0].section === section ? focus[0].name : '';\n" +
  "  }\n\n";

/**
 * The patches, in the order they apply.
 */
export const FLYOUT_NAME_PATCHES: readonly KitPatch[] = [
  Object.freeze({
    name: "a flyout's swatch naming helpers",
    file: "bundle.js",
    find: "  function ToolFlyout(props) {\n",
    replace: NAMING_HELPERS + "  function ToolFlyout(props) {\n",
  }),
  Object.freeze({
    name: "a flyout keeps the hovered and the focused swatch's name",
    file: "bundle.js",
    find:
      "    var current = itemId(props.value);\n    var label = plain(props.label) || 'Tools';\n    var strategy = U.oneOf(props.strategy, STRATEGIES, 'fixed');\n",
    replace:
      "    var current = itemId(props.value);\n    var label = plain(props.label) || 'Tools';\n    var strategy = U.oneOf(props.strategy, STRATEGIES, 'fixed');\n" +
      "    var hoveredSwatch = useState(null); // #3235 amendment, pending upstream\n    var focusedSwatch = useState(null);\n",
  }),
  Object.freeze({
    name: "a swatches section names its hovered or focused swatch beside its heading",
    file: "bundle.js",
    find:
      "}, sec.label ? h('div', { key: 'heading', className: 'nui-tool-flyout__heading text-caption', 'aria-hidden': true }, sec.label) : null, h('div', { key: 'items', className: 'nui-tool-flyout__' + (sec.kind === 'tiles' ? 'tiles' : sec.kind === 'swatches' ? 'swatches' : 'list') }, cells)));\n",
    replace:
      "}, sec.label ? h('div', { key: 'heading', className: 'nui-tool-flyout__heading text-caption', 'aria-hidden': true }, sec.label, sec.kind === 'swatches' ? h('span', { key: 'name', className: 'nui-tool-flyout__heading-name' }, swatchCaption(s, hoveredSwatch, focusedSwatch)) : null) : null, h('div', Object.assign({ key: 'items', className: 'nui-tool-flyout__' + (sec.kind === 'tiles' ? 'tiles' : sec.kind === 'swatches' ? 'swatches' : 'list') }, sec.kind === 'swatches' ? swatchNaming(s, hoveredSwatch, focusedSwatch) : {}), cells)));\n",
  }),
];
