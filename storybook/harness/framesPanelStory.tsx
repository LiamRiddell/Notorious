/// <reference lib="dom" />
/**
 * @module
 * The open Frames panel on its own with no frames, for the language stories, which import only the
 * harness (ADR-0020). The panel is the frames plugin's (`@notorious/plugin-frames`, ADR-0399),
 * drawn as the board docks it, its rectangle registered with `insets` when there are any.
 */
import type { ReactNode, RefObject } from "react";
import type { CanvasInsets } from "../../packages/app/src/canvasInsets.ts";
import { OpenFramesPanel } from "../../packages/plugin-frames/src/framesPanel.tsx";

/**
 * A board with no frames, as the panel reads it.
 */
const NO_FRAMES = Object.freeze({ frames: () => [] });

/**
 * The open Frames panel over a board with no frames.
 */
export function EmptyFramesPanel(
  props: {
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
  },
): ReactNode {
  return (
    <OpenFramesPanel
      insets={props.insets}
      surface={props.surface}
      run={() => {}}
      source={NO_FRAMES}
      revision={0}
    />
  );
}
