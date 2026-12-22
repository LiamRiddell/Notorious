/**
 * @module
 * The kit patches that give a Button an unavailable state (#3228, ADR-0578): a button that cannot be
 * used now stays focusable, says `aria-disabled` and `data-unavailable`, and ignores its press, as the
 * toolbar's unavailable tools do. Applied with the other patches by `tools/kitPatches.ts`.
 */
import type { KitPatch } from "./kitPatches.ts";

/**
 * The patches, in the order they apply.
 */
export const UNAVAILABLE_PATCHES: readonly KitPatch[] = [
  Object.freeze({
    name: "an unavailable Button reads its prop",
    file: "bundle.js",
    find:
      "  var BUTTON_OWN = set('variant size surface icon iconRight kbd platform label disabled loading popup open onClick type children className style');\n",
    replace:
      "  var BUTTON_OWN = set('variant size surface icon iconRight kbd platform label disabled unavailable loading popup open onClick type children className style'); // #3228 amendment, pending upstream\n",
  }),
  Object.freeze({
    name: "an unavailable Button is aria-disabled",
    file: "bundle.js",
    find: "    if (disabled) p['data-disabled'] = 'true';\n    if (loading) {\n",
    replace: "    if (disabled) p['data-disabled'] = 'true';\n" +
      "    // #3228 amendment, pending upstream: a button that cannot be used now stays focusable and says so\n" +
      "    // (the toolbar's unavailable tool), so its tooltip can say why; its press is ignored.\n" +
      "    var unavailable = U.bool(props.unavailable, false) && !disabled && !loading;\n" +
      "    if (unavailable) { p['aria-disabled'] = 'true'; p['data-unavailable'] = 'true'; }\n" +
      "    if (loading) {\n",
  }),
  Object.freeze({
    name: "an unavailable Button's click is swallowed",
    file: "bundle.js",
    find:
      "      p.onClick = ignoreClick;\n    } else if (typeof props.onClick === 'function') {\n      p.onClick = props.onClick;\n    }\n    if (popup) {\n",
    replace:
      "      p.onClick = ignoreClick;\n    } else if (unavailable) {\n      p.onClick = ignoreClick;\n    } else if (typeof props.onClick === 'function') {\n      p.onClick = props.onClick;\n    }\n    if (popup) {\n",
  }),
  Object.freeze({
    name: "an unavailable Button typed",
    file: "index.d.ts",
    find: "  /** Work under way: `loader-circle` replaces the icon",
    replace:
      '  /** The button cannot be used now (Undo with nothing to undo) but stays a target: it draws dimmed at `opacity-disabled`, sets `aria-disabled="true"` and `data-unavailable`, keeps the pointer and the keyboard so its tooltip can say why, and ignores its press. Unlike `disabled`, which leaves the keyboard order (#3228 amendment, pending upstream). */\n  unavailable?: NuiBool;\n  /** Work under way: `loader-circle` replaces the icon',
  }),
];
