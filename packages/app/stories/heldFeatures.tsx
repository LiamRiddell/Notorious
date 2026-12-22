/**
 * @module
 * Draws its children with every feature the shipped core holds back held back on the page
 * (ADR-0421), as the shipped app draws them, and lets the page follow the core's snapshot again
 * when it goes. A story of what a held feature leaves out uses it, in both themes.
 */
import { type ReactNode, useEffect } from "react";
import { FEATURES, PLUGIN_IDS, PLUGINS } from "@notorious/plugins";
import { applyPagePlugins } from "../src/pagePlugins.ts";

/**
 * The children, drawn after the page was told every feature is held back. With `publicBuild` the
 * plugins the alpha holds back (sync, layers, tags and the rest) are held and off as well, as a
 * shipped build draws them.
 */
export function HeldFeatures(
  props: { readonly children: ReactNode; readonly publicBuild?: boolean },
): ReactNode {
  const held = props.publicBuild === true
    ? PLUGINS.filter((plugin) => plugin.availability === "unreleased").map((plugin) => plugin.id)
    : [];
  // The page is told before the children draw, so their first frame is the held one.
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, !held.includes(id)])),
    pinned: [],
    unreleased: held,
    features: { unreleased: FEATURES.map((feature) => feature.id) },
  });
  // Leaving puts the page back, so the next story is not drawn held.
  useEffect(() => () => applyPagePlugins(undefined), []);
  return props.children;
}
