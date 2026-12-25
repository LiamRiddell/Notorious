/**
 * @module
 * Changes the repository makes to the kit's build until the design system carries them
 * (ADR-0420), each recorded here and applied by `deno task kit:sync` after it copies a build, so a
 * later sync reapplies them instead of losing them. `deno task kit:patch` applies them to the
 * build already in `packages/ui/src/kit/`. Each patch replaces one exact passage that must appear
 * once; a build that has neither the passage nor the patched text fails the sync by name, so a kit
 * update that moves the code is noticed, never shipped without the change. A patch leaves this
 * file when a synced build carries it upstream. The kit's sheet is put in its own cascade layer,
 * `@layer kit`, between Tailwind's reset and its utilities (`layerKitCss`, `PAGE_LAYER_ORDER`).
 *
 * ```mermaid
 * flowchart LR
 *   ARTIFACT["design system build"] -->|"kit:sync copies"| KIT["src/kit/bundle.js"]
 *   KIT -->|"applyKitPatches"| PATCHED["bundle.js with each patch once"]
 *   PATCHED --> CHECK["kitPatches.test.ts: every patch present"]
 * ```
 */
import { FormatError } from "@notorious/validation/errors";
import { UNAVAILABLE_PATCHES } from "./kitUnavailablePatches.ts";
import { SEGMENTED_UNAVAILABLE_PATCHES } from "./kitSegmentedPatches.ts";
import { FLYOUT_NAME_PATCHES } from "./kitFlyoutNamePatches.ts";
import { CHANGE_CARD_PATCHES } from "./kitChangeCardPatches.ts";

/**
 * A kit file the patches apply to.
 */
export type KitFile = "bundle.js" | "bundle.css" | "index.d.ts";

/**
 * The page's cascade layers, in order, declared before any of them (ADR-0443, #2026): Tailwind's properties
 * (its fallback values for browsers with no `@property`), theme and base (its reset), then the
 * kit's sheet, then Tailwind's components and utilities. A layer the order leaves out would rank
 * above every named one, so it names all of Tailwind's. So the reset
 * never undoes a kit rule, and a utility on a kit part wins over the kit's own rule whatever the
 * selector, with no `!important`. The kit amendments and the tokens sit in no layer and win over
 * all of them.
 */
export const PAGE_LAYER_ORDER = "@layer properties, theme, base, kit, components, utilities;";

/**
 * The line that opens the kit's layer.
 */
const KIT_LAYER_OPEN = "@layer kit {";

/**
 * A line CSS keeps outside a layer block: an `@import`, which must come before every other rule,
 * and an `@property` registration, which no layer orders.
 */
const TOP_LEVEL = /^@(import|property)\b/;

/**
 * Puts the kit's sheet in `@layer kit` (#2026), once: its `@import` and `@property` lines stay at
 * the top level, in their order, and every other rule goes inside the layer. A sheet already in
 * the layer is left as it is. An `@property` that runs over more than one line is refused by
 * name, since moving its first line alone would break it.
 */
export function layerKitCss(text: string): string {
  if (text.split("\n").some((line) => line === KIT_LAYER_OPEN)) return text;
  const lines = text.split("\n");
  const top = lines.filter((line) => TOP_LEVEL.test(line));
  for (const line of top) {
    if (line.startsWith("@property") && !line.trimEnd().endsWith("}")) {
      throw new FormatError({
        message: "the kit's sheet has an @property over several lines; update tools/kitPatches.ts",
      });
    }
  }
  const rest = lines.filter((line) => !TOP_LEVEL.test(line)).join("\n").trim();
  return [...top, KIT_LAYER_OPEN, rest, "}", ""].join("\n");
}

/**
 * One recorded change to a kit file: the passage it replaces and what replaces it.
 */
export interface KitPatch {
  readonly name: string;
  readonly file: KitFile;
  readonly find: string;
  readonly replace: string;
}

/**
 * The kit's Icon reads its drawing set from `window.NuiIconSet` when the page put a valid one
 * there before the build loaded (packages/ui/src/kitGlobals.ts), and keeps its own table
 * otherwise. The set is read as the kit reads registered symbols: own properties only, names in
 * the kit's form, path data that is only commands and numbers, at most 5,000 names, and a nudge
 * of whole 1/24ths no larger than 3. Pending upstream to the design system artifact.
 */
const ICON_SET_READ = `
  // ADR-0420 amendment, pending upstream to the design system: the drawing set comes from
  // window.NuiIconSet when the page set a valid one before this build loaded; otherwise the
  // tables above stay. Own properties only, so a hostile set cannot reach Object.prototype.
  var VIEW_BOX = '0 -960 960 960';
  var NUDGE = Object.create(null);
  var SET_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  var SET_KEY = /^[a-z0-9]+(-[a-z0-9]+)*(@[a-z0-9]+)?(-fill)?$/;
  var SET_BOX = /^-?\\d{1,4}(\\.\\d{1,3})? -?\\d{1,4}(\\.\\d{1,3})? \\d{1,4} \\d{1,4}$/;
  function setTable(source, form, max) {
    var out = Object.create(null);
    var count = 0;
    var names;
    try { names = Object.keys(source); } catch (e) { return null; }
    if (names.length > max) return null;
    for (var i = 0; i < names.length; i++) {
      var value = ownValue(source, names[i]);
      if (!form.test(names[i]) || typeof value !== 'string') continue;
      out[names[i]] = value;
      count++;
    }
    return count > 0 ? out : null;
  }
  function setNudge(source) {
    if (!plainObject(source)) return;
    var names = Object.keys(source);
    for (var i = 0; i < names.length && i < REGISTER_MAX; i++) {
      var v = ownValue(source, names[i]);
      if (!SET_NAME.test(names[i]) || !Array.isArray(v) || v.length !== 2) continue;
      var ok = true;
      for (var j = 0; j < 2; j++) ok = ok && typeof v[j] === 'number' && Math.floor(v[j]) === v[j] && Math.abs(v[j]) <= 3;
      if (ok) NUDGE[names[i]] = [v[0], v[1]];
    }
  }
  (function useIconSet() {
    var set;
    try { set = typeof window !== 'undefined' ? window.NuiIconSet : undefined; } catch (e) { return; }
    if (!plainObject(set)) return;
    var box = ownValue(set, 'viewBox');
    var map = plainObject(ownValue(set, 'map')) ? setTable(ownValue(set, 'map'), SET_NAME, REGISTER_MAX) : null;
    var paths = plainObject(ownValue(set, 'paths')) ? setTable(ownValue(set, 'paths'), SET_KEY, REGISTER_MAX * 2) : null;
    if (typeof box !== 'string' || !SET_BOX.test(box) || !map || !paths) return;
    var names = Object.keys(paths);
    for (var i = 0; i < names.length; i++) if (!PATH_DATA.test(paths[names[i]])) delete paths[names[i]];
    var filled = ownValue(set, 'alwaysFilled');
    MAP = map;
    PATHS = paths;
    ALWAYS_FILLED = Array.isArray(filled) ? filled.filter(function (n) { return typeof n === 'string' && SET_NAME.test(n); }).slice(0, REGISTER_MAX) : [];
    VIEW_BOX = box;
    setNudge(ownValue(set, 'nudge'));
  })();
  // The box a glyph is drawn through at px: a registered ms: symbol keeps Material's box; a kit
  // glyph's nudge moves the box's origin by whole pixels at the size it is drawn.
  function nuiIconViewBox(name, px) {
    if (typeof name === 'string' && name.slice(0, 3) === 'ms:') return '0 -960 960 960';
    var kit = kitName(name);
    var nudge = kit && NUDGE[kit];
    if (!nudge) return VIEW_BOX;
    var parts = VIEW_BOX.split(' ').map(Number);
    var unit = parts[2] / px;
    var round = function (v) { return Math.round(v * 1000) / 1000 + 0; };
    return round(parts[0] - Math.round(nudge[0] * px / 24) * unit) + ' ' + round(parts[1] - Math.round(nudge[1] * px / 24) * unit) + ' ' + parts[2] + ' ' + parts[3];
  }
`;

