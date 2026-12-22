/**
 * @module
 * @notorious/ui/kit: the Notorious UI kit's own components (Nui), from the design system's
 * build in `src/kit/`, which `deno task kit:sync` copies in unchanged. Every screen is made of
 * these, so the app looks exactly as the kit is designed (docs/architecture/ui.md). Their props
 * are in `src/kit/index.d.ts`, and each component's design notes are on the design system.
 */
import "./src/kitGlobals.ts";
import "./src/kit/bundle.js";
import "./src/kitCleanup.ts";
import { loadedKit, type NuiKit } from "./src/kitShape.ts";
import { installMenuFit } from "./src/menuFitDom.ts";

export { isNuiKit, KitLoadError, type NuiKit } from "./src/kitShape.ts";

/**
 * The kit's components, by name: `Nui.Note`, `Nui.Button`, `Nui.SidebarItem` and the rest,
 * and `Nui.utils`, the helpers they share (a size token in pixels, a shortcut's key caps).
 */
export const Nui: NuiKit = loadedKit(globalThis);

// A submenu the kit draws past the window's edge is moved to the side with room (#1110).
installMenuFit(typeof document === "undefined" ? undefined : document);

export type * from "./src/kit/index.d.ts";
