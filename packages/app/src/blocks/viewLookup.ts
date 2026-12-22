/**
 * @module
 * Where the card layer finds a kind's view: the registry's, unless a provider gives another
 * lookup. The Storybook harness gives one with a kind whose card throws (`Blocks/Failure`, #95),
 * so the failed card and the boards around it are shown working; the page never does.
 *
 * A card reads the lookup through `useViewLookup`, which also listens to the page's plugin host,
 * so a card of a kind whose plugin is turned on or off draws again at once: the placeholder gives
 * way to the kind's own card, and back, with no reload (#1561).
 */
import { createContext, useContext } from "react";
import { usePagePluginVersion } from "../pagePlugins.ts";
import { viewOf } from "./registry.ts";
import type { BlockKindView } from "./shared/contract.ts";

/**
 * Finds a kind's view by a name from outside, or nothing.
 */
export type ViewLookup = (kind: unknown) => BlockKindView | undefined;

/**
 * The card layer's lookup: the registry's by default.
 */
export const ViewLookupContext = createContext<ViewLookup>(viewOf);

/**
 * The card layer's lookup, read so the card draws again whenever a plugin is turned on or off.
 */
export function useViewLookup(): ViewLookup {
  const lookup = useContext(ViewLookupContext);
  usePagePluginVersion();
  return lookup;
}