/**
 * A flyout section's columns (#1800, ADR-0425): a whole number from 1 to 8, or 0 for the kit's
 * own, so the arrow keys step down a swatch grid by as many as the sheet draws in a row (the
 * sticky colors three to a row). It sits beside `flyoutSections`, which reads it, in the same
 * file scope. Pending upstream to the design system.
 */
const FLYOUT_COLUMNS = "  function flyoutColumns(v) {\n" +
  "    return typeof v === 'number' && Math.floor(v) === v && v >= 1 && v <= 8 ? v : 0;\n" +
  "  }\n\n";

/**
 * The kit's line that reads a hex color, the passage the board color patch goes before.
 */
const HEX_COLOR_LINE =
  "    if (HEX.test(s)) return { value: lower, css: lower, label: named || lower, none: false };\n";

/**
 * The kit reads a board color token's name (`board-color-light-yellow`, ADR-0049) or a sticky
 * paper's (`board-sticky-light-yellow`, ADR-0442) as a color drawn `var(--board-color-light-yellow)`,
 * following the theme, as it reads its own palette tokens: a name of lowercase words, never a
 * color's ink, so a swatch, a palette or a tone may name the board's colors and the sticky papers
 * (the sticky tool's swatches, #1800). Its words default to the name.
 * Pending upstream to the design system.
 */
const BOARD_COLOR_LINE =
  "    if (/^board-(?:color|sticky)-[a-z]+(?:-[a-z]+){0,2}$/.test(lower) && !/-ink$/.test(lower)) return { value: lower, css: 'var(--' + lower + ')', label: named || lower, none: false }; // #1800 amendment\n";

/**
 * Rounds a popup's place to whole device pixels (#1790): to `1 / devicePixelRatio`, read from the
 * page when it is a positive finite number and held to 16, so a menu, a flyout or a popover the kit
 * places sits on device pixels at 100%, 125%, 150% and 200%, as `snapToDevicePixels` does for the
 * app's own placements. Pending upstream to the design system.
 */
const DEVICE_PIXEL = `
  // #1790 amendment, pending upstream: a popup's place on whole device pixels.
  function nuiDevicePixel(value) {
    var ratio = typeof globalThis !== 'undefined' ? globalThis.devicePixelRatio : 1;
    var scale = typeof ratio === 'number' && isFinite(ratio) && ratio > 0 ? Math.min(ratio, 16) : 1;
    return Math.round(value * scale) / scale + 0;
  }

`;

/**
 * A note's prose rows and headings take a line's find and changed states as its expression rows
 * do (#1875): the same fills, the current match's bar and the fade back over `duration-slow`; a
 * heading is set at 500 in the body face so prose and headings share one face. Pending upstream
 * to the design system artifact.
 */
const NOTE_PROSE_STATES =
  `/* #1875 amendment, pending upstream: prose rows and headings take the line states. */
.nui-note-text, .nui-note-heading {
  position: relative;
  transition: background-color var(--duration-slow) var(--ease-standard);
}
.nui-note-heading { font-weight: 500; }
.nui-note-text[data-changed="true"], .nui-note-heading[data-changed="true"] { background: var(--assistant-soft); }
.nui-note-text[data-matched], .nui-note-heading[data-matched] { background: var(--warning-soft); }
.nui-note-text[data-matched="current"]::before, .nui-note-heading[data-matched="current"]::before {
  content: "";
  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;
  width: var(--stroke-emphasis);
  background: var(--warning);
}
:root[data-reduced-motion] :is(.nui-note-line, .nui-note-text, .nui-note-heading) { transition: none; }
`;

/**
 * The segmented control's one thumb (#1711, design specification 4.7: "the thumb is one element
 * that slides"): its active item's place and size, measured after each render and whenever the
 * control is resized, so the control can draw one chip under its items and move it from item to
 * item. `box` is null until measured and while no item is active, and the active item keeps its
 * own fill until then. Pending upstream to the design system.
 */
const SEGMENT_THUMB = `
  // #1711 amendment, pending upstream: the segmented control's one thumb, as { root, box }.
  function nuiSegmentThumb(current, count, variant, size, full) {
    var root = React.useRef(null);
    var state = React.useState(null);
    var box = state[0];
    var setBox = state[1];
    var measure = React.useCallback(function () {
      var node = root.current;
      var active = node ? node.querySelector(':scope > [data-state="active"]') : null;
      if (!active) { setBox(null); return; }
      // Measured to the fraction of a pixel in layout pixels: the item's own size is its computed
      // size, which no transform changes, and its place is the gap between the two boxes divided by
      // the scale an ancestor puts on the page (a dialog or a menu enters at a scale), so a control
      // that mounts mid-enter is measured the same as one at rest.
      var here = active.getBoundingClientRect();
      var there = node.getBoundingClientRect();
      var own = window.getComputedStyle(active);
      var layoutW = parseFloat(own.width);
      var layoutH = parseFloat(own.height);
      var sx = layoutW > 0 && here.width > 0 ? here.width / layoutW : 1;
      var sy = layoutH > 0 && here.height > 0 ? here.height / layoutH : 1;
      var next = { x: (here.left - there.left) / sx + node.scrollLeft, y: (here.top - there.top) / sy + node.scrollTop, w: layoutW > 0 ? layoutW : here.width / sx, h: layoutH > 0 ? layoutH : here.height / sy };
      setBox(function (was) {
        return was && was.x === next.x && was.y === next.y && was.w === next.w && was.h === next.h ? was : next;
      });
    }, []);
    var layout = React.useLayoutEffect || React.useEffect;
    layout(function () { measure(); }, [current, count, variant, size, full, measure]);
    React.useEffect(function () {
      var node = root.current;
      if (!node || typeof ResizeObserver !== 'function') return undefined;
      var watch = new ResizeObserver(function () { measure(); });
      watch.observe(node);
      // A page written the other way flips the order of the items without changing the size of
      // the control, so the flip is heard on its own.
      var flips = typeof MutationObserver === 'function' ? new MutationObserver(function () { measure(); }) : null;
      if (flips) flips.observe(node.ownerDocument.documentElement, { attributes: true, attributeFilter: ['dir'] });
      return function () { watch.disconnect(); if (flips) flips.disconnect(); };
    }, [measure]);
    return { root: root, box: box };
  }

`;

