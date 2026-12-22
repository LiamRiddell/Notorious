/// <reference lib="dom" />
/**
 * @module
 * The board's cached preview picture while it opens (#160, ADR-0264): the app's own
 * `BoardPreviewImageView` over a stand-in canvas, under the Loading pill, shown, fading out and
 * absent. The picture is a drawing of tiles standing in for a painted board.
 */
import type { ReactNode } from "react";
import { BoardPreviewImageView } from "../../packages/app/src/boardPreviewImage.tsx";
import { LoadingPillView } from "../../packages/app/src/loadingPill.tsx";
import type { PreviewView } from "../../packages/app/src/boardPreview.ts";

/**
 * The tiles of a stand-in board as an SVG picture, an address the page can show.
 */
const TILES = `data:image/svg+xml;utf8,${
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="384" viewBox="0 0 640 384">' +
      '<rect width="640" height="384" fill="#8884" />' +
      '<rect x="40" y="40" width="180" height="110" rx="8" fill="#f2c94c" />' +
      '<rect x="260" y="60" width="150" height="90" rx="8" fill="#56ccf2" />' +
      '<rect x="450" y="40" width="150" height="110" rx="8" fill="#6fcf97" />' +
      '<rect x="80" y="210" width="240" height="130" rx="8" fill="#bb6bd9" />' +
      '<rect x="380" y="220" width="200" height="120" rx="8" fill="#eb5757" />' +
      "</svg>",
  )
}`;

/**
 * The story's argument: which view of the preview is shown.
 */
export interface BoardPreviewStoryArgs {
  readonly mode: "shown" | "fading" | "none";
  /**
   * Whether the Loading pill shows over it, as a slow load does.
   */
  readonly pill?: boolean;
}

/**
 * The stand-in canvas's size.
 */
export const PREVIEW_CANVAS = Object.freeze({ width: 640, height: 384 });

/**
 * The picture for a mode, placed over the whole canvas.
 */
function viewFor(mode: BoardPreviewStoryArgs["mode"]): PreviewView | null {
  if (mode === "none") return null;
  return {
    url: TILES,
    placement: {
      left: 0,
      top: 0,
      width: PREVIEW_CANVAS.width,
      height: PREVIEW_CANVAS.height,
    },
    fading: mode === "fading",
  };
}

/**
 * What the story shows: the preview over a canvas-coloured stand-in, with the pill when asked.
 */
export function BoardPreviewStory(props: BoardPreviewStoryArgs): ReactNode {
  return (
    <div
      className="relative overflow-hidden bg-background"
      style={{ width: PREVIEW_CANVAS.width, height: PREVIEW_CANVAS.height }}
      data-story-canvas=""
    >
      <BoardPreviewImageView view={viewFor(props.mode)} />
      {props.pill === true
        ? (
          <LoadingPillView
            view={{ phase: "loading", loaded: 4_200, total: 10_000 }}
            onRetry={() => {}}
          />
        )
        : null}
    </div>
  );
}
