/**
 * @module
 * The context toolbar's popovers that composed plugin packages draw (ADR-0364), such as the tags
 * plugin's for a sticky's Tags row (#231). Each is drawn only while its plugin is on, in a region
 * boundary of its own (ADR-0324), so a plugin's popover that throws is replaced alone by a calm
 * card with Try again and the toolbar keeps working. With no plugin drawing one, nothing is drawn.
 */
import type { ReactNode } from "react";
import { RegionBoundary } from "../regionBoundary.tsx";
import { useToolbarPanel } from "./pageComposition.ts";
import type { TagsPanelProps } from "./pagePlugin.ts";

/**
 * The popover of a Tags row, as the plugin that draws it draws it.
 */
export function PluginTagsPanel(props: TagsPanelProps): ReactNode {
  const Panel = useToolbarPanel("tags");
  if (Panel === undefined) return null;
  return (
    <RegionBoundary region="plugin.tags">
      <Panel {...props} />
    </RegionBoundary>
  );
}