/**
 * A note's rendered Markdown (#1742, note.md section 3): a heading of level 1 to 3 in the body face
 * with no `#` mark, inline marks, a blank line, a task item's box, a quote's rule and a divider, each
 * row one 24 line so the canvas's middle drawing, drawn on 24 rows, keeps every line in its place
 * at the 35% swap. Pending upstream to the design system artifact.
 */
const NOTE_MARKDOWN =
  `/* #1742 amendment, pending upstream: a note's rendered Markdown, every row one 24 line. */
.nui-note .nui-note__body .nui-note-heading[data-level] {
  padding-top: 0;
  line-height: var(--space-6);
  font-weight: 600;
  color: var(--foreground);
}
.nui-note .nui-note__body .nui-note-heading[data-level="3"] { font-weight: 500; color: var(--muted-foreground); }
.nui-note-text strong, .nui-note-heading strong { font-weight: 600; }
.nui-note-text s, .nui-note-heading s { text-decoration: line-through; }
.nui-note-text code, .nui-note-heading code {
  font-family: var(--font-mono);
  font-size: 0.93em;
  padding-inline: var(--space-1);
  border-radius: var(--radius-xs);
  background: var(--muted);
}
.nui-note-text a { color: inherit; text-decoration: underline; text-decoration-color: var(--selection); text-underline-offset: 2px; }
.nui-note-text[data-row="blank"] { min-height: var(--space-6); }
.nui-note-text[data-row="quote"] {
  padding-inline-start: calc(var(--nui-item-px, var(--space-4)) + var(--stroke-emphasis) + var(--space-3));
  color: var(--muted-foreground);
}
.nui-note-text[data-row="quote"]::before {
  content: "";
  position: absolute;
  inset-block: 0;
  inset-inline-start: var(--nui-item-px, var(--space-4));
  width: var(--stroke-emphasis);
  background: var(--border-strong);
}
.nui-note-text[data-row="divider"] { min-height: var(--space-6); }
.nui-note-text[data-row="divider"]::before {
  content: "";
  position: absolute;
  inset-inline: var(--nui-item-px, var(--space-4));
  top: 50%;
  border-top: 1px solid var(--border);
}
.nui-note-check {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--icon-md);
  height: var(--icon-md);
  margin-inline-end: var(--space-2);
  vertical-align: text-bottom;
  color: transparent;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-xs);
  cursor: pointer;
  pointer-events: auto;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}
.nui-note-check[data-checked="true"] { background: var(--selection); border-color: var(--selection); color: var(--primary-foreground); }
.nui-note-text[data-checked="true"] .nui-note-check-label { color: var(--muted-foreground); text-decoration: line-through; }
:root[data-reduced-motion] .nui-note-check { transition: none; }
/* #1740 amendment, pending upstream: a text block's checklist box, as big as the text it sits in. */
.nui-text-check {
  box-sizing: border-box;
  position: relative;
  display: inline-block;
  width: 0.9em;
  height: 0.9em;
  margin-inline-end: 0.1em;
  vertical-align: -0.1em;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-xs);
  cursor: pointer;
  pointer-events: auto;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard);
}
.nui-text-check::after {
  content: "";
  position: absolute;
  inset-inline-start: 0.28em;
  top: 0.08em;
  width: 0.2em;
  height: 0.4em;
  border: solid var(--primary-foreground);
  border-width: 0 0.1em 0.1em 0;
  transform: rotate(45deg) scale(0);
  transition: transform var(--duration-fast) var(--ease-standard);
}
.nui-text-check[data-checked="true"] { background: var(--selection); border-color: var(--selection); }
.nui-text-check[data-checked="true"]::after { transform: rotate(45deg) scale(1); }
.nui-text-check[data-readonly="true"] { cursor: default; pointer-events: none; }
[data-list="checked"] > .nui-text-check-label { opacity: var(--opacity-secondary); text-decoration: line-through; }
:root[data-reduced-motion] .nui-text-check, :root[data-reduced-motion] .nui-text-check::after { transition: none; }
`;

/**
 * The sidebar's one sliding ground (#1722, design specification 4.2.1, question 44): the current
 * row's place and size inside its group's content, measured after each render and whenever the
 * group is resized, so the group can draw one ground under its rows and move it from row to row.
 * `box` is null until measured and while no row is current, and the current row keeps its own
 * fill until then. Pending upstream to the design system.
 */
const SIDEBAR_THUMB = `
  // #1722 amendment, pending upstream: the sidebar group's one sliding ground, as { root, box }.
  function nuiSidebarThumb() {
    var root = React.useRef(null);
    var holder = React.useState(null); // the content node, which a list that empties and fills again replaces
    var attach = React.useCallback(function (node) { root.current = node; holder[1](node); }, []);
    var state = React.useState(null);
    var box = state[0];
    var setBox = state[1];
    var measure = React.useCallback(function () {
      var node = root.current;
      var active = node ? node.querySelector('.nui-sidebar-item[data-state="active"]') : null;
      if (!active) { setBox(null); return; }
      // In layout pixels, as the segmented control's thumb is measured: the row's own size is its
      // computed size, and its place is the gap between the two boxes over the scale an ancestor
      // puts on the page.
      var here = active.getBoundingClientRect();
      var there = node.getBoundingClientRect();
      var own = window.getComputedStyle(active);
      var layoutW = parseFloat(own.width);
      var layoutH = parseFloat(own.height);
      var sx = layoutW > 0 && here.width > 0 ? here.width / layoutW : 1;
      var sy = layoutH > 0 && here.height > 0 ? here.height / layoutH : 1;
      var next = { x: (here.left - there.left) / sx + node.scrollLeft, y: (here.top - there.top) / sy + node.scrollTop, w: layoutW > 0 ? layoutW : here.width / sx, h: layoutH > 0 ? layoutH : here.height / sy };
      setBox(function (was) {
        return was && was.x === next.x && was.y === next.y && was.w === next.w && was.h === next.h ? was : next;
      });
    }, []);
    var layout = React.useLayoutEffect || React.useEffect;
    // After every render: a row that became current, or a list that grew, moves the ground.
    layout(function () { measure(); });
    React.useEffect(function () {
      var node = holder[0];
      if (!node || typeof ResizeObserver !== 'function') return undefined;
      var watch = new ResizeObserver(function () { measure(); });
      watch.observe(node);
      var flips = typeof MutationObserver === 'function' ? new MutationObserver(function () { measure(); }) : null;
      if (flips) flips.observe(node.ownerDocument.documentElement, { attributes: true, attributeFilter: ['dir'] });
      return function () { watch.disconnect(); if (flips) flips.disconnect(); };
    }, [measure, holder[0]]);
    return { root: attach, box: box };
  }

`;

