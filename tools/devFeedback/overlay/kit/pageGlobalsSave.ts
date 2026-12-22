/// <reference lib="dom" />
/**
 * @module
 * The first of three modules that load the kit for the overlay without disturbing the page
 * (ADR-0618). The kit's build reads `window.React` and merges its components into any `window.Nui`
 * that exists, so a page that already holds the app's kit would have its components overwritten by
 * a second load. This module takes the page's three globals aside and clears the kit's own name;
 * `pageGlobalsRestore.ts`, imported after the kit, puts them back. Bundles run modules in import
 * order, so nothing of the app runs between the two.
 */

/**
 * The names the kit's build uses on `window`.
 */
export const KIT_GLOBALS = ["React", "Nui", "NuiIconSet"] as const;

/**
 * What the page held under each name before the overlay loaded the kit. A name the page did not
 * hold is absent, not undefined, so the restore can tell the two apart.
 */
export const savedGlobals: Map<string, unknown> = new Map();

let restored = false;

/**
 * Puts the page's globals back as the page left them. Safe to call twice: the second call does
 * nothing, so the restore module and the backstop below can both run it.
 */
export function restorePageGlobals(): void {
  if (restored) return;
  restored = true;
  for (const name of KIT_GLOBALS) {
    if (savedGlobals.has(name)) Reflect.set(globalThis, name, savedGlobals.get(name));
    else Reflect.deleteProperty(globalThis, name);
  }
}

for (const name of KIT_GLOBALS) {
  if (Object.hasOwn(globalThis, name)) savedGlobals.set(name, Reflect.get(globalThis, name));
}
// The kit merges into an existing `Nui`: start it empty so the overlay holds its own copy. A name the
// page made unremovable is emptied instead.
if (!Reflect.deleteProperty(globalThis, "Nui")) Reflect.set(globalThis, "Nui", {});
// A backstop: if the kit throws while it loads, the script stops before the restore module runs, and
// this puts the page's globals back on the next turn of the event loop.
setTimeout(restorePageGlobals, 0);
