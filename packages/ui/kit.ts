/**
 * @module
 * @notorious/ui/kit: the Notorious UI kit's own components (Nui), from the design system's
 * build in `src/kit/`, which `deno task kit:sync` copies in unchanged. Every screen is made of
 * these, so the app looks exactly as the kit is designed (docs/architecture/ui.md). Their props
 * are in `src/kit/index.d.ts`, and each component's design notes are on the design system.
 * A part the kit lacks is made in `src/parts/` and reached under the same name (ADR-0686).
 */
import { KIT } from "./src/kitLoaded.ts";
import type { NuiKit } from "./src/kitShape.ts";
import { MADE_PARTS, type MadeParts, withMadeParts } from "./src/parts/index.ts";

export { isNuiKit, KitLoadError, type NuiKit } from "./src/kitShape.ts";
export { MADE_PARTS, type MadeParts, withMadeParts } from "./src/parts/index.ts";
export {
  bottomOf,
  type DockedPanelProps,
  type DockedPanelWidth,
  enterOf,
  holdsWords,
  SWAP_WINDOW_MS,
  useDockedPlace,
} from "./src/parts/dockedPanel.tsx";

/**
 * The kit's components, by name: `Nui.Note`, `Nui.Button`, `Nui.SidebarItem` and the rest,
 * and `Nui.utils`, the helpers they share (a size token in pixels, a shortcut's key caps); with
 * them the parts made in `src/parts/` that the kit's build lacks (`Nui.DockedPanel`, ADR-0686).
 */
export const Nui: MadeParts & NuiKit = withMadeParts(KIT, MADE_PARTS);

export type * from "./src/kit/index.d.ts";