/**
 * The kit's ghost Button hover rule, which the pressed toggle rules are placed after.
 */
const GHOST_HOVER_RULE =
  '.nui-button[data-variant="ghost"]:hover,\n.nui-button[data-variant="ghost"][data-state="open"] { --nui-button-bg: var(--nui-button-hover); --nui-button-fg: var(--accent-foreground); }\n';

/**
 * The rules of a pressed toggle Button (the "a pressed toggle Button" patch): an outline or
 * secondary Button with `aria-pressed="true"` takes the selection's soft fill and a 2 pixel `selection` edge
 * (a border and an inset ring), a deeper tint of it under the pointer, and a selected item's colors
 * with a button-text edge and inner outline in Windows' contrast themes.
 */
const PRESSED_TOGGLE_CSS =
  '.nui-button[aria-pressed="true"]:is([data-variant="outline"], [data-variant="secondary"]) { --nui-button-bg: var(--selection-soft); --nui-button-fg: var(--foreground); --nui-button-border: var(--selection); box-shadow: inset 0 0 0 1px var(--selection); }\n' +
  '.nui-button[aria-pressed="true"]:is([data-variant="outline"], [data-variant="secondary"]):is(:hover, [data-hovered="true"]) { --nui-button-bg: color-mix(in srgb, var(--selection) 16%, var(--selection-soft)); }\n' +
  '@media (forced-colors: active) { .nui-button[aria-pressed="true"]:is([data-variant="outline"], [data-variant="secondary"]) { forced-color-adjust: none; background: SelectedItem; color: SelectedItemText; border-color: ButtonText; box-shadow: none; outline: 2px solid ButtonText; outline-offset: -4px; } .nui-button[aria-pressed="true"]:is([data-variant="outline"], [data-variant="secondary"]):focus-visible { outline: 2px solid Highlight; outline-offset: 2px; } }\n';

/**
 * Every recorded patch, in the order they apply.
 */
