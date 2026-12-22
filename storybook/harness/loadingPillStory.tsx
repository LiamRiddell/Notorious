/// <reference lib="dom" />
/**
 * @module
 * The board's Loading pill (#160, ADR-0253): the app's own `LoadingPillView` over a stand-in
 * canvas, with the blocks loaded of the total, or the failure and its Retry. Retry is counted in
 * PILL_RETRIES for the play to read.
 */
import type { ReactNode } from "react";
import type { LoadView } from "@notorious/canvas";
import { LoadingPillView } from "../../packages/app/src/loadingPill.tsx";

/**
 * How many times Retry was pressed.
 */
export const PILL_RETRIES = { count: 0 };

/**
 * The story's argument: which view of the load the pill shows.
 */
export interface LoadingPillStoryArgs {
  readonly view: LoadView;
}

/**
 * What the story shows: the pill for one view of the load, over a canvas-coloured stand-in.
 */
export function LoadingPillStory(props: LoadingPillStoryArgs): ReactNode {
  return (
    <div
      className="relative bg-background"
      style={{ width: 640, height: 240 }}
      data-story-canvas=""
    >
      <LoadingPillView
        view={props.view}
        onRetry={() => {
          PILL_RETRIES.count += 1;
        }}
      />
    </div>
  );
}
