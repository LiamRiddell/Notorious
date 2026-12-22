/// <reference lib="dom" />
/**
 * @module
 * A board's preview picture as the app paints it (#1227): the sample Japan trip's Packing board,
 * its "To buy" note with Solve's results and Total beside a sticky, painted by `selectionPng` at
 * the preview's scale through the app's own `imageSourceOf` in the theme on screen, and shown
 * through the app's `BoardPreviewImageView` as a board opens on it. The plays read the picture's
 * pixels for the results' color.
 */
import { type ReactNode, useEffect, useState } from "react";
import {
  blocksBounds,
  pageSceneTheme,
  type SceneBlock,
  type SceneTheme,
  selectionPng,
} from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { BoardPreviewImageView } from "../../packages/app/src/boardPreviewImage.tsx";
import { imageSourceOf } from "../../packages/app/src/boardClipboard.ts";
import { previewScale } from "../../packages/app/src/boardPreview.ts";
import type { SolvedNote } from "../../packages/app/src/blocks/note/picture.ts";

/**
 * A block of the Packing board, with its defaults filled in.
 */
function packingBlock(fields: Partial<SceneBlock> & Pick<SceneBlock, "id" | "kind">): SceneBlock {
  return {
    x: 0,
    y: 0,
    w: 320,
    h: 216,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The Packing board: the "To buy" note and a sticky beside it.
 */
export const PACKING_BOARD: readonly SceneBlock[] = Object.freeze([
  packingBlock({
    id: "to-buy",
    kind: "note",
    title: "To buy",
    text: "# Shops\nadapters = 2 * 8 GBP\numbrella = 25 GBP\nAsk at the hotel",
  }),
  packingBlock({ id: "passport", kind: "sticky", x: 360, w: 200, h: 200, text: "Passport" }),
]);

/**
 * The note's results and Total, as its Solve worker works them out.
 */
export const TO_BUY_SOLVED: SolvedNote = Object.freeze({
  results: [
    { line: 1, text: "£16.00", error: false },
    { line: 2, text: "£25.00", error: false },
  ],
  total: "£41.00",
});

/**
 * Reads a design token from the page's root, as the app's board controller does.
 */
function readToken(token: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(token);
}

/**
 * The scene's theme on screen now.
 */
export function shownTheme(): SceneTheme {
  return pageSceneTheme(readToken);
}

/**
 * The Packing board's preview as the app paints it, with the note's results when `solved`, or
 * as the canvas draws the note without them; null where the page cannot paint one.
 */
export async function paintPacking(solved: boolean): Promise<Blob | null> {
  const source = imageSourceOf(PACKING_BOARD.map((block) => block.id), {
    drawn: PACKING_BOARD,
    connectors: [],
    paths: new Map(),
    theme: shownTheme(),
    ...(solved ? { solved: () => TO_BUY_SOLVED } : {}),
  });
  const bounds = blocksBounds(source.blocks);
  if (bounds === null) return null;
  const painted = await selectionPng(source, {
    scale: previewScale(bounds),
    nextFrame: () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
  });
  return painted?.png ?? null;
}

/**
 * The stand-in canvas the picture is shown over.
 */
export const PAINTED_CANVAS = Object.freeze({ width: 640, height: 320 });

/**
 * The painted preview over a canvas-colored stand-in, as a board opens on it.
 */
export function PaintedPreviewStory(): ReactNode {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    void paintPacking(true).then((png) => {
      if (!live || png === null) return;
      made = URL.createObjectURL(png);
      setUrl(made);
    });
    return () => {
      live = false;
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, []);
  const view = url === null ? null : {
    url,
    placement: { left: 0, top: 0, width: 592, height: 248 },
    fading: false,
  };
  return (
    <div
      className="relative overflow-hidden bg-background"
      style={{ width: PAINTED_CANVAS.width, height: PAINTED_CANVAS.height }}
      data-story-canvas=""
    >
      <BoardPreviewImageView view={view} />
    </div>
  );
}