export const KIT_PATCHES: readonly KitPatch[] = Object.freeze([
  Object.freeze({
    name: "icon set from window.NuiIconSet",
    file: "bundle.js",
    find: "  var PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\\s+eE-]{1,20000}$/;\n",
    replace: "  var PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\\s+eE-]{1,20000}$/;\n" +
      ICON_SET_READ,
  }),
  Object.freeze({
    name: "icons drawn at whole pixels",
    file: "bundle.js",
    find: "    if (px > ICON_MAX) px = ICON_MAX;\n",
    replace: "    if (px > ICON_MAX) px = ICON_MAX;\n" +
      "    px = Math.round(px); // ADR-0420 amendment: the box sits on whole pixels.\n",
  }),
  Object.freeze({
    name: "the nudged view box",
    file: "bundle.js",
    find: "        viewBox: d ? '0 -960 960 960' : '0 0 24 24',\n",
    replace:
      "        viewBox: d ? nuiIconViewBox(props.name, px) : '0 0 24 24', // ADR-0420 amendment\n",
  }),
  Object.freeze({
    name: "a flyout section's columns read",
    file: "bundle.js",
    find:
      "      out.push({ kind: kind, label: plain(own(s, 'label')).slice(0, 80), items: items });\n",
    replace:
      "      out.push({ kind: kind, label: plain(own(s, 'label')).slice(0, 80), items: items, cols: flyoutColumns(own(s, 'cols')) }); // #1800 amendment\n",
  }),
  Object.freeze({
    name: "a flyout section's columns helper",
    file: "bundle.js",
    find: "  function flyoutSections(v) {\n",
    replace: FLYOUT_COLUMNS + "  function flyoutSections(v) {\n",
  }),
  Object.freeze({
    name: "a swatch steps by its section's columns",
    file: "bundle.js",
    find:
      "            'data-cols': swatch ? String(FLYOUT_SWATCH_COLUMNS) : tile ? String(TILE_COLUMNS) : '1',\n",
    replace:
      "            'data-cols': swatch ? String(sec.cols || FLYOUT_SWATCH_COLUMNS) : tile ? String(TILE_COLUMNS) : '1', // #1800 amendment\n",
  }),
  Object.freeze({
    name: "a flyout section's columns typed",
    file: "index.d.ts",
    find: "  items: NuiFlyoutItem[] | string;\n}\n",
    replace:
      "  items: NuiFlyoutItem[] | string;\n  /** A `swatches` section's columns, which the arrow keys step down by: a whole number from 1 to 8; five when left out. The look is the sheet's (#1800 amendment). */\n  cols?: number;\n}\n",
  }),
  Object.freeze({
    name: "board color tokens as colors",
    file: "bundle.js",
    find: HEX_COLOR_LINE,
    replace: BOARD_COLOR_LINE + HEX_COLOR_LINE,
  }),
  Object.freeze({
    name: "popups placed on whole device pixels",
    file: "bundle.js",
    find:
      "  // U.place(anchor, popup, viewport, placement, options): where a popup of popup's size goes\n",
    replace: DEVICE_PIXEL +
      "  // U.place(anchor, popup, viewport, placement, options): where a popup of popup's size goes\n",
  }),
  Object.freeze({
    name: "an anchored popup's corner on whole device pixels",
    file: "bundle.js",
    find: "      left: Math.round(left),\n      top: Math.round(top),\n      maxWidth: maxW,\n",
    replace:
      "      left: nuiDevicePixel(left), // #1790 amendment\n      top: nuiDevicePixel(top),\n      maxWidth: maxW,\n",
  }),
  Object.freeze({
    // The bundle wraps each kit file in its own function, and a menu at a point is placed in a
    // later one than U.place, so the rounding is declared again where placeAt can call it.
    name: "the device pixel rounding beside placeAt",
    file: "bundle.js",
    find:
      "  // Where a menu opened at a point goes: its top-left corner at the point (its top-right in a\n",
    replace: DEVICE_PIXEL +
      "  // Where a menu opened at a point goes: its top-left corner at the point (its top-right in a\n",
  }),
  Object.freeze({
    name: "a popup at a point on whole device pixels",
    file: "bundle.js",
    find:
      "    return { left: Math.round(left), top: Math.round(top), maxHeight: maxHeight === null ? null : Math.floor(maxHeight) };\n",
    replace:
      "    return { left: nuiDevicePixel(left), top: nuiDevicePixel(top), maxHeight: maxHeight === null ? null : Math.floor(maxHeight) }; // #1790 amendment\n",
  }),
  Object.freeze({
    name: "a note's prose and headings take the line states",
    file: "bundle.css",
    find: '.nui-note-line[data-changed="true"] { background: var(--assistant-soft); }\n',
    replace: '.nui-note-line[data-changed="true"] { background: var(--assistant-soft); }\n' +
      NOTE_PROSE_STATES,
  }),
  Object.freeze({
    // note.md section 3: a prose line is one 24 row in every note, so the canvas's middle drawing
    // (24 rows) and the close card keep each line in the same place (#1838).
    name: "a note's prose is one 24 row",
    file: "bundle.css",
    find: '.nui-note[data-variant="text"] { --nui-note-prose-py: var(--space-1); }\n',
    replace: '.nui-note[data-variant="text"] { --nui-note-prose-py: 0px; } /* #1838 amendment */\n',
  }),
  Object.freeze({
    // A row that opens something shows its press: the title button is stretched over the row, so
    // the row is pressed while that button is. The fill is the selection tint, a token already in
    // the sheet, and a selected row keeps its own fill.
    name: "an interactive list row's pressed state",
    file: "bundle.css",
    find: '.nui-list-row[data-selected="true"],\n.nui-list-row[data-selected="true"]:hover,\n',
    replace:
      '.nui-list-row[data-interactive="true"]:has(.nui-list-row__hit:active),\n.nui-list-row[data-interactive="true"][data-surface="ground"]:has(.nui-list-row__hit:active) { background: var(--selection-soft); }\n' +
      '.nui-list-row[data-selected="true"],\n.nui-list-row[data-selected="true"]:hover,\n',
  }),
  Object.freeze({
    name: "a note's headings in the body face",
    file: "bundle.js",
    find: "'nui-note-heading', 'text-mono-medium', U.cls(props)",
    replace:
      "'nui-note-heading', props.level === 1 ? 'text-title' : props.level === 2 ? 'text-heading' : props.level === 3 ? 'text-label' : 'text-body', U.cls(props) /* #1875, #1742 amendment */",
  }),
  Object.freeze({
    // The kit stops every part's animation under reduced motion with an important rule, so a
    // dialog or a sheet snaps in and out where the specification (4.9) asks for a fade: keep
    // opacity fades, drop movement and scale. The dialog and the sheet leave that rule, and the
    // amendment (DIALOG_MOTION_CSS) fades them. Pending upstream to the design system.
    name: "dialogs and sheets keep a fade under reduced motion",
    file: "bundle.css",
    find: "  [data-slot] { transition: none !important; animation: none !important; }\n",
    replace:
      "  [data-slot]:not(.nui-dialog):not(.nui-sheet) { transition: none !important; animation: none !important; } /* #1713 amendment */\n",
  }),
  Object.freeze({
    // The reference whiteboard's rail flyout opens level with the top of the tools island, not with
    // the tool that opened it (parity/rail/common.md). Across, the anchor was already the island;
    // now down too.
    name: "a rail flyout's top level with its tools island",
    file: "bundle.js",
    find: "      var y = Math.round((b.top - r.top) / sy - (rail.clientTop || 0));\n",
    replace:
      "      var y = Math.round((pb.top - r.top) / sy - (rail.clientTop || 0)); // rail amendment: the island's top\n",
  }),
  Object.freeze({
    // `U.place` keeps its margin from the rail's own corner too, so a flyout could not sit level
    // with the island's top. A rail flyout places with no margin, and `railSpot` hands it a room
    // that already stops `space-2` short of the window's right and bottom edges.
    name: "a rail flyout places with no margin",
    file: "bundle.js",
    find: "{ offset: px('space-2', 8), margin: px('space-2', 8), rtl: isRtl(el) }",
    replace:
      "{ offset: px('space-2', 8), margin: (el && el.classList && el.classList.contains('nui-tool-rail__flyout')) ? 0 : px('space-2', 8), rtl: isRtl(el) }",
  }),
  Object.freeze({
    name: "a rail flyout's room keeps its margin from the window",
    file: "bundle.js",
    find: "vw: Math.round(vw / sx), vh: Math.round(vh / sy) };\n",
    replace:
      "vw: Math.round(vw / sx) - 8, vh: Math.round(vh / sy) - 8 }; // rail amendment: the margin\n",
  }),
  Object.freeze({
    name: "the segmented control's thumb, measured",
    file: "bundle.js",
    find: "  function SegmentedControl(props) {\n",
    replace: SEGMENT_THUMB + "  function SegmentedControl(props) {\n",
  }),
  Object.freeze({
    name: "the segmented control reads its thumb",
    file: "bundle.js",
    find:
      "    var textClass = size === 'sm' ? 'text-label' : 'text-body-medium';\n\n    var kids = [];\n",
    replace: "    var textClass = size === 'sm' ? 'text-label' : 'text-body-medium';\n" +
      "    var nuiThumb = nuiSegmentThumb(choice.current, items.length, variant, size, full); // #1711 amendment\n\n" +
      "    var kids = [];\n",
  }),
  Object.freeze({
    name: "the segmented control draws its thumb",
    file: "bundle.js",
    find: "    p['data-slot'] = 'segmented-control';\n",
    replace: "    p['data-slot'] = 'segmented-control';\n" +
      "    p.ref = nuiThumb.root; // #1711 amendment: one thumb slides under the active item\n" +
      "    if (nuiThumb.box) {\n" +
      "      p['data-thumb'] = 'true';\n" +
      "      kids.unshift(h('span', { key: 'thumb', className: 'nui-segmented-control__thumb', 'aria-hidden': 'true', 'data-variant': variant, style: { width: nuiThumb.box.w + 'px', height: nuiThumb.box.h + 'px', transform: 'translate(' + nuiThumb.box.x + 'px, ' + nuiThumb.box.y + 'px)' } }));\n" +
      "    }\n",
  }),
  Object.freeze({
    name: "the sidebar group's sliding ground, measured",
    file: "bundle.js",
    find: "  function SidebarGroup(props) {\n",
    replace: SIDEBAR_THUMB + "  function SidebarGroup(props) {\n",
  }),
  Object.freeze({
    name: "the sidebar group reads its ground",
    file: "bundle.js",
    find: "    var empty = !filled(content) && !collapsed ? node(props.emptyText) : null;\n",
    replace: "    var nuiThumb = nuiSidebarThumb(); // #1722 amendment\n" +
      "    var empty = !filled(content) && !collapsed ? node(props.emptyText) : null;\n",
  }),
  Object.freeze({
    name: "the sidebar group draws its ground",
    file: "bundle.js",
    find:
      "    if (filled(content)) body = h('div', { className: 'nui-sidebar-group__content' }, content);\n",
    replace: "    // #1722 amendment: one ground under the rows slides to the current one.\n" +
      "    if (filled(content)) {\n" +
      "      body = h('div', { className: 'nui-sidebar-group__content', ref: nuiThumb.root, 'data-thumb': nuiThumb.box ? 'true' : undefined },\n" +
      "        nuiThumb.box ? h('span', { key: 'thumb', className: 'nui-sidebar-group__thumb', 'aria-hidden': 'true', style: { width: nuiThumb.box.w + 'px', height: nuiThumb.box.h + 'px', transform: 'translate(' + nuiThumb.box.x + 'px, ' + nuiThumb.box.y + 'px)' } }) : null,\n" +
      "        content);\n" +
      "    }\n",
  }),
  Object.freeze({
    name: "Undo and Redo name their step and their reason",
    file: "bundle.js",
    find: "      var canRedo = U.bool(props.canRedo, true);\n",
    replace: "      var canRedo = U.bool(props.canRedo, true);\n" +
      '      // #1738 amendment, pending upstream: the step an enabled Undo or Redo takes ("Undo Add a\n' +
      '      // block"), or why a disabled one is off ("Nothing to undo"), as its tooltip and its name.\n' +
      "      var undoStep = plain(props.undoStep).slice(0, 80);\n" +
      "      var redoStep = plain(props.redoStep).slice(0, 80);\n" +
      "      var undoLabel = canUndo ? (undoStep ? 'Undo ' + undoStep : 'Undo') : plain(props.undoDisabledReason).slice(0, 80) || 'Nothing to undo';\n" +
      "      var redoLabel = canRedo ? (redoStep ? 'Redo ' + redoStep : 'Redo') : plain(props.redoDisabledReason).slice(0, 80) || 'Nothing to redo';\n",
  }),
  Object.freeze({
    name: "Undo reads its label",
    file: "bundle.js",
    find: "icon: 'undo-2', label: 'Undo', kbd: 'Mod Z'",
    replace: "icon: 'undo-2', label: undoLabel, kbd: plain(props.undoKbd).slice(0, 40) || 'Mod Z'",
  }),
  Object.freeze({
    name: "Redo reads its label",
    file: "bundle.js",
    find: "icon: 'redo-2', label: 'Redo', kbd:",
    replace: "icon: 'redo-2', label: redoLabel, kbd:",
  }),
  Object.freeze({
    name: "Undo and Redo's step and reason typed",
    file: "index.d.ts",
    find:
      "  /** Redo is possible. `false` disables it. Default `true`. */\n  canRedo?: NuiBool;\n  /** How the shortcuts",
    replace:
      "  /** Redo is possible. `false` disables it. Default `true`. */\n  canRedo?: NuiBool;\n" +
      '  /** The step Undo would take, as its tooltip and name read it: `"Add a block"` reads "Undo Add a block". At most 80 characters; plain text. While Undo is disabled its reason reads instead (#1738 amendment). */\n' +
      "  undoStep?: string;\n" +
      '  /** The step Redo would take: `"Add a block"` reads "Redo Add a block" (#1738 amendment). */\n' +
      "  redoStep?: string;\n" +
      "  /** Why Undo is off, read while `canUndo` is false. Default `'Nothing to undo'` (#1738 amendment). */\n" +
      "  undoDisabledReason?: string;\n" +
      "  /** Why Redo is off, read while `canRedo` is false. Default `'Nothing to redo'` (#1738 amendment). */\n" +
      "  redoDisabledReason?: string;\n" +
      '  /** The key Undo is run by, as the host\'s key map says it (`"Ctrl Z"`), for its tooltip and `aria-keyshortcuts`. At most 40 characters; plain text. Default `Mod Z` (#1715 amendment). */\n' +
      "  undoKbd?: string;\n" +
      '  /** The key Redo is run by, as the host\'s key map says it (`"Ctrl Shift Z"`). Default `Ctrl Y` (`Mod Shift Z` on macOS) (#1715 amendment). */\n' +
      "  redoKbd?: string;\n" +
      "  /** How the shortcuts",
  }),
  Object.freeze({
    name: "Redo reads the key the app gives it",
    file: "bundle.js",
    find:
      "kbd: platform === 'macos' ? 'Mod Shift Z' : 'Ctrl Y', platform: platform, size: size, value: 'redo'",
    replace:
      "kbd: plain(props.redoKbd).slice(0, 40) || (platform === 'macos' ? 'Mod Shift Z' : 'Ctrl Y'), platform: platform, size: size, value: 'redo'",
  }),
  Object.freeze({
    name: "a tool can be unavailable yet reachable",
    file: "bundle.js",
    find:
      "  var TOOL_OWN = set('icon label active outline kbd platform showLabel size tone tooltip disabled popup open value type children className style');",
    replace:
      "  var TOOL_OWN = set('icon label active outline kbd platform showLabel size tone tooltip disabled unavailable popup open value type children className style');",
  }),
  Object.freeze({
    name: "an unavailable tool says so and keeps the pointer and the keyboard",
    file: "bundle.js",
    find:
      "    p.disabled = disabled;\n    if (!showLabel && !p['aria-label']) p['aria-label'] = label;\n",
    replace: "    p.disabled = disabled;\n" +
      "    // #1715 amendment, pending upstream: a tool that is off for now but still explains itself. Unlike\n" +
      "    // disabled it stays a target for the pointer and takes the keyboard, so its tooltip (the reason)\n" +
      "    // can show; the host ignores its press.\n" +
      "    if (U.bool(props.unavailable, false)) { p['aria-disabled'] = 'true'; p['data-unavailable'] = 'true'; }\n" +
      "    if (!showLabel && !p['aria-label']) p['aria-label'] = label;\n",
  }),
  Object.freeze({
    name: "Undo is unavailable, not disabled",
    file: "bundle.js",
    find:
      "value: 'undo', disabled: !canUndo, onClick: onUndo ? function () { onUndo(); } : undefined })",
    replace:
      "value: 'undo', unavailable: !canUndo, onClick: onUndo && canUndo ? function () { onUndo(); } : undefined })",
  }),
  Object.freeze({
    name: "Redo is unavailable, not disabled",
    file: "bundle.js",
    find:
      "value: 'redo', disabled: !canRedo, onClick: onRedo ? function () { onRedo(); } : undefined })",
    replace:
      "value: 'redo', unavailable: !canRedo, onClick: onRedo && canRedo ? function () { onRedo(); } : undefined })",
  }),
  Object.freeze({
    name: "an unavailable tool typed",
    file: "index.d.ts",
    find: "  /** Disables the tool and dims it to 50%, as Button does. */\n  disabled?: NuiBool;\n",
    replace:
      "  /** Disables the tool and dims it to 50%, as Button does. */\n  disabled?: NuiBool;\n" +
      "  /** The tool is off for now (Undo with nothing to undo) but still a target: it draws dimmed, sets `aria-disabled` and `data-unavailable`, keeps the pointer and takes the keyboard, so its tooltip can say why; the host ignores its press. Unlike `disabled`, which removes it from both (#1715 amendment). */\n" +
      "  unavailable?: NuiBool;\n",
  }),
  Object.freeze({
    name: "a note's heading takes a level",
    file: "bundle.js",
    find: "var HEADING_OWN = set('children className style');",
    replace: "var HEADING_OWN = set('children className style level'); // #1742 amendment",
  }),
  Object.freeze({
    name: "a note's heading sets its level",
    file: "bundle.js",
    find: "    if (!p.role) p.role = 'heading';\n",
    replace:
      "    if (!p.role) p.role = 'heading';\n    if (props.level === 1 || props.level === 2 || props.level === 3) p['data-level'] = String(props.level); // #1742 amendment\n",
  }),
  Object.freeze({
    name: "a note's heading with a level draws no mark",
    file: "bundle.js",
    find:
      "return h('div', p, h('span', { className: 'nui-note-heading__mark', 'aria-hidden': true }, '#'), ' ', filled(content) ? content : null);",
    replace:
      "if (p['data-level']) return h('div', p, filled(content) ? content : null); // #1742 amendment\n" +
      "    return h('div', p, h('span', { className: 'nui-note-heading__mark', 'aria-hidden': true }, '#'), ' ', filled(content) ? content : null);",
  }),
  Object.freeze({
    name: "a note's heading level typed",
    file: "index.d.ts",
    find:
      "  children?: React.ReactNode;\n}\nexport declare function NoteHeading(props: NoteHeadingProps): React.ReactElement;",
    replace:
      "  children?: React.ReactNode;\n  /** A heading's level, 1 to 3: its text in `text-title`, `text-heading` or `text-label` on a 24 row, with no `#` mark (#1742 amendment). */\n  level?: 1 | 2 | 3;\n}\nexport declare function NoteHeading(props: NoteHeadingProps): React.ReactElement;",
  }),
  Object.freeze({
    name: "a note's rendered Markdown",
    file: "bundle.css",
    find: ".nui-note-heading { font-weight: 500; }\n",
    replace: ".nui-note-heading { font-weight: 500; }\n" + NOTE_MARKDOWN,
  }),
  Object.freeze({
    // ADR-0462: the title bar's mark is the app's navigation button. With menuRole="navigation"
    // it is named by menuLabel, carries aria-expanded from navigationOpen and aria-controls from
    // navigationId, has no menu popup, and reports toggle-navigation instead of main-menu.
    // Pending upstream to the design system (kit ask, ADR-0462).
    name: "the title bar's mark as the navigation button",
    file: "bundle.js",
    find: "            label: updateReady ? 'Main menu, update ready' : 'Main menu',\n" +
      "            'aria-label': updateReady ? 'Main menu, update ready' : 'Main menu',\n" +
      "            'data-update-ready': updateReady ? 'true' : undefined,\n" +
      "            'aria-haspopup': 'menu',\n" +
      "            'aria-expanded': openMenu === 'main' ? 'true' : 'false',\n" +
      "            onClick: function () { act('main-menu'); },\n",
    replace:
      "            label: props.menuRole === 'navigation' ? navigationLabel(props.menuLabel, updateReady) : updateReady ? 'Main menu, update ready' : 'Main menu', // ADR-0462 amendment\n" +
      "            'aria-label': props.menuRole === 'navigation' ? navigationLabel(props.menuLabel, updateReady) : updateReady ? 'Main menu, update ready' : 'Main menu',\n" +
      "            'data-update-ready': updateReady ? 'true' : undefined,\n" +
      "            'aria-haspopup': props.menuRole === 'navigation' ? undefined : 'menu',\n" +
      "            'aria-controls': props.menuRole === 'navigation' && typeof props.navigationId === 'string' && /^[A-Za-z][A-Za-z0-9_:.-]{0,199}$/.test(props.navigationId) ? props.navigationId : undefined,\n" +
      "            'aria-expanded': props.menuRole === 'navigation' ? (U.bool(props.navigationOpen, false) ? 'true' : 'false') : openMenu === 'main' ? 'true' : 'false',\n" +
      "            onClick: function () { act(props.menuRole === 'navigation' ? 'toggle-navigation' : 'main-menu'); },\n",
  }),
  Object.freeze({
    name: "the navigation button's words",
    file: "bundle.js",
    find: "    // The tooltip: one per bar, under the part it names.\n",
    replace:
      "    // ADR-0462 amendment: the navigation button's name, from menuLabel (plain text, at most 80\n" +
      "    // characters, control, invisible and direction characters removed), then the update note.\n" +
      "    function navigationLabel(given, ready) {\n" +
      "      var words = typeof given === 'string' ? given.replace(/[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]/g, '').trim().slice(0, 80) : '';\n" +
      "      return (words || 'Navigation') + (ready ? ', update ready' : '');\n" +
      "    }\n\n" +
      "    // The tooltip: one per bar, under the part it names.\n",
  }),
  Object.freeze({
    name: "the navigation button's tooltip",
    file: "bundle.js",
    find:
      "      tipLabel = updateReady\n        ? [h('span', { key: 'a', className: 'nui-title-bar__tip-line' }, 'Main menu'), h('span', { key: 'b', className: 'nui-title-bar__tip-line', 'data-quiet': 'true' }, 'Update ready')]\n        : 'Main menu';\n",
    replace:
      "      var navigationWords = props.menuRole === 'navigation' ? navigationLabel(props.menuLabel, false) : 'Main menu'; // ADR-0462 amendment\n" +
      "      tipLabel = updateReady\n        ? [h('span', { key: 'a', className: 'nui-title-bar__tip-line' }, navigationWords), h('span', { key: 'b', className: 'nui-title-bar__tip-line', 'data-quiet': 'true' }, 'Update ready')]\n        : navigationWords;\n",
  }),
  Object.freeze({
    // #1720, design specification 4.1 and B1: a tooltip never shows over the panel its button has
    // open. The mark's own tip is shown on a pointer entering it, so a pointer returning to the
    // mark while the navigation panel is open would draw "Navigation" over the panel's head.
    // Pending upstream to the design system.
    name: "no tooltip on the navigation button while its panel is open",
    file: "bundle.js",
    find: "    if (shownTip === 'menu' && showMenu) {\n",
    replace:
      "    if (shownTip === 'menu' && showMenu && !(props.menuRole === 'navigation' && U.bool(props.navigationOpen, false))) { // #1720 amendment: none over its open panel\n",
  }),
  Object.freeze({
    name: "the title bar's navigation props typed",
    file: "index.d.ts",
    find:
      "  /** Draws the Search icon button, which reports `search` (the app opens the command palette).",
    replace:
      "  /** The mark's role (ADR-0462 amendment, pending upstream): `menu` (default) is the main menu button; `navigation` makes it the app's navigation button, named by `menuLabel`, with `aria-expanded` from `navigationOpen`, `aria-controls` `navigationId`, no menu popup, reporting `toggle-navigation`. */\n" +
      "  menuRole?: 'menu' | 'navigation';\n" +
      "  /** The navigation button's name and tooltip (plain text, at most 80 characters). Default `Navigation`. */\n" +
      "  menuLabel?: string;\n" +
      "  /** The navigation panel is open: `aria-expanded` on the mark. */\n" +
      "  navigationOpen?: boolean | 'true' | 'false';\n" +
      "  /** The id of the navigation panel, for `aria-controls`. */\n" +
      "  navigationId?: string;\n" +
      "  /** Draws the Search icon button, which reports `search` (the app opens the command palette).",
  }),
  Object.freeze({
    name: "the title bar's navigation action typed",
    file: "index.d.ts",
    find: "  | 'main-menu' | 'select-home' | 'search' |",
    replace: "  | 'main-menu' | 'toggle-navigation' | 'select-home' | 'search' |",
  }),
  Object.freeze({
    name: "a flyout swatch names its color in a bubble, not a native title",
    file: "bundle.js",
    find: "            title: fullTitle(it.label),\n",
    replace:
      "            title: sec.kind === 'swatches' ? undefined : fullTitle(it.label), // swatch tooltip amendment: the bubble names it\n",
  }),
  Object.freeze({
    name: "a flyout swatch's color-name bubble",
    file: "bundle.js",
    find:
      "            cells.push(h('button', b, h('span', { className: 'nui-tool-flyout__swatch', style: swatchStyle(it.color), 'aria-hidden': true })));\n",
    replace:
      "            cells.push(h('button', b, h('span', { className: 'nui-tool-flyout__swatch', style: swatchStyle(it.color), 'aria-hidden': true }), h('span', { className: 'nui-tooltip__bubble nui-tool-flyout__swatch-tip text-caption', 'data-side': 'top', 'aria-hidden': true }, h('span', { className: 'nui-tooltip__arrow', 'aria-hidden': true }), h('span', { className: 'nui-tooltip__label' }, it.label)))); // swatch tooltip amendment\n",
  }),
  Object.freeze({
    // ADR-0462: the kit's own length table still read the old title bar's 52, which
    // `Nui.utils.size("topbar-height")` returns. Pending upstream to the design system.
    name: "the title bar strip's height in the length table",
    file: "bundle.js",
    find: '"topbar-height":52,',
    replace: '"topbar-height":40,',
  }),
  Object.freeze({
    // ADR-0462: the reference whiteboard's zoom card holds five items (fit, out, level, in, help)
    // in 238 by 48; its minimap is shown from the zoom menu and M, not a sixth button. With
    // `minimapToggle` false the card draws the minimap above it while `minimap` shows it, and no
    // toggle or rule after Help. Pending upstream to the design system.
    name: "the zoom card's minimap toggle can be left out",
    file: "bundle.js",
    find: "    if (mm !== 'none') {\n      // The toggle at the card's end after a rule",
    replace:
      "    if (mm !== 'none' && props.minimapToggle !== false) { // ADR-0462 amendment\n      // The toggle at the card's end after a rule",
  }),
  Object.freeze({
    name: "the zoom card's minimap toggle option is its own prop",
    file: "bundle.js",
    find: "map minimap minimapLabel fit help helpOpen",
    replace: "map minimap minimapToggle minimapLabel fit help helpOpen",
  }),
  Object.freeze({
    // The board card's preview shows the board's picture with no frame round it: the owner asked for
    // no border on the image inside the card, and the card's own border already holds the part.
    // Pending upstream to the design system.
    name: "a board card's preview has no border",
    file: "bundle.css",
    find:
      "  background-position: calc(var(--dot-gap) / 4) calc(var(--dot-gap) / 4);\n  box-shadow: inset 0 0 0 1px var(--border);\n}\n/* The body: 16",
    replace:
      "  background-position: calc(var(--dot-gap) / 4) calc(var(--dot-gap) / 4);\n}\n/* The body: 16",
  }),
  Object.freeze({
    // A Button with aria-pressed="true" is a toggle that is on (a preset chip, a view switch): the
    // secondary fill with a border-strong edge and no lift, the one form the kit already gives a
    // banner's toggle, now for every outline or secondary Button (#2846). Hover takes
    // secondary-hover, `data-hovered` showing it as a story does; the focus ring rule comes after
    // this one and outranks it, so a focused toggle keeps the one outer ring. Windows' contrast
    // themes draw it as a selected item. Pending upstream to the design system.
    name: "a pressed toggle Button",
    file: "bundle.css",
    find: GHOST_HOVER_RULE,
    replace: GHOST_HOVER_RULE + PRESSED_TOGGLE_CSS,
  }),
  Object.freeze({
    name: "the zoom card's minimap toggle option typed",
    file: "index.d.ts",
    find: "  minimap?: NuiBool | 'empty';\n",
    replace:
      "  minimap?: NuiBool | 'empty';\n  /** `false` draws no Minimap toggle and no rule after Help, so the card holds only its five tools (238 by 48, ADR-0462 amendment, pending upstream); the Minimap above still draws while `minimap` shows it. Default `true`. */\n  minimapToggle?: NuiBool;\n",
  }),
  ...UNAVAILABLE_PATCHES,
  ...SEGMENTED_UNAVAILABLE_PATCHES,
  ...FLYOUT_NAME_PATCHES,
  ...CHANGE_CARD_PATCHES,
]);

