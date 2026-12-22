/**
 * @module
 * The kit patches that give a SegmentedControl item an unavailable state (#2962, ADR-0609): an item
 * that cannot apply now stays focusable, says `aria-disabled` and `data-unavailable`, ignores its
 * press and gives its reason in a tooltip under it, as the Button's unavailable state does (#3228).
 * Applied with the other patches by `tools/kitPatches.ts`.
 */
import type { KitPatch } from "./kitPatches.ts";

/**
 * Escape hides an unavailable item's tooltip until the pointer or the focus comes back, as a tab's
 * tooltip is hidden. Arrow keys still move along the row.
 */
const SEGMENT_KEYS =
  "  // #2962 amendment, pending upstream: Escape hides an unavailable item's tooltip until the " +
  "pointer or focus comes back.\n" +
  "  function segmentEscape(e) {\n" +
  "    if (e && e.key === 'Escape' && e.currentTarget && typeof e.currentTarget.setAttribute === 'function') e.currentTarget.setAttribute('data-tip-hidden', '');\n" +
  "  }\n" +
  "  function segmentKeys(e) {\n" +
  "    segmentEscape(e);\n" +
  "    if (!e || e.key !== 'Escape') rovingKeys(e);\n" +
  "  }\n" +
  "  function segmentIgnore(e) {\n" +
  "    if (e && typeof e.preventDefault === 'function') e.preventDefault();\n" +
  "  }\n" +
  "  function segmentTipBack(e) {\n" +
  "    if (e && e.currentTarget && typeof e.currentTarget.removeAttribute === 'function') e.currentTarget.removeAttribute('data-tip-hidden');\n" +
  "  }\n\n";

/**
 * The patches, in the order they apply.
 */
export const SEGMENTED_UNAVAILABLE_PATCHES: readonly KitPatch[] = [
  Object.freeze({
    name: "a segmented item reads unavailable and its reason",
    file: "bundle.js",
    find: "      disabled: obj ? flag(ownValue(obj, 'disabled'), false) : false,\n",
    replace: "      disabled: obj ? flag(ownValue(obj, 'disabled'), false) : false,\n" +
      "      unavailable: obj ? flag(ownValue(obj, 'unavailable'), false) : false, // #2962 amendment, pending upstream\n" +
      "      reason: obj ? clean(ownValue(obj, 'reason')) : '',\n",
  }),
  Object.freeze({
    name: "a segmented item's keys and tooltip hiding",
    file: "bundle.js",
    find: "  function rovingKeys(e) {\n",
    replace: SEGMENT_KEYS + "  function rovingKeys(e) {\n",
  }),
  Object.freeze({
    name: "a segmented control names its items' reasons",
    file: "bundle.js",
    find: "    var stop = tabStop(items, choice.current);\n    var textClass = size === 'sm'",
    replace:
      "    var stop = tabStop(items, choice.current);\n    var gen = useId(); // #2962 amendment\n    var textClass = size === 'sm'",
  }),
  Object.freeze({
    name: "an unavailable segmented item is told apart",
    file: "bundle.js",
    find: "      var tabbable = i === stop;\n      kids.push(\n",
    replace: "      var tabbable = i === stop;\n" +
      "      // #2962 amendment, pending upstream: an item that cannot apply now stays focusable, says so and gives its reason.\n" +
      "      var unavailable = it.unavailable && !it.disabled;\n" +
      "      var reasoned = unavailable && !!it.reason;\n" +
      "      var reasonId = reasoned ? 'nui-segmented' + gen + '-reason-' + i : '';\n" +
      "      kids.push(\n",
  }),
  Object.freeze({
    name: "an unavailable segmented item's attributes",
    file: "bundle.js",
    find:
      "            disabled: it.disabled,\n            className: cx('nui-segmented-control__item', textClass),\n",
    replace: "            disabled: it.disabled,\n" +
      "            'aria-disabled': unavailable ? 'true' : undefined,\n" +
      "            'aria-describedby': reasonId || undefined,\n" +
      "            'data-unavailable': unavailable ? 'true' : undefined,\n" +
      "            className: cx('nui-segmented-control__item', textClass),\n",
  }),
  Object.freeze({
    name: "an unavailable segmented item ignores its press",
    file: "bundle.js",
    find:
      "            onClick: choice.choose(it.value),\n            onKeyDown: pill ? rovingKeys : undefined\n          },\n",
    replace: "            onClick: unavailable ? segmentIgnore : choice.choose(it.value),\n" +
      "            onKeyDown: unavailable ? (pill ? segmentKeys : segmentEscape) : pill ? rovingKeys : undefined,\n" +
      "            onPointerEnter: reasoned ? segmentTipBack : undefined,\n" +
      "            onFocus: reasoned ? segmentTipBack : undefined\n          },\n",
  }),
  Object.freeze({
    name: "an unavailable segmented item draws its reason",
    file: "bundle.js",
    find: "          count(it, 'nui-segmented-control__count')\n        )\n",
    replace: "          count(it, 'nui-segmented-control__count'),\n" +
      "          // Hidden, so it is not part of the item's name, and still read as its description.\n" +
      "          reasoned ? h('span', { key: 'reason', id: reasonId, hidden: true }, it.reason) : null,\n" +
      "          reasoned ? h('span', { key: 'tip', className: 'nui-segmented-control__tip', 'aria-hidden': 'true', 'data-side': 'bottom' }, h(NS.Tooltip, { label: it.reason, side: 'bottom' })) : null\n" +
      "        )\n",
  }),
  Object.freeze({
    name: "a segmented item typed with unavailable and its reason",
    file: "index.d.ts",
    find:
      "      /** Dims the item and takes it out of the keyboard order. */\n      disabled?: NuiBool;\n",
    replace:
      "      /** Dims the item and takes it out of the keyboard order. */\n      disabled?: NuiBool;\n" +
      '      /** SegmentedControl only: the item cannot apply now but stays a target: it draws dimmed at `opacity-disabled`, sets `aria-disabled="true"` and `data-unavailable`, keeps its place in the keyboard order and ignores its press. Unlike `disabled`, which leaves the keyboard order. `disabled` wins over it (#2962 amendment, pending upstream). */\n' +
      "      unavailable?: NuiBool;\n" +
      "      /** SegmentedControl only: why an `unavailable` item cannot apply, shown in a tooltip under it on hover and keyboard focus (Escape hides it) and read as the item's description. */\n" +
      "      reason?: string;\n",
  }),
];
