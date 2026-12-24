/// <reference lib="dom" />
/**
 * @module
 * The minimap of a board with a sticky circled by the pen and a block of text (#4115), drawn with
 * the kinds' own drawings, composed as the app composes them (`pluginComposition.ts`), which the
 * plain minimap story leaves out: with only the fallback drawing every block is the same gray tile
 * and no kind's look shows. The plain stories keep their pictures and the probe's boards.
 */
import "./pluginComposition.ts";
import type { ReactNode } from "react";
import { MinimapStory } from "./minimapStory.tsx";

/**
 * Twelve blocks, the first sticky circled, a block of text under the first note.
 */
export function MinimapAnnotatedStory(): ReactNode {
  return <MinimapStory blocks={12} annotated />;
}