/**
 * How many times `part` appears in `text`.
 */
function occurrences(text: string, part: string): number {
  return part === "" ? 0 : text.split(part).length - 1;
}

/**
 * Applies every patch for `file` to its text, and puts the sheet in its layer. A patch already
 * applied is left as it is; a patch whose passage is missing or appears more than once is refused
 * by name.
 */
export function applyKitPatches(file: KitFile, text: string): string {
  let patched = text;
  for (const patch of KIT_PATCHES) {
    if (patch.file !== file) continue;
    if (occurrences(patched, patch.replace) === 1) continue;
    const found = occurrences(patched, patch.find);
    if (found !== 1) {
      throw new FormatError({
        message:
          `kit patch "${patch.name}" found its passage ${found} times in ${file}; update tools/kitPatches.ts`,
      });
    }
    patched = patched.replace(patch.find, () => patch.replace);
  }
  return file === "bundle.css" ? layerKitCss(patched) : patched;
}

if (import.meta.main) {
  for (const file of ["bundle.js", "bundle.css", "index.d.ts"] as const) {
    const bundle = new URL(`../packages/ui/src/kit/${file}`, import.meta.url);
    const text = await Deno.readTextFile(bundle);
    const patched = applyKitPatches(file, text);
    if (patched !== text) await Deno.writeTextFile(bundle, patched);
  }
}
