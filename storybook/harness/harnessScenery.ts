/**
 * @module
 * The harness board's comments and frames (#208, #104): the pieces of the harness's scene that
 * stand alone, kept apart from the board harness so that file stays within its size.
 */
import type { BoardScene } from "@notorious/canvas";
import { selectionPng } from "@notorious/canvas";
import { delay, nextTimerTurn } from "@notorious/common";
import type { CommentThread } from "@notorious/protocol";
import { imageSourceOf } from "../../packages/app/src/boardClipboard.ts";
import { frameRows } from "../../packages/app/src/framesList.ts";
import type { BoardFrames } from "../../packages/app/src/plugins/boardFrames.ts";
import { BoardComments } from "../../packages/plugin-comments/src/boardComments.ts";

/**
 * The board's comments over the harness's scene (#208): pins placed on the blocks as the scene
 * draws them, Sam as the person, and every command answered done without reaching the fake
 * board, since the plays read the pins.
 */
export function harnessComments(
  scene: BoardScene,
  threads: readonly CommentThread[],
): BoardComments {
  let next = 0;
  const made = new BoardComments("harness", {
    view: () => ({
      camera: scene.camera,
      // The renderer's own size, as the app's scene gives it: reading the element's would lay the
      // page out for each of 10,000 pins mounted in turn.
      viewport: scene.viewport,
      blockAt: () => undefined,
      blockName: () => undefined,
      lookup: {
        block: (id) => scene.shownRect(id),
        connectorEnds: () => undefined,
        connectorPoint: () => undefined,
      },
    }),
    surface: (element) => scene.listenToSurface(element),
    run: () => Promise.resolve(true),
    follow: () => {},
    me: () => ({ kind: "person", name: "Sam" }),
    peers: () => [],
    newId: () => `harness-comment-${next++}`,
    glideTo: () => {},
    copyLink: () => {},
  }, null);
  made.load(threads);
  return made;
}

/**
 * The board's frames over the harness's scene, as the Frames panel is handed them (ADR-0399): its
 * frames, and their pictures painted as the board controller paints them (#104). The story's
 * board is never made stale or closed under the panel, so nothing is told of a change.
 */
export function harnessFrames(scene: BoardScene): BoardFrames {
  return {
    frames: () => frameRows(scene.blocks()),
    pictures: {
      source: (ids) =>
        imageSourceOf(ids, {
          drawn: scene.drawnBlocks(),
          connectors: scene.connectors(),
          paths: scene.imagePaths,
          theme: scene.theme,
          solved: (id) => scene.solved(id),
        }),
      paint: (source, scale) => selectionPng(source, { scale, nextFrame: nextTimerTurn }),
      size: (id) => scene.block(id),
      url: (png) => URL.createObjectURL(png),
      revoke: (url) => URL.revokeObjectURL(url),
      now: () => performance.now(),
      wait: delay,
      watch: () => () => {},
    },
  };
}
