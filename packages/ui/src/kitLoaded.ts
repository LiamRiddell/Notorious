/**
 * @module
 * The design system's kit, loaded: the build in `src/kit/` run against the page's globals, checked
 * to be a kit (`kitShape.ts`), and its menus kept inside the window. `kit.ts` adds the parts made
 * in `src/parts/` to it and hands the whole on as `Nui`. A made part imports the kit from here,
 * never from `kit.ts`, which imports the made parts (ADR-0686).
 */
import "./kitGlobals.ts";
import "./kit/bundle.js";
import "./kitCleanup.ts";
import { loadedKit, type NuiKit } from "./kitShape.ts";
import { installMenuFit } from "./menuFitDom.ts";

/**
 * The design system's own components, by name, without the parts made here.
 */
export const KIT: NuiKit = loadedKit(globalThis);

// A submenu the kit draws past the window's edge is moved to the side with room (#1110).
installMenuFit(typeof document === "undefined" ? undefined : document);
