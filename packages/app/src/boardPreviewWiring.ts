/**
 * @module
 * Joins a board's preview (#160, ADR-0264) to the page: the commands that read and save it
 * (`app.board.preview.read`, `app.board.preview.save`), the picture's address, the board's
 * painter and the theme on screen. `BoardController` owns the two parts this makes, the picture
 * shown while the board opens and the keeper that paints and saves the next one.
 */
import { blocksBounds, type ImageSource, selectionPng } from "@notorious/canvas";
import { BOARD_PREVIEW_READ, BOARD_PREVIEW_SAVED, type PreviewLook } from "@notorious/protocol";
import { nextTimerTurn } from "@notorious/common";
import { bytesToBase64 } from "./base64.ts";
import { pngAddress } from "./cardPreviews.ts";
import type { Bridge } from "./bridge.ts";
import { PreviewKeeper, previewScale, type PreviewView } from "./boardPreview.ts";
import { OpenPreview } from "./openPreview.ts";
import { pageTheme } from "./screenTheme.ts";
import { ignoreExpected } from "@notorious/validation/errors";

/**
 * What the wiring needs from the board.
 */
export interface PreviewHost {
  readonly board: string;
  readonly bridge: Bridge;
  /**
   * What the whole board is painted from, or null before it is drawn.
   */
  source(): ImageSource | null;
  /**
   * Whether the board is loaded in full and open, and its change counter.
   */
  ready(): boolean;
  seq(): number;
  /**
   * Tells the board screen what to show.
   */
  show(view: PreviewView | null): void;
}

/**
 * The look of the theme on screen: the look a preview is read and painted in.
 */
export function screenLook(): PreviewLook {
  try {
    return pageTheme() === "dark" ? "dark" : "light";
  } catch (error) {
    // A page whose theme cannot be read (a DOMException, or a TypeError where the page has no
    // document element or media queries) is drawn in the light look.
    ignoreExpected(error, DOMException, TypeError);
    return "light";
  }
}

/**
 * A timer the page waits on, as the parts take it.
 */
function later(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

/**
 * The picture shown while the board opens, and the keeper of the next one.
 */
export function previewParts(
  host: PreviewHost,
): { readonly opening: OpenPreview; readonly keeper: PreviewKeeper } {
  // The picture shown while the board opens: read from the core, shown from a Blob address.
  const opening = new OpenPreview({
    read: (look) =>
      host.bridge.command(
        "app.board.preview.read",
        { board: host.board, look },
        BOARD_PREVIEW_READ,
      ),
    address: pngAddress,
    revoke: (url) => URL.revokeObjectURL(url),
    show: (view) => host.show(view),
    later,
  });
  // The keeper that paints the next one: the whole board painted small, sent to the core as base64.
  const keeper = new PreviewKeeper({
    ready: () => host.ready(),
    seq: () => host.seq(),
    look: screenLook,
    paint: (shrink) => {
      const source = host.source();
      const bounds = source === null ? null : blocksBounds(source.blocks);
      if (source === null || bounds === null) return Promise.resolve(null);
      return selectionPng(source, {
        scale: previewScale(bounds, shrink),
        nextFrame: nextTimerTurn,
      });
    },
    encode: async (png) => bytesToBase64(new Uint8Array(await png.arrayBuffer())),
    save: async (preview) => {
      const answer = await host.bridge.command(
        "app.board.preview.save",
        { board: host.board, ...preview },
        BOARD_PREVIEW_SAVED,
      );
      return answer.saved;
    },
    later,
  });
  return { opening, keeper };
}
