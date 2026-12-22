/// <reference lib="dom" />
/**
 * @module
 * An image's close-up card as its picture arrives (#160, ADR-0265): the app's own `ImageCard`
 * over a stand-in canvas, waiting (the placeholder at the block's size), after its picture has
 * arrived (the card that waited fades it in over 150 ms), and drawn with its picture ready (a card
 * scrolled into view shows it at once). The picture is a drawing standing in for a photograph.
 */
import { type ReactNode, useEffect, useState } from "react";
import type { SceneBlock, ScenePicture } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { ImageCard } from "../../packages/plugin-images/src/imageCard.tsx";

/**
 * The story's argument: where the picture stands.
 */
export interface PictureFadeStoryArgs {
  readonly mode: "waiting" | "arrives" | "ready";
}

/**
 * The stand-in photograph as an address the page can show.
 */
const HARBOUR = `data:image/svg+xml;utf8,${
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">' +
      '<rect width="320" height="120" fill="#7fb3d5" />' +
      '<rect y="120" width="320" height="80" fill="#1f618d" />' +
      '<polygon points="60,120 90,60 120,120" fill="#f5f5f5" />' +
      '<rect x="180" y="80" width="90" height="40" fill="#a04000" />' +
      "</svg>",
  )
}`;

/**
 * The picture once it has arrived.
 */
const READY: ScenePicture = Object.freeze({
  state: "ready",
  bitmap: null,
  url: HARBOUR,
  color: 0x1f618d,
});

/**
 * How long the picture takes to arrive in the `arrives` story, in milliseconds.
 */
export const ARRIVAL_MS = 1_200;

/**
 * An image at (0, 0) with `picture`.
 */
function harbor(picture?: ScenePicture): SceneBlock {
  return {
    id: "harbor",
    kind: "image",
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title: "",
    text: "A harbor at dawn",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(picture === undefined ? {} : { picture }),
  };
}

/**
 * What the story shows.
 */
export function PictureFadeStory(props: PictureFadeStoryArgs): ReactNode {
  const [arrived, setArrived] = useState(props.mode === "ready");
  useEffect(() => {
    if (props.mode !== "arrives") return;
    const timer = setTimeout(() => setArrived(true), ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [props.mode]);
  // The card sits in the middle of the window, not in its corner, so a picture of the story shows
  // it whole (#1114).
  return (
    <div className="flex items-center justify-center" style={{ minHeight: "100vh" }}>
      <div
        className="relative bg-background p-4"
        style={{ width: 360, height: 240 }}
        data-story-canvas=""
      >
        <ImageCard block={harbor(arrived ? READY : undefined)} results={[]} />
      </div>
    </div>
  );
}
